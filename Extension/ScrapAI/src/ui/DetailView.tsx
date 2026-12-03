import { useEffect, useRef, useState } from 'preact/hooks';
import {
  archiveScraps,
  createCategory,
  db,
  deleteFragments,
  deleteScraps,
  listFragments,
  restoreScraps,
  setCategoryOn,
  splitFragment,
  updateScrap,
} from '@/lib/db';
import { getLocale, t } from '@/lib/i18n';
import type { AiAnswer, Scrap } from '@/lib/types';
import { AiPanel } from './AiPanel';
import { ConfirmDelete } from './ConfirmDelete';
import { Snapshots } from './Snapshots';
import { canTranslate, looksForeign, translateFailure, translateNoteKey, translateTexts } from './translate';
import { answerExcerpt, answerHeadline, answerMarkdown, latestAnswer, primaryAnswer } from '@/lib/ai';
import { listAiAnswers, revertTitle } from '@/lib/ai-db';
import { fragLabel, formatDateTime } from './format';
import { Icon, SourceMark } from './icons';
import { useCategories, useLive } from './hooks';
import { copyMarkdown } from './md-export';
import { copyText } from './clipboard';
import { GENRES, genreLabel, isGenreKey } from '@/lib/classify';
import { addTopic, pendingTopics, setGenre } from '@/lib/classify-db';
import { getSettings } from '@/lib/settings';

// 詳細のタブは項目を切り替えても保つ（同じ画面を開いている間だけ）
let lastTab: 'body' | 'ai' = 'body';

/** 項目の詳細: タイトル・評価・ピン・カテゴリ・メモ・断片・アーカイブ操作 */
export function DetailView(props: {
  scrapId: string;
  onClose?: () => void;
  closeLabel?: string;
  onOpenOther?: (id: string) => void; // 切り出した項目を開く
}) {
  const { scrapId } = props;
  const scrap = useLive(async () => (await db.scraps.get(scrapId)) ?? null, [scrapId]);
  const frags = useLive(() => listFragments(scrapId), [scrapId]) ?? [];
  const categories = useCategories();
  const answers = useLive(() => listAiAnswers(scrapId), [scrapId]) ?? [];
  const latest = primaryAnswer(answers); // 要点のある最新の回答（作るレシピの結果では置き換えない）
  const isNote = scrap?.kind === 'note';
  const few = categories.length <= 6; // カテゴリが少ないうちは全部を並べて押すだけで付け外し

  const [title, setTitle] = useState('');
  const [memo, setMemo] = useState('');
  const [newCat, setNewCat] = useState('');
  const [addingCat, setAddingCat] = useState(false);
  // 本文の翻訳（表示だけ。保存しない）
  const [trFrags, setTrFrags] = useState<Map<string, string> | null>(null);
  const [trBusy, setTrBusy] = useState(false);
  const [trNote, setTrNote] = useState('');
  const [menuNote, setMenuNote] = useState(''); // 「…」メニューの操作の結果（コピーしました など）
  useEffect(() => {
    if (!menuNote) return;
    const h = setTimeout(() => setMenuNote(''), 4000);
    return () => clearTimeout(h);
  }, [menuNote]);
  const [tab, setTab] = useState<'body' | 'ai'>(lastTab);
  const chooseTab = (v: 'body' | 'ai') => {
    lastTab = v;
    setTab(v);
  };
  const loadedFor = useRef<string | null>(null);
  const memoTimer = useRef<number | undefined>(undefined);
  const pendingMemo = useRef<string | null>(null);

  // 項目を切り替えたときだけ入力欄を初期化する（編集中に他タブの更新で上書きしない）
  const lastTitle = useRef('');
  useEffect(() => {
    if (scrap && loadedFor.current !== scrap.id) {
      loadedFor.current = scrap.id;
      lastTitle.current = scrap.title;
      setTitle(scrap.title);
      setMemo(scrap.memo);
    } else if (scrap && scrap.title !== lastTitle.current) {
      // タイトルが外部（日本語訳の適用など）で変わったとき、編集中でなければ反映する
      const prev = lastTitle.current;
      lastTitle.current = scrap.title;
      setTitle((cur) => (cur === prev ? scrap.title : cur));
    }
  }, [scrap]);

  const flushMemo = () => {
    window.clearTimeout(memoTimer.current);
    if (pendingMemo.current !== null) {
      void updateScrap(scrapId, { memo: pendingMemo.current });
      pendingMemo.current = null;
    }
  };
  // 閉じる・切り替え時に未保存のメモを書き込む
  useEffect(() => {
    window.addEventListener('pagehide', flushMemo);
    return () => {
      window.removeEventListener('pagehide', flushMemo);
      flushMemo();
    };
  }, [scrapId]);

  if (scrap === undefined) return <p class="empty" role="status">…</p>;
  if (scrap === null) {
    return (
      <div class="detail">
        <p class="empty">{t('itemNotFound')}</p>
        {props.onClose && <button onClick={props.onClose}>{props.closeLabel ?? t('back')}</button>}
      </div>
    );
  }

  const archived = scrap.archivedAt != null;

  async function commitTitle() {
    const next = title.trim();
    if (!next) return setTitle(scrap!.title);
    // 手で付けたタイトルを新しい基準にする（以後の「元に戻す」はこのタイトルに戻る）
    if (next !== scrap!.title) await updateScrap(scrapId, { title: next, originalTitle: undefined });
  }

  async function onMemoInput(v: string) {
    setMemo(v);
    pendingMemo.current = v;
    window.clearTimeout(memoTimer.current);
    memoTimer.current = window.setTimeout(flushMemo, 600);
  }

  async function addCategory() {
    const name = newCat.trim();
    if (!name) return;
    const c = await createCategory(name);
    await setCategoryOn([scrapId], c.id, true);
    setNewCat('');
  }

  async function removeForever() {
    await deleteScraps([scrapId]);
    props.onClose?.();
  }

  async function toggleTranslate() {
    setTrNote('');
    if (trFrags) return setTrFrags(null);
    setTrBusy(true);
    try {
      const out = await translateTexts(frags.map((f) => f.text));
      if (!out) setTrNote(t('translateSame'));
      else setTrFrags(new Map(frags.map((f, i) => [f.id, out[i] ?? f.text])));
    } catch (e) {
      setTrNote(t(translateNoteKey(translateFailure(e))));
    } finally {
      setTrBusy(false);
    }
  }

  async function split(fragId: string) {
    const newId = await splitFragment(fragId);
    if (newId) props.onOpenOther?.(newId);
  }


  return (
    <article class="detail">
      <div class="detail-top">
        {props.onClose && (
          <button class="link back" onClick={props.onClose}>
            <Icon name="back" size={14} /> {props.closeLabel ?? t('back')}
          </button>
        )}
        <span class="spacer" />
        <button
          class="icon-btn pin-btn"
          aria-pressed={scrap.pinned}
          aria-label={scrap.pinned ? t('pinned') : t('pin')}
          title={scrap.pinned ? t('pinned') : t('pin')}
          onClick={() => updateScrap(scrapId, { pinned: !scrap.pinned })}
        >
          📌
        </button>
        <details class="menu">
          <summary class="icon-btn" aria-label={t('moreActions')} title={t('moreActions')}>
            <Icon name="more" />
          </summary>
          <div
            class="menu-list"
            onClick={(e) => {
              // 操作したらメニューを閉じる
              const d = (e.currentTarget as HTMLElement).closest('details');
              if (d && (e.target as HTMLElement).closest('button:not(.danger)')) d.open = false;
            }}
          >
            <button onClick={async () => setMenuNote(await copyMarkdown([scrapId], (await getSettings()).mdExport))}>{t('mdCopy')}</button>
            <hr />
            {!archived ? (
              <button onClick={() => archiveScraps([scrapId])}>{t('archive')}</button>
            ) : (
              <button onClick={() => restoreScraps([scrapId])}>{t('restore')}</button>
            )}
            <hr />
            <ConfirmDelete label={t('deleteForever')} onConfirm={removeForever} />
          </div>
        </details>
      </div>

      <header class="detail-head">
        <div class="title-row">
        {scrap.originalTitle && latest && answerHeadline(latest) === scrap.title && (
          <span class="ai-badge" title={t('aiTitleBadge')}>AI</span>
        )}
        <textarea
          class="title-input"
          rows={1}
          value={title}
          aria-label={t('titleLabel')}
          onInput={(e) => setTitle((e.target as HTMLTextAreaElement).value.replace(/\n/g, ''))}
          onBlur={commitTitle}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              (e.target as HTMLTextAreaElement).blur();
            }
          }}
        />
        </div>
        {scrap.originalTitle && (
          <p class="original-title">
            {t('originalTitle', scrap.originalTitle)}{' '}
            <button class="link" onClick={() => revertTitle(scrapId)}>{t('translationRevert')}</button>
          </p>
        )}
        <p class="detail-meta">
          {isNote ? (
            <span class="src-link"><span class="note-chip">{t('noteBadge')}</span> {t('noteFrom', scrap.sourceIds?.length ?? 0)}</span>
          ) : (
            <>
              <SourceMark domain={scrap.domain} />
              <a href={scrap.url} target="_blank" rel="noopener noreferrer" class="src-link">
                {scrap.domain} <Icon name="external" size={12} />
              </a>
            </>
          )}
          <time title={formatDateTime(scrap.createdAt)}>{t('savedAt', formatDateTime(scrap.createdAt))}</time>
          {!isNote && (trFrags || (canTranslate() && looksForeign(`${scrap.title} ${frags[0]?.text.slice(0, 300) ?? ''}`))) && (
            <button class="link" disabled={trBusy} onClick={toggleTranslate}>
              <Icon name="translate" size={13} /> {trFrags ? t('showOriginal') : trBusy ? t('translating') : t('translate')}
            </button>
          )}
          {trNote && <span class="warn">{trNote}</span>}
          {menuNote && <span class="muted" role="status">{menuNote}</span>}
          {archived && <span class="badge">{t('archivedBadge')}</span>}
        </p>

        <div class="detail-tags">
          {!isNote && <GenreSelect scrap={scrap} />}
          <div class="rating" role="group" aria-label={t('rating')}>
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                class="star"
                aria-label={t('starLabel', n)}
                aria-pressed={(scrap.stars ?? 0) >= n}
                onClick={() => updateScrap(scrapId, { stars: scrap.stars === n ? null : n })}
              >
                {(scrap.stars ?? 0) >= n ? '★' : '☆'}
              </button>
            ))}
          </div>
          {/* カテゴリは押すだけで付け外しできる。数が多いときは、付いているものだけ並べ、残りは「＋カテゴリ」から選ぶ */}
          {categories.filter((c) => few || scrap.categoryIds.includes(c.id)).map((c) => {
            const on = scrap.categoryIds.includes(c.id);
            return (
              <button
                key={c.id}
                class="chip toggle-chip"
                aria-pressed={on}
                onClick={() => setCategoryOn([scrapId], c.id, !on)}
              >
                {on ? '✓ ' : ''}{c.name}
              </button>
            );
          })}
          {/* AIの話題案（手でカテゴリを付けていた項目では自動で付けないので、押して付ける） */}
          {pendingTopics(scrap, categories).map((name) => (
            <button key={name} class="chip suggest-chip" title={t('topicSuggest')} onClick={() => addTopic(scrapId, name)}>
              + {name}
            </button>
          ))}
          {addingCat ? (
            <form
              class="inline-form cat-add"
              onSubmit={(e) => {
                e.preventDefault();
                void addCategory().then(() => setAddingCat(false));
              }}
            >
              <input
                value={newCat}
                placeholder={t('newCategory')}
                aria-label={t('newCategory')}
                autoFocus
                onInput={(e) => setNewCat((e.target as HTMLInputElement).value)}
                onKeyDown={(e) => e.key === 'Escape' && setAddingCat(false)}
              />
              <button type="submit" disabled={!newCat.trim()}>{t('addCategory')}</button>
              {!few && (
                <span class="cat-pick" role="group" aria-label={t('categories')}>
                  {categories
                    .filter((c) => !scrap.categoryIds.includes(c.id) && c.name.toLowerCase().includes(newCat.trim().toLowerCase()))
                    .slice(0, 12)
                    .map((c) => (
                      <button key={c.id} type="button" class="chip toggle-chip" aria-pressed={false} onClick={() => setCategoryOn([scrapId], c.id, true)}>
                        {c.name}
                      </button>
                    ))}
                </span>
              )}
            </form>
          ) : (
            <button class="link" onClick={() => setAddingCat(true)}>{t('addCategoryShort')}</button>
          )}
        </div>

        <textarea
          class="memo"
          rows={memo ? 3 : 1}
          value={memo}
          placeholder={t('memoPlaceholder')}
          aria-label={t('memo')}
          onInput={(e) => onMemoInput((e.target as HTMLTextAreaElement).value)}
          onBlur={flushMemo}
        />
      </header>

      {!isNote && latest && latest.parseStatus !== 'failed' && (
        <section class="ai-summary-box" aria-label={t('aiSummaryBox')}>
          <h4>
            <span class="ai-mark">✦ {t('aiSummaryBox')}</span>
            <span class="spacer" />
            <button class="link" onClick={() => chooseTab('ai')}>{t('aiSeeAll')}</button>
          </h4>
          {/* 見出しがタイトルと同じなら重ねて出さない */}
          {answerHeadline(latest) && answerHeadline(latest) !== scrap.title && <p class="answer-headline">{answerHeadline(latest)}</p>}
          {/* AIの回答はプレーンテキストとして表示する */}
          <pre class="frag-text">{latest.sections.find((x) => x.key === 'summary')?.body ?? answerExcerpt(latest)}</pre>
        </section>
      )}

      <div class="tabs" role="tablist" aria-label={t('detailTabs')}>
        <button role="tab" aria-selected={tab === 'body'} onClick={() => chooseTab('body')}>
          {isNote ? t('noteTab') : t('tabBody')} <span class="tab-count">{isNote ? scrap.sourceIds?.length ?? 0 : frags.length}</span>
        </button>
        <button role="tab" aria-selected={tab === 'ai'} onClick={() => chooseTab('ai')}>
          ✦ AI <span class="tab-count">{scrap.aiAnswerCount}</span>
        </button>
      </div>

      {tab === 'body' && isNote && (
        <div role="tabpanel">
          <NoteBody scrap={scrap} answers={answers} onOpen={props.onOpenOther} onAsk={() => chooseTab('ai')} />
        </div>
      )}

      {tab === 'body' && !isNote && (
        <div role="tabpanel">
          <Snapshots scrapId={scrapId} />
          {frags.length === 0 && <p class="empty">{t('noFragments')}</p>}
          <ul class="frags">
            {frags.map((f) => (
              <li key={f.id} class={`frag frag-${f.source}`}>
                <div class="frag-head">
                  <span class="frag-label">{fragLabel(f.fieldLabel)}</span>
                  {f.anchor && <span class="muted">{f.anchor}</span>}
                  {f.truncated && <span class="badge">{t('fragTruncated')}</span>}
                  <span class="spacer" />
                  {frags.length > 1 && (
                    <button class="link" onClick={() => split(f.id)}>{t('fragSplit')}</button>
                  )}
                  <button
                    class="link"
                    onClick={async () => {
                      if (window.confirm(t('confirmDeleteFragment'))) await deleteFragments([f.id]);
                    }}
                  >
                    {t('fragDelete')}
                  </button>
                </div>
                {/* 抽出結果は常にプレーンテキストとして表示する（HTMLとして解釈しない） */}
                <pre class="frag-text">{trFrags?.get(f.id) ?? f.text}</pre>
                {(f.extras?.length || f.permalink) && (
                  <p class="frag-extras">
                    {f.extras?.map((x) => (
                      <span key={x.label}>{fragLabel(x.label)}: {x.text}</span>
                    ))}
                    {f.permalink && (
                      <a href={f.permalink} target="_blank" rel="noreferrer noopener">{t('openPage')}</a>
                    )}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {tab === 'ai' && (
        <div role="tabpanel">
          <AiPanel scrap={scrap} frags={frags} />
        </div>
      )}
    </article>
  );
}

/** ノートの中身: 最新のAIの結果（Markdownの文字のまま）と、元の項目の一覧 */
function NoteBody(props: { scrap: Scrap; answers: AiAnswer[]; onOpen?: (id: string) => void; onAsk: () => void }) {
  const lang = getLocale();
  const main = latestAnswer(props.answers);
  const ids = props.scrap.sourceIds ?? [];
  const sources = useLive(async () => db.scraps.bulkGet(ids), [ids.join()]) ?? [];
  const [note, setNote] = useState('');
  return (
    <div class="note-body">
      {main ? (
        <>
          {/* AIの回答はプレーンテキストとして表示する */}
          <pre class="frag-text note-text">{answerMarkdown(main, lang)}</pre>
          <p class="answer-actions">
            <button onClick={async () => setNote((await copyText(answerMarkdown(main, lang))) ? t('copied') : t('copyFailed'))}>{t('aiCopyResult')}</button>
            {note && <span class="muted" role="status">{note}</span>}
          </p>
        </>
      ) : (
        <p class="empty">
          {t('noteEmpty')} <button class="link" onClick={props.onAsk}>{t('noteAsk')}</button>
        </p>
      )}
      <h4 class="note-sources-head">{t('noteSources')}</h4>
      <ol class="note-sources">
        {ids.map((id, i) => {
          const s = sources[i];
          return (
            <li key={id}>
              {s ? (
                <>
                  {props.onOpen ? <button class="link" onClick={() => props.onOpen!(id)}>{s.title}</button> : <span>{s.title}</span>}
                  {s.domain && <span class="muted"> · {s.domain}</span>}
                </>
              ) : (
                <span class="muted">{t('noteSourceGone')}</span>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** 種類を選ぶ（決まった7つ・AIが作った種類・新しく入力）。手で選んだものはAIが書き換えない */
function GenreSelect({ scrap }: { scrap: Scrap }) {
  const lang = getLocale();
  const custom = useLive(async () => {
    const set = new Set<string>();
    await db.scraps.each((s) => s.genre && !isGenreKey(s.genre) && set.add(s.genre));
    return [...set].sort();
  }, []) ?? [];
  const NEW = '!new';
  return (
    <select
      class={`genre-select${scrap.genreBy === 'ai' ? ' by-ai' : ''}`}
      aria-label={t('genre')}
      title={scrap.genreBy === 'ai' ? t('genreByAi') : t('genre')}
      value={scrap.genre ?? ''}
      onChange={async (e) => {
        const el = e.target as HTMLSelectElement;
        let v: string | null = el.value || null;
        if (v === NEW) {
          v = window.prompt(t('genreNewPrompt'))?.trim().replace(/^!+/, '').slice(0, 16) || null;
          if (!v) return void (el.value = scrap.genre ?? '');
        }
        await setGenre([scrap.id], v);
      }}
    >
      <option value="">{t('genreNone')}</option>
      {GENRES.map((g) => <option key={g} value={g}>{genreLabel(g, lang)}</option>)}
      {custom.length > 0 && (
        <optgroup label={t('genreCustom')}>
          {custom.map((g) => <option key={g} value={g}>{g}</option>)}
        </optgroup>
      )}
      <option value={NEW}>{t('genreNew')}</option>
    </select>
  );
}
