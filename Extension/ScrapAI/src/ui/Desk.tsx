import { useState } from 'preact/hooks';
import { answerMarkdown } from '@/lib/ai';
import { listAiAnswers } from '@/lib/ai-db';
import { newPage, withinPeriod } from '@/lib/book';
import { db } from '@/lib/db';
import { getLocale, t } from '@/lib/i18n';
import { normalizeSearch, searchTerms } from '@/lib/query';
import type { Category, Scrap, Settings } from '@/lib/types';
import { useLive } from './hooks';
import { BookEditor } from './BookEditor';
import './desk.css';

export type DeskMode = 'home'|'books'|'review';
type Props = {
  mode: DeskMode; id: string|null; incoming: string[];
  settings: Settings; categories: Category[];
  go: (mode: DeskMode, id?: string|null, ids?: string[]) => void;
  open: (id: string) => void;
};

export function Desk(p: Props) {
  const all = useLive(()=>db.scraps.orderBy('createdAt').reverse().toArray(),[]);
  const [period,setPeriod] = useState('week');
  const [from,setFrom] = useState('');
  const [to,setTo] = useState('');
  const [topic,setTopic] = useState('');
  const [unused,setUnused] = useState(true);
  const [selected,setSelected] = useState<string[]>([]);
  const [q,setQ] = useState('');
  const [draft,setDraft] = useState(false);
  const [busy,setBusy] = useState(false);
  const [err,setErr] = useState('');
  if (!all) return null;
  const books = all.filter(s=>s.book && !s.archivedAt).sort((a,b)=>Number(b.pinned)-Number(a.pinned)||b.updatedAt-a.updatedAt);
  const pages = all.filter(s=>s.book);
  const used = new Set(pages.flatMap(s=>s.sourceIds??[]));
  const last = pages.reduce((n,s)=>Math.max(n,s.book?.finished??0),0);
  const articles = all.filter(s=>!s.kind && !s.archivedAt);
  const fresh = articles.filter(s=>withinPeriod(s,period,from,to,last) && (!unused || !used.has(s.id)));
  const visible = fresh.filter(s=>!topic || s.categoryIds.includes(topic));
  const checked = visible.filter(s=>selected.includes(s.id)).map(s=>s.id);
  const label = t('bNewTitle',new Date().toLocaleDateString(getLocale()));
  async function create(old?:Scrap) {
    setBusy(true);
    try {
      const answer = old && (await listAiAnswers(old.id))[0];
      const id = await newPage(old?.title || label, old?.sourceIds ?? p.incoming, answer ? answerMarkdown(answer,getLocale()) : '');
      p.go('books',id);
    } catch { setErr(t('bSaveError')); }
    finally { setBusy(false); }
  }
  const current = p.mode==='books' && p.id ? all.find(s=>s.id===p.id) : undefined;
  if (current?.book) return <BookEditor key={current.id} row={current} settings={p.settings} articles={articles}
    incoming={p.incoming} back={()=>p.go('books')} />;
  const isReview = p.mode==='review';
  const home = p.mode==='home';
  const terms=home ? [] : searchTerms(q);
  const list = books.filter(s=>(home ? !s.book?.finished : !draft || !s.book?.finished)
    && terms.every(w=>normalizeSearch(s.title+' '+s.book?.body).includes(w) ||
      s.book?.refs.some(r=>normalizeSearch(r.title+' '+r.url+' '+r.text).includes(w))));
  const row = (s:Scrap) => <button key={s.id} class="folio" onClick={()=>p.go('books',s.id,p.incoming)}>
    <span>{s.pinned?'★ ':''}{t(s.book?.finished?'bComplete':'bDraft')} · {new Date(s.updatedAt).toLocaleDateString(getLocale())}</span>
    <strong>{s.title}</strong><small>{s.excerpt.replace(/^(?:#+|>|-) +/gm,'') || s.book?.refs[0]?.title || t('bBlank')}</small>
    <span>{t('bSources',s.sourceIds?.length??0)} {p.incoming.length ? t('bAppend') : '↗'}</span>
  </button>;
  return <div class="desk">
    <header class="desk-head"><h1>{t(home?'bookHome':isReview?'review':'books')}</h1>
      {!isReview && !current && <button class="primary new-page" disabled={busy} onClick={()=>create()}>＋ {t('bNew')}</button>}
    </header>
    {err && <p role="alert">{err}</p>}
    {current ? <section><h2>{current.title}</h2><button disabled={busy} onClick={()=>create(current)}>{t('convertBook')}</button></section>
      : home ? <>
        <section class="week"><div><h2>{t('bWeekCount',articles.filter(s=>withinPeriod(s,'week','','',0)&&!used.has(s.id)).length)}</h2>
          <p>{t('bWeekHelp')}</p></div><button onClick={()=>p.go('review')}>{t('review')} →</button></section>
        <h2>{t('bResume')}</h2><div class="folios">{list.slice(0,3).map(row)}</div>
        {!list.length && <p>{t('bNoDraft')}</p>}
        <h2>{t('bRecent')}</h2>{articles.slice(0,8).map(s=><button class="desk-row" key={s.id} onClick={()=>p.open(s.id)}>{s.title} <small>{s.domain}</small></button>)}
      </> : isReview ? <>
        <div class="desk-tools">
          <select aria-label={t('bPeriod')} value={period} onChange={e=>setPeriod(e.currentTarget.value)}>
            {['week','previous','month','last','all','custom'].map(k=><option value={k}>{t('period_'+k)}</option>)}
          </select>
          {period==='custom' && <><input type="date" aria-label={t('bStart')} value={from} onInput={e=>setFrom(e.currentTarget.value)}/> — <input type="date" aria-label={t('bEnd')} value={to} onInput={e=>setTo(e.currentTarget.value)}/></>}
          <select aria-label={t('bTopics')} value={topic} onChange={e=>setTopic(e.currentTarget.value)}>
            <option value="">{t('bTopics')}</option>
            {p.categories.map(c=><option value={c.id}>{c.name} ({fresh.filter(s=>s.categoryIds.includes(c.id)).length})</option>)}
          </select>
          <label><input type="checkbox" checked={unused} onChange={()=>setUnused(!unused)}/> {t('bUnused')}</label>
        </div>
        <div class="desk-tools review-bar">
          <label><input type="checkbox" disabled={!visible.length} checked={!!visible.length && checked.length===visible.length}
            onChange={e=>setSelected(e.currentTarget.checked?visible.map(s=>s.id):[])}/> {t('bSelect',visible.length)}</label>
          <button class="primary" disabled={!checked.length} onClick={()=>p.go('books',null,checked)}>{t('toBook')} ({checked.length})</button>
        </div>
        {!visible.length && <p>{t('bNoMatch')}</p>}
        {visible.map(s=><label key={s.id} class="desk-row">
          <input type="checkbox" checked={checked.includes(s.id)} onChange={e=>setSelected(e.currentTarget.checked?[...selected,s.id]:selected.filter(id=>id!==s.id))}/>
          <span><strong>{s.title}</strong><small>{s.domain} · {new Date(s.createdAt).toLocaleDateString(getLocale())}　{s.excerpt}</small></span>
        </label>)}
      </> : <>
        {p.incoming.length>0 && <p class="week">{t('bDest',p.incoming.length)}</p>}
        <div class="desk-tools"><input type="search" placeholder={getLocale()==='ja'?'ページ・出典本文・URLを検索':'Search pages, sources and URLs'} value={q} onInput={e=>setQ(e.currentTarget.value)}/>
          <label><input type="checkbox" checked={draft} onChange={()=>setDraft(!draft)}/> {t('bDraftOnly')}</label>
          <span role="status">{list.length} / {books.length}</span>
          {(q||draft) && <button onClick={()=>{setQ('');setDraft(false);}}>{getLocale()==='ja'?'絞り込み解除':'Clear filters'}</button>}</div>
        <div class="folios">{list.map(row)}</div>
        {!list.length && <p>{t(books.length?'bNoMatch':'bStartHelp')}</p>}
        {!p.incoming.length && all.some(s=>s.kind && !s.book && !s.archivedAt) && <details><summary>{t('bOld')}</summary>
          {all.filter(s=>s.kind && !s.book && !s.archivedAt).map(s=><button class="desk-row" disabled={busy} onClick={()=>create(s)}>{s.title} · {t('convertBook')}</button>)}</details>}
      </>}
  </div>;
}
