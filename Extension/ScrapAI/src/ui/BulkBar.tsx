import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { archiveScraps, deleteScraps, restoreScraps, setCategoryOn, setPinnedOn, setStarsOn } from '@/lib/db';
import { t } from '@/lib/i18n';
import type { ViewMode } from '@/lib/query';
import { getSettings, setSettings } from '@/lib/settings';
import { deleteSnapshotsOf } from '@/lib/snapshot';
import { DEFAULT_SETTINGS, type Category, type MdExportOptions, type Scrap } from '@/lib/types';
import { ConfirmDelete } from './ConfirmDelete';
import { Icon } from './icons';
import { copyMarkdown, copyMultiPrompt, downloadMarkdown, writeMarkdownFolder } from './md-export';
import { BulkAiMenu } from './BulkAi';

/** ボタンから開く小さなメニュー。外をクリックするか Esc で閉じる */
function Popover(props: { icon: string; label: string; disabled?: boolean; openSignal?: number; children: (close: () => void, bySignal: boolean) => ComponentChildren }) {
  const [open, setOpen] = useState(false);
  const [bySignal, setBySignal] = useState(false); // 外からの合図で開いたか（手で開いたときは false）
  // 外から開く合図（「この話題でノートを作る」など）
  useEffect(() => {
    if (!props.openSignal) return;
    setOpen(true);
    setBySignal(true);
  }, [props.openSignal]);
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  useEffect(() => {
    if (props.disabled) setOpen(false);
  }, [props.disabled]);
  return (
    <span class="pop" ref={box}>
      <button class="bulk-btn" disabled={props.disabled} aria-haspopup="menu" aria-expanded={open} aria-label={props.label} title={props.label} onClick={() => {
        setOpen(!open);
        setBySignal(false);
      }}>
        <Icon name={props.icon} size={15} />
        <span class="bulk-label">{props.label}</span>
        <span class="caret" aria-hidden="true">▾</span>
      </button>
      {open && (
        <div class="pop-list" role="menu">
          {props.children(() => setOpen(false), bySignal)}
        </div>
      )}
    </span>
  );
}

/** ページ選択は常設。選択した時だけ編集操作を表示する。 */
export function BulkBar(props: {
  items: Scrap[]; // 絞り込み後の全件
  pageIds: string[]; // 今のページに出ている項目
  selection: Set<string>;
  categories: Category[];
  view: ViewMode;
  activeId: string | null;
  onSelectPage: (checked: boolean) => void;
  onClear: () => void;
  onActiveGone: () => void;
  onOpen?: (id: string) => void; // 作ったノートを詳細で開く
  toBook: (ids: string[]) => void;
  noteRequest?: number; // 増えたら、AIメニューを「まとめてノート」で開く
}) {
  const { selection } = props;
  const sel = props.items.filter((s) => selection.has(s.id));
  const ids = sel.map((s) => s.id);
  const none = ids.length === 0;
  const pageSelected = props.pageIds.filter((id) => selection.has(id)).length;
  const check = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (check.current) check.current.indeterminate = pageSelected > 0 && pageSelected < props.pageIds.length;
  }, [pageSelected, props.pageIds.length]);
  const allPinned = sel.length > 0 && sel.every((s) => s.pinned);

  // 書き出し（Markdown）。含める内容は設定に覚えておく
  const [md, setMd] = useState<MdExportOptions>(DEFAULT_SETTINGS.mdExport);
  const [note, setNote] = useState('');
  useEffect(() => void getSettings().then((s) => setMd(s.mdExport)), []);
  useEffect(() => {
    if (!note) return;
    const h = setTimeout(() => setNote(''), 6000);
    return () => clearTimeout(h);
  }, [note]);
  const setMdOpt = (patch: Partial<MdExportOptions>) => {
    const next = { ...md, ...patch };
    setMd(next);
    void setSettings({ mdExport: next });
  };
  const run = (close: () => void, fn: () => Promise<string>) => {
    close();
    void fn().then(setNote, (e: unknown) => setNote(`${t('mdFailed')}: ${e instanceof Error ? e.message : String(e)}`));
  };

  const done = async (fn: () => Promise<void>, clear = false) => {
    await fn();
    if (clear) props.onClear();
  };

  return (
    <div class={`bulkbar${none ? ' idle' : ''}`} role="toolbar" aria-label={none ? t('bulkHint') : t('selected', ids.length)}>
      <input
        ref={check}
        type="checkbox"
        class="bulk-check"
        aria-label={t('selectAll')}
        checked={props.pageIds.length > 0 && pageSelected === props.pageIds.length}
        disabled={!props.pageIds.length}
        onChange={(e) => props.onSelectPage(e.currentTarget.checked)}
      />
      {/* 狭いときは短い言葉にする（名前は aria-label で変えない） */}
      <button class="link" aria-label={t('selectAll')} onClick={() => props.onSelectPage(true)} disabled={props.pageIds.length === 0}>
        <span class="long">{t('selectAll')}</span><span class="short">{t('selectAllShort')}</span>
      </button>
      <button class="link" aria-label={t('clearSelection')} onClick={props.onClear} disabled={none}>
        <span class="long">{t('clearSelection')}</span><span class="short">{t('clearSelectionShort')}</span>
      </button>
      <strong class="bulk-count" aria-live="polite">{none ? '' : t('selected', ids.length)}</strong>
      <span class="bulk-sep" aria-hidden="true" />

      {sel.some(s=>!s.kind) && <button class="primary to-book" onClick={()=>props.toBook(sel.filter(s=>!s.kind).map(s=>s.id))}>{t('toBook')}</button>}
      <Popover icon="tag"  label={t('bulkCategory')} disabled={none}>
        {() =>
          props.categories.length === 0 ? (
            <p class="pop-empty">{t('categoryNone')}</p>
          ) : (
            props.categories.map((c) => {
              const n = sel.filter((s) => s.categoryIds.includes(c.id)).length;
              const state = n === 0 ? 'none' : n === sel.length ? 'all' : 'some';
              return (
                <button key={c.id} role="menuitemcheckbox" aria-checked={state === 'all' ? 'true' : state === 'some' ? 'mixed' : 'false'} onClick={() => setCategoryOn(ids, c.id, state !== 'all')}>
                  <span class="tick">{state === 'all' ? '✓' : state === 'some' ? '–' : ''}</span>
                  {c.name}
                </button>
              );
            })
          )
        }
      </Popover>

      <Popover icon="star" label={t('bulkRating')} disabled={none}>
        {(close) => (
          <>
            {[1, 2, 3, 4, 5].map((n) => (
              <button key={n} role="menuitem" aria-label={t('starLabel', n)} onClick={() => void setStarsOn(ids, n).then(close)}>
                <span class="stars-on">{'★'.repeat(n)}</span>
                <span class="stars-off">{'★'.repeat(5 - n)}</span>
              </button>
            ))}
            <hr />
            <button role="menuitem" onClick={() => void setStarsOn(ids, null).then(close)}>{t('bulkRatingClear')}</button>
          </>
        )}
      </Popover>

      <button class="bulk-btn" disabled={none} aria-pressed={allPinned} aria-label={allPinned ? t('bulkUnpin') : t('bulkPin')} title={allPinned ? t('bulkUnpin') : t('bulkPin')} onClick={() => void setPinnedOn(ids, !allPinned)}>
        <Icon name="pin" size={15} />
        <span class="bulk-label">{allPinned ? t('bulkUnpin') : t('bulkPin')}</span>
      </button>

      {props.view !== 'archived' && (
        <button class="bulk-btn" disabled={none} aria-label={t('archive')} title={t('archive')} onClick={() => void done(() => archiveScraps(ids), true)}>
          <Icon name="archive" size={15} />
          <span class="bulk-label">{t('archive')}</span>
        </button>
      )}
      {props.view !== 'active' && (
        <button class="bulk-btn" disabled={none} aria-label={t('restore')} title={t('restore')} onClick={() => void done(() => restoreScraps(ids), true)}>
          <Icon name="undo" size={15} />
          <span class="bulk-label">{t('restore')}</span>
        </button>
      )}

      <Popover icon="spark" label={t('bulkAi')} disabled={!sel.some(s=>!s.book)} openSignal={props.noteRequest}>
        {(close, bySignal) => <BulkAiMenu ids={sel.filter(s=>!s.book).map(s=>s.id)} close={close} onNote={setNote} onOpen={props.onOpen} initialMode={bySignal ? 'note' : 'each'} key={bySignal ? `n${props.noteRequest}` : 'each'} />}
      </Popover>

      <Popover icon="copy" label={t('bulkExport')} disabled={none}>
        {(close) => (
          <>
            <button role="menuitem" onClick={() => run(close, () => copyMarkdown(ids, md))}>{t('mdCopy')}</button>
            <button role="menuitem" onClick={() => run(close, () => writeMarkdownFolder(ids, md))}>{t('mdToFolder')}</button>
            <button role="menuitem" class="sub" onClick={() => run(close, () => writeMarkdownFolder(ids, md, true))}>{t('mdChangeFolder')}</button>
            <button role="menuitem" onClick={() => run(close, () => downloadMarkdown(ids, md))}>{t('mdDownload')}</button>
            <hr />
            <button role="menuitem" onClick={() => run(close, () => copyMultiPrompt(ids))} title={t('mdPromptHelp')}>{t('mdPrompt')}</button>
            <hr />
            <p class="pop-head">{t('mdInclude')}</p>
            {(
              [
                ['url', t('mdIncUrl')],
                ['memo', t('memo')],
                ['body', t('mdIncBody')],
                ['frontmatter', t('mdIncFrontmatter')],
              ] as const
            ).map(([k, label]) => (
              <button key={k} role="menuitemcheckbox" aria-checked={md[k]} onClick={() => setMdOpt({ [k]: !md[k] })}>
                <span class="tick">{md[k] ? '✓' : ''}</span>
                {label}
              </button>
            ))}
            {(['main', 'all', 'none'] as const).map((v) => (
              <button key={v} role="menuitemradio" aria-checked={md.ai === v} onClick={() => setMdOpt({ ai: v })}>
                <span class="tick">{md.ai === v ? '●' : ''}</span>
                {v === 'main' ? t('mdAiMain') : v === 'all' ? t('mdAiAll') : t('mdAiNone')}
              </button>
            ))}
          </>
        )}
      </Popover>

      <Popover icon="more" label={t('bulkMore')} disabled={none}>
        {() => (
          <>
            <ConfirmDelete label={t('bulkDeleteSnapshots', ids.length)} onConfirm={() => deleteSnapshotsOf(ids)} />
            <hr />
            <ConfirmDelete
              label={t('bulkDelete', ids.length)}
              onConfirm={async () => {
                const hadActive = props.activeId && selection.has(props.activeId);
                await done(() => deleteScraps(ids), true);
                if (hadActive) props.onActiveGone();
              }}
            />
          </>
        )}
      </Popover>
      {note && <span class="bulk-note" role="status">{note}</span>}
    </div>
  );
}
