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
import { addTopic, pendingTopics, setGenre, topicKey } from '@/lib/classify-db';
import { getSettings } from '@/lib/settings';

/** 項目の詳細: タイトル・評価・ピン・カテゴリ・メモ・断片・アーカイブ操作 */
export type DetailTab = 'body' | 'organize' | 'ai';
export function DetailView(props: {
  initialTab?: DetailTab;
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
  const suggestions = scrap ? pendingTopics(scrap, categories) : [];

  const [title, setTitle] = useState('');
  const [memo, setMemo] = useState('');
  const [newCat, setNewCat] = useState('');
  const [aiVisited, setAiVisited] = useState(props.initialTab === 'ai');
  const tabs = useRef<HTMLDivElement>(null);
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
  const [tab, setTab] = useState<DetailTab>(props.initialTab ?? 'body');
  const chooseTab = (v: typeof tab) => {
    if (v === 'ai') setAiVisited(true);
    setTab(v);
    if (tabs.current && tabs.current.getBoundingClientRect().top <= 1) tabs.current.scrollIntoView({ block: 'start' });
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
    const c = categories.find((x) => topicKey(x.name) === topicKey(name)) ?? await createCategory(name);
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
          readOnly={!!scrap.book}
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
            <span class="src-link"><span class="note-chip">{t(scrap.book?'bExportPage':'noteBadge')}</span> {t('noteFrom', scrap.sourceIds?.length ?? 0)}</span>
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

      </header>
      <div ref={tabs} class="tabs" role="tablist" aria-label={t('detailTabs')}>
        <button role="tab" aria-selected={tab === 'body'} onClick={() => chooseTab('body')}>
          {isNote ? t('noteTab') : t('tabBody')} <span class="tab-count">{isNote ? scrap.sourceIds?.length ?? 0 : frags.length}</span>
        </button>
        <button role="tab" aria-selected={tab === 'organize'} onClick={() => chooseTab('organize')}>
          {t('organize')} {suggestions.length > 0 && <span class="suggest-count">{suggestions.length}</span>}
        </button>
        <button role="tab" aria-selected={tab === 'ai'} onClick={() => chooseTab('ai')}>
          ✦ AI <span class="tab-count">{scrap.aiAnswerCount}</span>
        </button>
      </div>

      {tab === 'organize' && (
        <section class="organize" role="tabpanel">
          <div class="organize-line">
            {!isNote && <div><h3>{t('oneGenre')}</h3><GenreSelect scrap={scrap} />
              {scrap.genreBy === 'ai' && <button class="link" onClick={() => setGenre([scrapId], scrap.genre!)}>{t('keepGenre')}</button>}
            </div>}
            <div><h3>{t('rating')}</h3>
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
            </div>
          </div>
          <div class="detail-tags">
            <h3>{t('manyTopics')}</h3>
            <form class="topic-search" onSubmit={(e) => { e.preventDefault(); void addCategory(); }}>
              <input type="search" value={newCat} placeholder={t('topicSearch')} aria-label={t('newCategory')}
                onInput={(e) => setNewCat(e.currentTarget.value)} />
              <button disabled={!newCat.trim()}>{t('addCategory')}</button>
            </form>
            <div class="topic-options">
              {categories.filter((c) => scrap.categoryIds.includes(c.id) || topicKey(c.name).includes(topicKey(newCat)))
                .sort((a, b) => Number(scrap.categoryIds.includes(b.id)) - Number(scrap.categoryIds.includes(a.id)))
                .map((c) => {
                  const on = scrap.categoryIds.includes(c.id);
                  return <button key={c.id} class="chip toggle-chip" aria-pressed={on}
                    onClick={() => setCategoryOn([scrapId], c.id, !on)}>{on ? '✓ ' : '+ '}{c.name}</button>;
                })}
            </div>
          </div>
          {suggestions.length > 0 && <div class="topic-proposals">
            <h3>{t('topicProposals')}</h3>
            {suggestions.map((name) => <button key={name} class="chip suggest-chip" onClick={() => addTopic(scrapId, name)}>+ {name}</button>)}
            <button class="link" onClick={() => updateScrap(scrapId, { aiTopics: [] })}>{t('dismissTopics')}</button>
          </div>}
          <h3>{t('memo')}</h3>
          <textarea
            class="memo"
            rows={5}
            value={memo}
            placeholder={t('memoPlaceholder')}
            aria-label={t('memo')}
            onInput={(e) => onMemoInput((e.target as HTMLTextAreaElement).value)}
            onBlur={flushMemo}
          />
        </section>
      )}
      {tab === 'body' && (memo || scrap.genre || scrap.categoryIds.length > 0) && (
        <button class="reading-context" onClick={() => chooseTab('organize')}>
          {scrap.genre && <strong>{genreLabel(scrap.genre, getLocale())}</strong>}
          {categories.filter((c) => scrap.categoryIds.includes(c.id)).map((c) => <span key={c.id}>#{c.name}</span>)}
          {memo && <span class="memo-preview">{memo}</span>}
        </button>
      )}

      {tab === 'body' && !isNote && latest && latest.parseStatus !== 'failed' && (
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

      {tab === 'body' && isNote && (
        <div role="tabpanel">
          <a class="book-open" href={'manager.html#section=books&scrap='+encodeURIComponent(scrap.id)} target="_blank" rel="noopener">{t(scrap.book ? 'editBook' : 'convertBook')} ↗</a>
          {scrap.book ? <pre class="frag-text note-text">{scrap.book.body}</pre> :
          <NoteBody scrap={scrap} answers={answers} onOpen={props.onOpenOther} onAsk={() => chooseTab('ai')} />}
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

      {aiVisited && (
        <div role="tabpanel" hidden={tab !== 'ai'}>
          {scrap.book ? <a class="book-open" href={'manager.html#section=books&scrap='+encodeURIComponent(scrap.id)} target="_blank" rel="noopener">{t('editBook')} ↗</a> : <AiPanel scrap={scrap} frags={frags} />}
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
