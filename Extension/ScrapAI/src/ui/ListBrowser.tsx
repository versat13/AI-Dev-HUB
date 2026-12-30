import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { t } from '@/lib/i18n';
import type { ListData } from '@/lib/list';
import { DEFAULT_PARAMS, isFiltered, type ListParams } from '@/lib/query';
import { db } from '@/lib/db';
import { bodyFragment } from '@/lib/text';
import type { Category, Density, Settings } from '@/lib/types';
import { ActiveFilters, FilterPanel, SearchBox } from './Filters';
import { Icon } from './icons';
import { getSettings, setSettings } from '@/lib/settings';
import { useAiJobs, useCategories, useListData, useLive, useThumbs } from './hooks';
import { runAi } from './ai-run-ui';
import { pickService, promptFor } from '@/lib/ai-run';
import { GEMINI_API } from '@/lib/types';
import { Pager, pageSlice } from './Pager';
import { MAX_CATS, ScrapRow } from './ScrapRow';

/** ポップアップ・サイドパネルの1ページの件数（上限） */
export const BROWSER_PAGE_SIZE = 50;

/** 一覧の本体（件数・空表示・行）。選択UIが要る管理タブでも使う */
export function ScrapList(props: {
  data: ListData | undefined;
  params: ListParams;
  onReset: (params: ListParams) => void;
  categories: Category[];
  density: Density;
  columns?: number;
  aiRun?: (id: string) => void; // AIボタンを出す（ポップアップ・サイドパネル）
  showSnapshots?: boolean; // カードにスナップショットを小さく出す（カード・カード（大）のみ）
  hideCount?: boolean; // 件数を呼び出し側で出す（管理タブ）
  face?: Settings['listFace']; // カード表示の列数（0または未指定 = 1列。管理タブでのみ指定する）
  activeId?: string | null;
  selectable?: boolean;
  selection?: Set<string>;
  onToggleSelect?: (id: string) => void;
  onOpen: (id: string, tab?: 'ai') => void;
}) {
  const { data, params } = props;
  // カード（大）では、AI要約を出さないカードに最初の断片の冒頭を長めに出す（表示の切り替えに関係なく）
  const wantPreview = props.density === 'large';
  const ids = data?.items.map((s) => s.id).join(',') ?? '';
  const previews = useLive(async () => {
    if (!wantPreview || !ids) return null;
    const frags = (await db.fragments.where('scrapId').anyOf(ids.split(',')).toArray()).sort((a, b) => a.order - b.order);
    const by = new Map<string, typeof frags>();
    for (const f of frags) by.set(f.scrapId, [...(by.get(f.scrapId) ?? []), f]);
    // 本文にあたる断片（タイトルだけの断片は飛ばす）の冒頭
    return new Map([...by].map(([k, list]) => [k, (bodyFragment(list, true)?.text ?? '').replace(/\s+/g, ' ').slice(0, 600)]));
  }, [wantPreview, ids]);
  const jobs = useAiJobs();
  const thumbs = useThumbs(props.showSnapshots && props.density !== 'compact' ? ids : '');
  if (!data) return <p class="empty" role="status">…</p>;
  // ドメインの欄は、表示中で最も長いドメインに幅を合わせる（カードごとに位置がずれないように）
  const domW = Math.min(24, Math.max(6, ...data.items.map((s) => s.domain.length)));
  // カテゴリの欄も、表示中で最も長いものに幅を合わせる（星の位置をそろえるため）。全角は2文字分で数える
  const catMap0 = new Map(props.categories.map((c) => [c.id, c.name]));
  const wide = (x: string) => [...x].reduce((n, ch) => n + (ch.charCodeAt(0) > 0xff ? 2 : 1), 0);
  const catW = Math.min(
    30,
    Math.max(
      0,
      ...data.items.map((s) => {
        const names = s.categoryIds.map((id) => catMap0.get(id)).filter((x): x is string => !!x);
        const shown = names.slice(0, MAX_CATS).map((n) => Math.min(12, wide(n)) + 3);
        return shown.reduce((a, b) => a + b, 0) + (names.length > MAX_CATS ? 5 : 0);
      }),
    ),
  );

  const catMap = new Map(props.categories.map((c) => [c.id, c]));
  let empty: string | null = null;
  if (data.items.length === 0) {
    if (data.total === 0) empty = t('emptyList');
    else if (params.view === 'archived' && !params.q && !isFiltered({ ...params, view: 'active' })) empty = t('emptyArchived');
    else empty = t('emptyFiltered');
  }

  return (
    <>
      {!props.hideCount && <p class="count" aria-live="polite">{t('itemCount', data.items.length)}</p>}
      {empty ? (
        <div class="empty" role="status">
          <p>{empty}</p>
          {data.total > 0 && (params.q || isFiltered({ ...params, view: 'active' })) && (
            <button onClick={() => props.onReset({
              ...DEFAULT_PARAMS, view: params.view, sort: params.sort, pinnedFirst: params.pinnedFirst,
            })}>{t('clearSearchFilters')}</button>
          )}
        </div>
      ) : (
        <ul
          data-density={props.density}
          class={`rows${props.density !== 'compact' && props.columns != null ? ' grid' : ''}`}
          style={{
            '--dom-w': `${domW}ch`,
            '--cat-w': `${catW}ch`,
            ...(props.density !== 'compact' && props.columns != null
              ? {
                  gridTemplateColumns:
                    props.columns > 0
                      ? `repeat(${props.columns}, minmax(0, 1fr))`
                      : `repeat(auto-fill, minmax(${props.density === 'large' ? 320 : 240}px, 1fr))`,
                }
              : {}),
          }}
        >
          {data.items.map((s) => (
            <ScrapRow
              key={s.id}
              scrap={s}
              categories={catMap}
              density={props.density}
              face={props.face}
              hit={data.hits?.get(s.id)}
              preview={previews?.get(s.id)}
              thumb={thumbs.get(s.id)}
              aiRun={props.aiRun ? { job: jobs[s.id], onRun: props.aiRun } : undefined}
              active={props.activeId === s.id}
              selectable={props.selectable}
              selected={props.selection?.has(s.id)}
              onToggleSelect={props.onToggleSelect}
              onOpen={props.onOpen}
            />
          ))}
        </ul>
      )}
    </>
  );
}

/** ポップアップ／サイドパネル用: 検索欄 + 折りたたみ式の絞り込み + 一覧 */
export function ListBrowser(props: {
  settings: Settings;
  barExtra?: ComponentChildren; // 検索欄の右に並べるボタン（サイドパネル）
  onOpen: (id: string, tab?: 'ai') => void;
  activeId?: string | null;
}) {
  const [params, setParams0] = useState<ListParams>({
    ...DEFAULT_PARAMS,
    pinnedFirst: props.settings.pinnedFirst,
  });
  const [page, setPage] = useState(1);
  const list = useRef<HTMLDivElement>(null);
  const previous = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (props.activeId) return;
    const target = previous.current;
    if (target?.isConnected) target.focus({ preventScroll: true });
    previous.current = null;
  }, [props.activeId]);
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = 0;
  }, [params, page]);
  // 検索・絞り込みを変えたら1ページ目に戻す
  const setParams = (p: ListParams) => {
    setParams0(p);
    setPage(1);
  };
  const [showFilters, setShowFilters] = useState(false);
  const [face, setFace] = useState<Settings['listFace']>(props.settings.listFace);
  const categories = useCategories();
  const [reviewId, setReviewId] = useState<string | null>(null);
  const data = useListData(params);
  const paged = pageSlice(data?.items ?? [], page, BROWSER_PAGE_SIZE);
  const shown = data ? { ...data, items: paged.items } : undefined;

  return (
    <section class="browser">
      {/* 検索・絞り込み・表示の切り替えを1行に。件数は検索欄の右端に小さく出す */}
      <div class="browser-bar">
        <div class="search-wrap">
          <SearchBox value={params.q} onInput={(q) => setParams({ ...params, q })} />
          {data && <span class="search-count" aria-live="polite">{t('itemCount', data.items.length)}</span>}
        </div>
        <button
          class={`toggle icon-btn${isFiltered(params) ? ' on' : ''}`}
          aria-expanded={showFilters}
          aria-label={t('filters')}
          title={t('filters')}
          onClick={() => setShowFilters(!showFilters)}
        >
          <Icon name="filter" />
        </button>
        <FaceToggle
          compact
          value={face}
          onChange={(v) => {
            setFace(v);
            void setSettings({ listFace: v });
          }}
        />
        {props.barExtra}
      </div>
      <ActiveFilters params={params} onChange={setParams} categories={categories} />
      {showFilters && (
        <FilterPanel
          params={params}
          onChange={setParams}
          domains={data?.domains ?? []}
          categories={categories}
        />
      )}
      <div class="browser-list" ref={list}>
        <ScrapList
          data={shown}
          onReset={setParams}
          params={params}
          categories={categories}
          density="compact"
          face={face}
          hideCount
          aiRun={setReviewId}
          activeId={props.activeId}
          onOpen={(id, tab) => {
            previous.current = document.activeElement as HTMLElement;
            props.onOpen(id, tab);
          }}
        />
      </div>
      {reviewId && <SendReview id={reviewId} close={() => setReviewId(null)} />}
      <Pager compact page={paged.page} pages={paged.pages} onPage={setPage} />
    </section>
  );
}

/** 一覧全体の表示切り替え: AI要約を主役にするか、元の内容（切り抜いたもの）か */
export function FaceToggle({ value, onChange, compact }: { value: Settings['listFace']; onChange: (v: Settings['listFace']) => void; compact?: boolean }) {
  return (
    <div class="seg face-toggle" role="group" aria-label={t('listFace')}>
      <button aria-pressed={value === 'ai'} aria-label={t('faceAi')} onClick={() => onChange('ai')}>✦ {compact ? 'AI' : t('faceAi')}</button>
      <button aria-pressed={value === 'original'} onClick={() => onChange('original')}>{t('faceOriginal')}</button>
    </div>
  );
}

/** 一覧からも、送信前に実際のプロンプトを確認できるようにする。 */
function SendReview({ id, close }: { id: string; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState<{ settings: Settings; name: string; recipe: string; templateId: string; prompt: string; withMemo?: string }>();
  const [includeMemo, setIncludeMemo] = useState(false);
  const prompt = (includeMemo && draft?.withMemo ? draft.withMemo : draft?.prompt) ?? '';
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    let active = true;
    async function prepare() {
      const settings = await getSettings();
      const svc = pickService(settings);
      const name = settings.aiButtonService === GEMINI_API ? t('geminiApiName')
        : svc?.id === settings.aiButtonService ? svc.name : '';
      const built = await promptFor(id, settings, settings.aiButtonTemplateId, { reviewMemo: true });
      if (!name || !built || (!built.prompt.trim() && !built.withMemo?.trim())) throw new Error();
      if (active) setDraft({ settings, name, recipe: built.tpl.name, templateId: built.tpl.id, prompt: built.prompt, withMemo: built.withMemo });
    }
    void prepare().catch(() => { if (active) setFailed(true); });
    return () => { active = false; el.close(); };
  }, [id]);
  return (
    <dialog class="send-review" ref={dialog} onCancel={close} aria-label={t('checkSend')}>
      <h2>{t('checkSend')}</h2>
      {draft ? (
        <>
          <p>{draft.recipe} · {draft.name}</p>
          {draft.withMemo && <label class="check"><input type="checkbox" checked={includeMemo}
            onChange={(e) => setIncludeMemo(e.currentTarget.checked)} />{t('includeMemo')}</label>}
          <pre class="frag-text" tabIndex={0}>{prompt}</pre>
        </>
      ) : <p role="status">{failed ? t('aiRunFailed') : '…'}</p>}
      <div class="send-actions">
        <button autoFocus onClick={close}>{t('cancel')}</button>
        {draft && <button class="primary" disabled={!prompt.trim()} onClick={() => {
          void runAi(draft.settings, id, { serviceId: draft.settings.aiButtonService, templateId: draft.templateId, reviewedPrompt: prompt });
          close();
        }}>{t('sendTo', draft.name)}</button>}
      </div>
    </dialog>
  );
}
