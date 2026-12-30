import { browser } from 'wxt/browser';
import { useEffect, useState } from 'preact/hooks';
import {
  createCategory,
  db,
  deleteCategory,
  mergeCategory,
  moveCategory,
  renameCategory,
} from '@/lib/db';
import { getLocale, t } from '@/lib/i18n';
import { DEFAULT_PARAMS, GENRE_NONE, type ListParams } from '@/lib/query';
import { setSettings } from '@/lib/settings';
import type { Category, Settings } from '@/lib/types';
import { applyLocale, applyTheme } from '@/ui/boot';
import { DataSettings } from '@/ui/DataSettings';
import { DetailView } from '@/ui/DetailView';
import { ActiveFilters, FilterPanel, SearchBox, SortSelect } from '@/ui/Filters';
import { Icon } from '@/ui/icons';
import { formatBytes } from '@/ui/format';
import { useCategories, useListData, useLive } from '@/ui/hooks';
import { FaceToggle, ScrapList } from '@/ui/ListBrowser';
import { AiSettings } from '@/ui/AiSettings';
import { BulkBar } from '@/ui/BulkBar';
import { GENRES, genreLabel, isGenreKey } from '@/lib/classify';
import { customGenres, renameGenre } from '@/lib/classify-db';
import { BatchStatus } from '@/ui/BulkAi';
import { Pager, pageSlice } from '@/ui/Pager';
import { SiteSettings } from '@/ui/SiteSettings';
import { SyncSettings, useAutoSync } from '@/ui/SyncSettings';
import { TemplateSettings } from '@/ui/TemplateSettings';

import { Desk, type DeskMode } from '@/ui/Desk';
type Section = DeskMode | 'library' | 'categories' | 'sites' | 'templates' | 'ai' | 'sync' | 'settings';
const SECTIONS: Section[] = ['home', 'books', 'review', 'library', 'categories', 'sites', 'templates', 'ai', 'sync', 'settings'];

const NAV_LABEL: Record<Section, string> = {
  home: 'bookHome', books: 'books', review: 'review',
  library: 'navLibrary',
  categories: 'navCategories',
  sites: 'navSites',
  templates: 'navTemplates',
  ai: 'navAi',
  sync: 'navSync',
  settings: 'navSettings',
};

function sectionFromHash(): Section | null {
  const m = location.hash.match(/section=(\w+)/);
  return SECTIONS.find((s) => s === m?.[1]) ?? null;
}

function scrapIdFromHash(): string | null {
  const m = location.hash.match(/scrap=([^&]+)/);
  return m?.[1] ? decodeURIComponent(m[1]) : null;
}

export function App({ initial }: { initial: Settings }) {
  const [settings, setSettingsState] = useState(initial);
  useAutoSync();
  const [section, setSection] = useState<Section>(sectionFromHash() ?? 'library');
  const [activeId, setActiveId] = useState<string | null>(scrapIdFromHash());
  const [bookId, setBookId] = useState(sectionFromHash() === 'books' ? scrapIdFromHash() : null);
  const [incoming, setIncoming] = useState<string[]>([]);
  function navigate(next: Section, id: string | null = null, ids: string[] = []) {
    setBookId(id);
    setIncoming(ids);
    setSection(next);
    history.replaceState(null, '', '#section=' + next + (id ? '&scrap=' + encodeURIComponent(id) : ''));
    document.querySelector('.m-main')?.scrollTo(0,0);
  }
  const [params, setParams] = useState<ListParams>({ ...DEFAULT_PARAMS, pinnedFirst: initial.pinnedFirst });
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const categories = useCategories();
  const data = useListData(params);
  const changeParams = (p: ListParams) => {
    setParams(p);
    setSelection(new Set());
  };
  // サイドバーの件数（アーカイブ以外をカテゴリ別に数える）
  const counts =
    useLive(async () => {
      let active = 0;
      let archived = 0;
      let untagged = 0;
      const byCat = new Map<string, number>();
      const byGenre = new Map<string, number>(); // 種類ごと（GENRE_NONE = 種類なし）
      await db.scraps.each((s) => {
        if (s.archivedAt != null) return void archived++;
        active++;
        if (!s.categoryIds.length) untagged++;
        s.categoryIds.forEach((c) => byCat.set(c, (byCat.get(c) ?? 0) + 1));
        const g = s.genre || GENRE_NONE;
        byGenre.set(g, (byGenre.get(g) ?? 0) + 1);
      });
      return { active, archived, untagged, byCat, byGenre };
    }, []) ?? { active: 0, archived: 0, untagged: 0, byCat: new Map<string, number>(), byGenre: new Map<string, number>() };
  // 種類の並び: 決まった7つ（ある分だけ）→ AIが作った種類（多い順）→ 種類なし
  const genreList = [
    ...GENRES.filter((g) => counts.byGenre.has(g)),
    ...[...counts.byGenre.entries()].filter(([g]) => !isGenreKey(g) && g !== GENRE_NONE).sort((a, b) => b[1] - a[1]).map(([g]) => g),
    ...(counts.byGenre.has(GENRE_NONE) ? [GENRE_NONE] : []),
  ];

  // ポップアップなどから #scrap=<id> 付きで開かれたとき
  useEffect(() => {
    const onHash = () => {
      const id = scrapIdFromHash();
      const sec = sectionFromHash();
      if (sec) navigate(sec, id);
      else if (id) {
        setActiveId(id);
        setSection('library');
      }
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  async function updateSettings(patch: Partial<Settings>) {
    const next = await setSettings(patch);
    applyLocale(next);
    applyTheme(next);
    setSettingsState(next);
    if (patch.pinnedFirst !== undefined) setParams((p) => ({ ...p, pinnedFirst: next.pinnedFirst }));
  }

  const toggleSelect = (id: string) =>
    setSelection((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const showDetail = section === 'library' && activeId != null;
  const desk = section === 'home' || section === 'books' || section === 'review';
  const layout = desk ? 'manager no-detail workspace' : section === 'library' ? (showDetail ? 'manager' : 'manager no-detail') : 'manager single';

  return (
    <div class={layout}>
      <aside class="m-side">
        <h1 class="brand"><img src="/icon/32.png" width="20" height="20" alt="" />ScrapAI</h1>
        <nav class="m-nav" aria-label="ScrapAI">
          {(['home','books','review'] as const).map(key =>
            <button key={key} aria-current={section === key ? 'page' : undefined} onClick={() => navigate(key)}>{t(NAV_LABEL[key])}</button>)}
          <button
            aria-current={section === 'library' && params.view !== 'archived' && params.category !== 'none' ? 'page' : undefined}
            onClick={() => {
              setActiveId(null);
              navigate('library');
              changeParams({ ...params, view: 'active', category: 'any', genre: '' });
            }}
          >
            {t('navLibrary')}
            <span class="nav-count">{counts.active}</span>
          </button>
          <button
            aria-current={section === 'library' && params.category === 'none' && params.view === 'active' ? 'page' : undefined}
            onClick={() => {
              setActiveId(null);
              navigate('library');
              changeParams({ ...DEFAULT_PARAMS, category: 'none', pinnedFirst: params.pinnedFirst, sort: params.sort });
            }}
          >
            {t('noTopics')}<span class="nav-count">{counts.untagged}</span>
          </button>
          <button
            aria-current={section === 'library' && params.view === 'archived' ? 'page' : undefined}
            onClick={() => {
              setActiveId(null);
              navigate('library');
              changeParams({ ...params, view: 'archived', category: 'any' });
            }}
          >
            {t('viewArchived')}
            <span class="nav-count">{counts.archived}</span>
          </button>
        </nav>

        {genreList.length > 1 && (
          <SideGroup
            id="genres"
            title={t('genres')}
            limit={8}
            items={genreList.map((g) => ({
              key: g,
              label: g === GENRE_NONE ? t('genreNone') : genreLabel(g, getLocale()),
              count: counts.byGenre.get(g) ?? 0,
              current: section === 'library' && params.genre === g,
              keep: g === GENRE_NONE, // 種類なし（これから分類するもの）は「ほか」に入れない
              onClick: () => {
                setActiveId(null);
                navigate('library');
                changeParams({ ...params, genre: params.genre === g ? '' : g });
              },
            }))}
          />
        )}

        {categories.length > 0 && (
          <SideGroup
            id="categories"
            title={t('categories')}
            limit={8}
            // よく使うカテゴリから並べる（AIが話題を足していくと増えるので、少ないものは「ほか」にまとめる）
            items={[...categories]
              .sort((a, b) => (counts.byCat.get(b.id) ?? 0) - (counts.byCat.get(a.id) ?? 0) || a.order - b.order)
              .map((c) => ({
                key: c.id,
                label: c.name,
                count: counts.byCat.get(c.id) ?? 0,
                current: section === 'library' && params.category === c.id,
                onClick: () => {
                  setActiveId(null);
                  navigate('library');
                  changeParams({ ...params, category: params.category === c.id ? 'any' : c.id });
                },
              }))}
          />
        )}

        <nav class="m-nav m-tools" aria-label={t('navSettings')}>
          {SECTIONS.slice(4).map((s) => (
            <button key={s} aria-current={section === s ? 'page' : undefined} onClick={() => navigate(s)}>
              {t(NAV_LABEL[s])}
            </button>
          ))}
        </nav>
      </aside>

      <main class="m-main">
        {desk && <Desk mode={section} id={bookId} incoming={incoming} settings={settings}
          categories={categories} go={navigate} open={id => { navigate('library'); setActiveId(id); }} />}
        {section === 'library' && (
          <Library
            settings={settings}
            params={params}
            setParams={changeParams}
            data={data}
            categories={categories}
            activeId={activeId}
            setActiveId={setActiveId}
            selection={selection}
            toggleSelect={toggleSelect}
            clearSelection={() => setSelection(new Set())}
            selectPage={(ids, checked) => setSelection((prev) => {
              const next = new Set(prev);
              for (const id of ids) {
                if (checked) next.add(id);
                else next.delete(id);
              }
              return next;
            })}
            toBook={ids => navigate('books', null, ids)}
            onPageSize={(pageSize) => updateSettings({ pageSize })}
            onDensity={(listStyle) => updateSettings({ listStyle })}
            onColumns={(cardColumns) => updateSettings({ cardColumns })}
            onFace={(listFace) => updateSettings({ listFace })}
            onSnapshots={(listSnapshots) => updateSettings({ listSnapshots })}
          />
        )}
        {section === 'categories' && <CategoryManager categories={categories} />}
        {section === 'sites' && <SiteSettings />}
        {section === 'templates' && <TemplateSettings />}
        {section === 'ai' && <AiSettings settings={settings} onChange={updateSettings} />}
        {section === 'sync' && <SyncSettings />}
        {section === 'settings' && <SettingsPane settings={settings} onChange={updateSettings} />}
      </main>

      {showDetail && (
        <aside class="m-detail">
          <DetailView
            key={activeId!}
            scrapId={activeId!}
            closeLabel={t('close')}
            onClose={() => setActiveId(null)}
            onOpenOther={(id) => setActiveId(id)}
          />
        </aside>
      )}
    </div>
  );
}

function Library(props: {
  settings: Settings;
  params: ListParams;
  setParams: (p: ListParams) => void;
  data: ReturnType<typeof useListData>;
  categories: Category[];
  activeId: string | null;
  setActiveId: (id: string | null) => void;
  selection: Set<string>;
  toggleSelect: (id: string) => void;
  clearSelection: () => void;
  selectPage: (ids: string[], checked: boolean) => void;
  toBook: (ids: string[]) => void;
  onPageSize: (n: number) => void;
  onDensity: (d: Settings['listStyle']) => void;
  onColumns: (n: number) => void;
  onFace: (v: Settings['listFace']) => void;
  onSnapshots: (on: boolean) => void;
}) {
  const { selection, params } = props;
  const [viewOpen, setViewOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [page, setPage] = useState(1);
  const paged = pageSlice(props.data?.items ?? [], page, props.settings.pageSize);
  // 検索・絞り込み・並び替えを変えたら1ページ目に戻す
  useEffect(() => setPage(1), [JSON.stringify(params)]);
  useEffect(() => {
    document.querySelector('.m-main')?.scrollTo(0, 0);
  }, [page, params]);
  const [sizeText, setSizeText] = useState(String(props.settings.pageSize));
  function commitSize() {
    const n = Math.floor(Number(sizeText));
    if (!Number.isFinite(n) || n < 10) return setSizeText(String(props.settings.pageSize));
    const size = Math.min(500, n);
    setSizeText(String(size));
    props.onPageSize(size);
    setPage(1);
  }

  return (
    <>
      <div class="library-heading">
        <h2>{params.view === 'archived' ? t('viewArchived') : params.category === 'none' ? t('noTopics') : t('savedLibrary')}</h2>
        <span class="count" aria-live="polite">{props.data ? t('itemCount', props.data.items.length) : ''}</span>
        <span class="spacer" />
        <FaceToggle value={props.settings.listFace} onChange={props.onFace} />
      </div>
      <div class="m-toolbar">
        <SearchBox value={params.q} onInput={(q) => props.setParams({ ...params, q })} />
        <button
          class={`toggle${filtersOpen ? ' on' : ''}`}
          aria-expanded={filtersOpen}
          onClick={() => setFiltersOpen(!filtersOpen)}
        >
          <Icon name="filter" size={14} /> {t('filters')}
        </button>
        <SortSelect value={params.sort} onChange={(sort) => props.setParams({ ...params, sort })} />
        <button class="toggle view-options" aria-expanded={viewOpen} onClick={() => setViewOpen(!viewOpen)}>
          <Icon name="manager" size={14} /> {t('viewOptions')}
        </button>
      </div>
      {viewOpen && (
        <div class="view-controls">
          <button
            class="toggle bulk-btn"
            aria-pressed={props.settings.listSnapshots}
            title={t('showSnapshotsTitle')}
            onClick={() => props.onSnapshots(!props.settings.listSnapshots)}
          >
            <Icon name="image" size={14} /> {t('showSnapshots')}
          </button>
          {props.settings.listStyle !== 'compact' && (
            <label class="columns-sel">
              <span class="muted">{t('columnsLabel')}</span>
              <select
                aria-label={t('columnsLabel')}
                value={props.settings.cardColumns}
                onChange={(e) => props.onColumns(Number((e.target as HTMLSelectElement).value))}
              >
                <option value={0}>{t('columnsAuto')}</option>
                {[1, 2, 3, 4, 5, 6].map((n) => (
                  <option key={n} value={n}>{n}</option>
                ))}
              </select>
            </label>
          )}
          <div class="seg density" role="group" aria-label={t('densityLabel')}>
            {(['compact', 'card', 'large'] as const).map((d) => (
              <button key={d} aria-pressed={props.settings.listStyle === d} onClick={() => props.onDensity(d)}>
                {t(d === 'compact' ? 'densityCompact' : d === 'card' ? 'densityCard' : 'densityLarge')}
              </button>
            ))}
          </div>
        </div>
      )}
      {filtersOpen && (
        <div class="filter-pop">
          <FilterPanel
            params={params}
            onChange={props.setParams}
            domains={props.data?.domains ?? []}
            categories={props.categories}
            hide={['view', 'category', 'sort']}
          />
        </div>
      )}
      <div class="list-head">
        <ActiveFilters params={params} onChange={props.setParams} categories={props.categories} hide={['view']} />
        {/* 話題（カテゴリ）で絞っているとき: 表示中の資料からページを作る */}
        {params.category !== 'any' && params.category !== 'none' && props.data?.items.some(s=>!s.kind) && (
          <button
            class="link topic-note"
            onClick={() => {
              props.toBook((props.data?.items ?? []).filter(s=>!s.kind).map(s=>s.id));
            }}
          >
            {t('topicBook')}
          </button>
        )}
      </div>

      <BulkBar
        items={props.data?.items ?? []}
        pageIds={paged.items.map((s) => s.id)}
        selection={selection}
        categories={props.categories}
        view={params.view}
        activeId={props.activeId}
        onSelectPage={(checked) => props.selectPage(paged.items.map((s) => s.id), checked)}
        onClear={props.clearSelection}
        onActiveGone={() => props.setActiveId(null)}
        onOpen={(id) => props.setActiveId(id)}
        toBook={props.toBook}
      />
      <BatchStatus />

      <ScrapList
        onReset={props.setParams}
        data={props.data && { ...props.data, items: paged.items }}
        params={params}
        categories={props.categories}
        density={props.settings.listStyle}
        columns={props.settings.cardColumns}
        hideCount
        face={props.settings.listFace}
        activeId={props.activeId}
        selectable
        selection={selection}
        onToggleSelect={props.toggleSelect}
        showSnapshots={props.settings.listSnapshots}
        onOpen={(id) => props.setActiveId(id)}
      />
      <div class="list-foot">
        <Pager page={paged.page} pages={paged.pages} onPage={setPage} />
        <label class="page-size">
          {t('pageSizeLabel')}
          <input
            type="number"
            min={10}
            max={500}
            step={10}
            value={sizeText}
            onInput={(e) => setSizeText((e.target as HTMLInputElement).value)}
            onBlur={commitSize}
            onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
          />
          {t('pageSizeUnit')}
        </label>
      </div>
    </>
  );
}

function CategoryManager({ categories }: { categories: Category[] }) {
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const usage =
    useLive(async () => {
      const counts = new Map<string, number>();
      await db.scraps.each((s) => s.categoryIds.forEach((c) => counts.set(c, (counts.get(c) ?? 0) + 1)));
      return counts;
    }, []) ?? new Map<string, number>();

  return (
    <section>
      <h2>{t('navCategories')}</h2>
      <p class="help">{t('topicPrinciple')}</p>
      <h3>{t('categories')}</h3>
      <form
        class="inline-form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!name.trim()) return;
          await createCategory(name);
          setName('');
        }}
      >
        <input
          value={name}
          placeholder={t('categoryNamePlaceholder')}
          aria-label={t('newCategory')}
          onInput={(e) => setName((e.target as HTMLInputElement).value)}
        />
        <button type="submit" disabled={!name.trim()}>{t('addCategory')}</button>
      </form>

      {categories.length === 0 ? (
        <p class="empty">{t('noCategories')}</p>
      ) : (
        <table class="cat-table">
          <tbody>
            {categories.map((c, i) => (
              <tr key={c.id}>
                <td>
                  {editing?.id === c.id ? (
                    <form
                      class="inline-form"
                      onSubmit={async (e) => {
                        e.preventDefault();
                        await renameCategory(c.id, editing.name);
                        setEditing(null);
                      }}
                    >
                      <input
                        value={editing.name}
                        aria-label={t('renameCategory')}
                        onInput={(e) => setEditing({ id: c.id, name: (e.target as HTMLInputElement).value })}
                      />
                      <button type="submit">{t('save')}</button>
                      <button type="button" onClick={() => setEditing(null)}>{t('cancel')}</button>
                    </form>
                  ) : (
                    <>
                      <strong>{c.name}</strong>{' '}
                      <span class="muted">{t('categoryUsage', usage.get(c.id) ?? 0)}</span>
                      {c.ai && <span class="ai-made-note" title={t('categoryByAi')}>✦ AI</span>}
                    </>
                  )}
                </td>
                <td>
                  <div class="ops">
                    <button disabled={i === 0} onClick={() => moveCategory(c.id, -1)} aria-label={`${c.name}: ${t('moveUp')}`}>
                      ↑
                    </button>
                    <button
                      disabled={i === categories.length - 1}
                      onClick={() => moveCategory(c.id, 1)}
                      aria-label={`${c.name}: ${t('moveDown')}`}
                    >
                      ↓
                    </button>
                    <button onClick={() => setEditing({ id: c.id, name: c.name })}>{t('renameCategory')}</button>
                    {/* 統合: 似た話題を1つにまとめる（この行のカテゴリを選んだ先に付け替えて消す） */}
                    {categories.length > 1 && (
                      <select
                        class="merge-select"
                        aria-label={t('mergeCategory', c.name)}
                        value=""
                        onChange={async (e) => {
                          const el = e.target as HTMLSelectElement;
                          const into = categories.find((x) => x.id === el.value);
                          el.value = '';
                          if (into && window.confirm(t('confirmMergeCategory', c.name, into.name))) await mergeCategory(c.id, into.id);
                        }}
                      >
                        <option value="">{t('mergeInto')}</option>
                        {categories.filter((x) => x.id !== c.id).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                      </select>
                    )}
                    <button
                      class="danger"
                      onClick={async () => {
                        if (window.confirm(t('confirmDeleteCategory', c.name))) await deleteCategory(c.id);
                      }}
                    >
                      {t('deleteCategory')}
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <GenreManager />
    </section>
  );
}

/** AIが作った種類の一覧。名前を変える（ほかの種類と同じ名前にすれば統合）・外す */
function GenreManager() {
  const list = useLive(customGenres, []) ?? [];
  const lang = getLocale();
  const [editing, setEditing] = useState<{ from: string; to: string } | null>(null);
  if (list.length === 0) return null;
  return (
    <>
      <h3 class="genre-manage-head">{t('genreCustom')}</h3>
      <p class="help">{t('genreManageHelp', GENRES.map((g) => genreLabel(g, lang)).join(lang === 'ja' ? '、' : ', '))}</p>
      <table class="cat-table">
        <tbody>
          {list.map((g) => (
            <tr key={g.name}>
              <td>
                {editing?.from === g.name ? (
                  <form
                    class="inline-form"
                    onSubmit={async (e) => {
                      e.preventDefault();
                      await renameGenre(g.name, editing.to);
                      setEditing(null);
                    }}
                  >
                    <input value={editing.to} aria-label={t('renameCategory')} list="genre-names" onInput={(e) => setEditing({ ...editing, to: (e.target as HTMLInputElement).value })} />
                    <datalist id="genre-names">
                      {[...GENRES.map((x) => genreLabel(x, lang)), ...list.map((x) => x.name)].map((n) => <option key={n} value={n} />)}
                    </datalist>
                    <button type="submit">{t('save')}</button>
                    <button type="button" onClick={() => setEditing(null)}>{t('cancel')}</button>
                  </form>
                ) : (
                  <>
                    <strong>{g.name}</strong> <span class="muted">{t('categoryUsage', g.count)}</span>
                  </>
                )}
              </td>
              <td>
                <div class="ops">
                  <button onClick={() => setEditing({ from: g.name, to: g.name })}>{t('renameCategory')}</button>
                  <button
                    class="danger"
                    onClick={async () => {
                      if (window.confirm(t('confirmClearGenre', g.name))) await renameGenre(g.name, '');
                    }}
                  >
                    {t('genreClear')}
                  </button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

function SettingsPane({
  settings,
  onChange,
}: {
  settings: Settings;
  onChange: (patch: Partial<Settings>) => Promise<void>;
}) {
  const [maxChars, setMaxChars] = useState(settings.articleMaxChars == null ? '' : String(settings.articleMaxChars));
  const [usage, setUsage] = useState<string>('…');

  useEffect(() => {
    navigator.storage?.estimate?.().then((e) => setUsage(formatBytes(e.usage ?? 0)));
  }, []);

  async function commitMaxChars() {
    const trimmed = maxChars.trim();
    if (trimmed === '') return onChange({ articleMaxChars: null });
    const n = Math.floor(Number(trimmed));
    if (!Number.isFinite(n) || n < 100) return setMaxChars(String(settings.articleMaxChars ?? ''));
    await onChange({ articleMaxChars: n });
  }

  return (
    <section class="settings">
      <h2>{t('navSettings')}</h2>

      <div class="set-card">
        <h3>{t('setDisplay')}</h3>
        <label class="set-row">
          <span>{t('settingsLanguage')}</span>
          <select
            value={settings.locale}
            onChange={(e) => onChange({ locale: (e.target as HTMLSelectElement).value as Settings['locale'] })}
          >
            <option value="auto">{t('langAuto')}</option>
            <option value="ja">日本語</option>
            <option value="en">English</option>
          </select>
        </label>
        <label class="set-row">
          <span>{t('setTheme')}</span>
          <select value={settings.theme} onChange={(e) => onChange({ theme: (e.target as HTMLSelectElement).value as Settings['theme'] })}>
            <option value="light">{t('themeLight')}</option>
            <option value="dark">{t('themeDark')}</option>
            <option value="auto">{t('themeAuto')}</option>
          </select>
        </label>
        <label class="set-row check">
          <input
            type="checkbox"
            checked={settings.pinnedFirst}
            onChange={(e) => onChange({ pinnedFirst: (e.target as HTMLInputElement).checked })}
          />
          {t('settingsPinnedFirst')}
        </label>
        <label class="set-row check">
          <input
            type="checkbox"
            checked={settings.panelKeepOpen}
            onChange={(e) => onChange({ panelKeepOpen: (e.target as HTMLInputElement).checked })}
          />
          {t('setPanelKeepOpen')}
        </label>
        <p class="help">{t('panelKeepOpenHelp')}</p>
      </div>

      <div class="set-card">
        <h3>{t('setSaving')}</h3>
        <label class="set-row">
          <span>{t('settingsMaxChars')}</span>
          <input
            type="number"
            min={100}
            step={100}
            value={maxChars}
            placeholder="∞"
            onInput={(e) => setMaxChars((e.target as HTMLInputElement).value)}
            onBlur={commitMaxChars}
          />
        </label>
        <p class="help">{t('maxCharsHelp')}</p>
      </div>

      <div class="set-card shortcuts">
        <h3>{t('settingsShortcuts')}</h3>
        <label class="set-row check">
          <input
            type="checkbox"
            checked={settings.contextMenu}
            onChange={async (e) => {
              const box = e.target as HTMLInputElement;
              if (!box.checked) return onChange({ contextMenu: false });
              let granted = false;
              try {
                granted = await browser.permissions.request({ permissions: ['contextMenus'] });
              } catch {
                granted = false;
              }
              box.checked = granted;
              await onChange({ contextMenu: granted });
            }}
          />
          {t('settingsContextMenu')}
        </label>
        <p class="help">{t('settingsContextMenuHelp')}</p>
        <div class="set-row">
          <p class="help">{t('settingsShortcutsHelp')}</p>
          <button onClick={() => void browser.tabs.create({ url: 'chrome://extensions/shortcuts' })}>
            {t('settingsShortcutsOpen')}
          </button>
        </div>
      </div>

      <div class="set-card">
        <h3>{t('settingsData')}</h3>
        <p class="help">{t('localOnlyLong')}</p>
        <p class="usage">{t('storageUsage', usage)}</p>
        <DataSettings settings={settings} onApplySettings={onChange} />
      </div>
    </section>
  );
}

/**
 * サイドバーの1グループ（種類・カテゴリ）。見出しを押すと畳める（状態はこの端末に覚える）。
 * 件数の多い順に limit 件まで出し、残りは「ほか N件」で開く（選んでいるものは常に出す）
 */
function SideGroup(props: {
  id: string;
  title: string;
  limit: number;
  items: { key: string; label: string; count: number; current: boolean; keep?: boolean; onClick: () => void }[];
}) {
  const store = `scrapai.side.${props.id}`;
  const read = (k: string) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  };
  const [open, setOpen] = useState(read(store) !== 'closed');
  const [all, setAll] = useState(false);
  const toggle = () => {
    setOpen(!open);
    try {
      localStorage.setItem(store, open ? 'closed' : 'open');
    } catch {
      // 保存できなくても畳むことはできる
    }
  };
  const shown = all ? props.items : props.items.filter((x, i) => i < props.limit || x.current || x.keep);
  const rest = props.items.length - shown.length;
  return (
    <nav class="m-cats" aria-label={props.title}>
      <h2>
        <button class="side-head" aria-expanded={open} onClick={toggle}>
          <span class="side-caret" aria-hidden="true">{open ? '▾' : '▸'}</span>
          {props.title}
        </button>
      </h2>
      {open && (
        <>
          {shown.map((x) => (
            <button key={x.key} aria-current={x.current ? 'true' : undefined} onClick={x.onClick}>
              <span class="side-label">{x.label}</span>
              <span class="nav-count">{x.count}</span>
            </button>
          ))}
          {(rest > 0 || all) && props.items.length > props.limit && (
            <button class="side-more" onClick={() => setAll(!all)}>
              {all ? t('sideLess') : t('sideMore', rest)}
            </button>
          )}
        </>
      )}
    </nav>
  );
}
