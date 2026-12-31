import { useEffect, useRef, useState } from 'preact/hooks';
import { addRefs, savePage, type Book, type Reference } from '@/lib/book';
import { t } from '@/lib/i18n';
import { normalizeSearch } from '@/lib/query';
import type { Scrap, Settings } from '@/lib/types';
import { BookAi } from './BookAi';
import { copyMarkdown } from './md-export';

type Props = { row: Scrap; incoming:string[]; settings:Settings; articles:Scrap[]; back:()=>void };

function Reading({body,refs}:{body:string;refs:Reference[]}) {
  const inline=(text:string)=>text.split(/(\[\d+\]|\*\*[^*]+\*\*)/g).map(x=>{
    if (x.startsWith('**') && x.endsWith('**')) return <strong>{x.slice(2,-2)}</strong>;
    const source=refs.find(r=>x==='['+r.num+']');
    if (!source) return x;
    return <a class="citation" title={source.title} href={'#source-'+source.num} onClick={e=>{
      e.preventDefault();
      const target=document.getElementById('source-'+source.num) as HTMLDetailsElement;
      target.open=true;
      target.querySelector('summary')?.focus();
      target.scrollIntoView({block:'center'});
    }}>{x}</a>;
  });
  return <article class="reading">{body.split('\n').map(line=>{
    if (/^#{1,4} /.test(line)) return <h2>{inline(line.replace(/^#+ /,''))}</h2>;
    if (/^>/.test(line)) return <blockquote>{inline(line.slice(1))}</blockquote>;
    if (/^- \[[ xX]\] /.test(line)) return <div>{line[3]===' '?'☐':'☑'} {inline(line.slice(6))}</div>;
    if (/^[-*] /.test(line)) return <div>• {inline(line.slice(2))}</div>;
    return line ? <div>{inline(line)}</div> : <br/>;
  })}</article>;
}

export function BookEditor({row,incoming,settings,articles,back}:Props) {
  const [book,setBook] = useState(row.book!);
  const [title,setTitle] = useState(row.title);
  const [edit,setEdit] = useState(!book.finished || !!incoming.length);
  const [tool,setTool] = useState<'ai'|'refs'>('refs');
  const [search,setSearch] = useState('');
  const [notice,setNotice] = useState('');
  const [pending,setPending] = useState(false);
  const [error,setError] = useState('');
  const [adding,setAdding] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const state = useRef({book,title,revision:book.revision,queue:Promise.resolve(),seq:0,blocked:false});
  // 保存は直列に行い、別ウィンドウで変更された版を上書きしない。
  function update(patch:Partial<Book>, name=state.current.title) {
    const s=state.current;
    const next={...s.book, ...patch};
    s.book=next;
    s.title=name;
    setBook(next);
    setTitle(name);
    setPending(true);
    setNotice('');
    const seq=++s.seq;
    s.queue=s.queue.then(async()=>{
      if (seq!==s.seq || s.blocked) return;
      try {
        s.revision=await savePage(row.id,name.trim()||row.title,{...next,revision:s.revision});
        if (seq===s.seq) {setPending(false);setError('');}
      } catch(e) {
        s.blocked=true;
        setError(t(e instanceof Error && e.message==='conflict'?'bConflict':'bSaveError'));
      }
    });
  }
  async function add(ids:string[]) {
    setAdding(true);
    const initial=state.current.book;
    try {
      const result=await addRefs(initial,ids);
      update({refs:result.refs,next:result.next});
      setNotice(t('bAdded',result.refs.length-initial.refs.length));
      setSearch('');
    } catch {setNotice(t('bSaveError'));}
    finally {setAdding(false);}
  }
  useEffect(()=>{ if (incoming.length) void add(incoming); },[]);
  useEffect(()=>{
    if (!pending && !adding) return;
    const prevent=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=true;};
    window.addEventListener('beforeunload',prevent);
    return ()=>window.removeEventListener('beforeunload',prevent);
  },[pending,adding]);

  function format(prefix:string) {
    const el=input.current!;
    const start=book.body.lastIndexOf('\n',el.selectionStart-1)+1;
    const end=el.selectionEnd;
    const block=book.body.slice(start,end).split('\n').map(line=>prefix+line).join('\n');
    update({body:book.body.slice(0,start)+block+book.body.slice(end)});
    requestAnimationFrame(()=>{el.focus();el.setSelectionRange(start+block.length,start+block.length);});
  }
  // 描画済みの本文と出典だけを書き出す。資料全文と未採用案は含めない。
  function exportHtml() {
    const content=document.querySelector('.bound .sheet')!.cloneNode(true) as HTMLElement;
    content.querySelectorAll('pre').forEach(el=>el.remove());
    content.querySelectorAll('details').forEach(el=>el.open=true);
    const doc=document.implementation.createHTMLDocument(title);
    const style=doc.createElement('style');
    style.textContent='body{max-width:42em;margin:4em auto;padding:0 5%;font:17px/1.9 system-ui;color:#1f2a44;overflow-wrap:anywhere}h1,h2{font-family:serif}.reading{white-space:pre-wrap}blockquote{margin:0;border-left:3px solid #2e4bd8;padding:0 1em;background:#ebeffd}details{padding:.6em 0;border-top:1px solid #ddd}a{color:#2e4bd8}';
    doc.head.append(style);
    doc.body.append(content);
    const html='<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">'+doc.head.innerHTML+doc.body.innerHTML;
    const link=document.createElement('a');
    link.href=URL.createObjectURL(new Blob([html],{type:'text/html;charset=utf-8'}));
    link.download=title.replace(/[\\/:*?"<>|]/g,' ').slice(0,80)+'.html';
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),5000);
  }
  function finishProposal(body:string) {
    if (state.current.book.body.trim() || !state.current.title.trim() || pending || adding) return;
    update({body,finished:Date.now()});
    const s=state.current, seq=s.seq;
    void s.queue.then(()=>{if(!s.blocked && seq===s.seq)setEdit(false);});
  }
  function append(text:string) {
    const old=state.current.book.body.trimEnd();
    update({body:(old?old+'\n\n':'')+text});
    requestAnimationFrame(()=>{const el=input.current;if(el){el.focus();el.setSelectionRange(el.value.length,el.value.length);el.scrollTop=el.scrollHeight;}});
  }
  function shift(i:number,d:number) {
    const refs=[...book.refs];
    refs.splice(i+d,0,...refs.splice(i,1));
    update({refs});
  }
  function quote(r:Reference,el:HTMLElement) {
    const sel=window.getSelection();
    const chosen=sel && el.contains(sel.anchorNode) && el.contains(sel.focusNode) ? sel.toString() : '';
    append((chosen || r.text.slice(0,220)).split('\n').map(l=>'> '+l).join('\n')+' ['+r.num+']');
  }
  const keywords=normalizeSearch(search).split(/\s+/).filter(Boolean);
  const candidates=articles.filter(s=>!book.refs.some(r=>r.id===s.id) && keywords.every(k=>normalizeSearch([s.title,s.domain,s.excerpt,s.memo,s.url].join(' ')).includes(k)));
  const missing=[...new Set([...book.body.matchAll(/\[(\d+)\]/g)].map(m=>Number(m[1])).filter(n=>!book.refs.some(r=>r.num===n)))];
  return <div class="desk editor">
    <header class="desk-tools">
      <button disabled={pending || adding} onClick={back}>← {t('books')}</button>
      <span role="status">{error || (pending ? t('bSaving') : notice || t('bSaved'))}</span>
      <button disabled={pending} onClick={async()=>setNotice(await copyMarkdown([row.id],settings.mdExport))}>{t('mdCopy')}</button>
      {!edit && <button disabled={pending} onClick={exportHtml}>{t('bExport')}</button>}
      <button onClick={()=>setEdit(!edit)}>{t(edit?'bPreview':'bEdit')}</button>
      {edit && <button class="primary finish" disabled={pending || adding || !title.trim() || !book.body.trim()}
        onClick={()=>{update({finished:Date.now()});setEdit(false);}}>{t('bFinish')}</button>}
    </header>
    {error && <p role="alert">{error}</p>}
    {missing.length>0 && <p class="warn">{t('bMissing',missing.join(', '))}</p>}
    <div class={edit?'spread':'bound'}>
      <section class="sheet">
        <small>{t(book.finished?'bComplete':'bDraft')}　/　{t('bSources',book.refs.length)}</small>
        {edit ? <>
          <input class="page-title" aria-label={t('bTitle')} value={title} onInput={e=>update({},e.currentTarget.value)} onBlur={()=>{if(!title.trim())update({},row.title);}}/>
          <div class="desk-tools formats">{['## ','- ','- [ ] ','> '].map((prefix,i)=>
            <button onClick={()=>format(prefix)}>{t(['bHeading','bList','bTask','bQuote'][i]!)}</button>)}</div>
          <textarea ref={input} class="page-body" value={book.body} placeholder={t('bWrite')} aria-label={t('bBody')} onInput={e=>update({body:e.currentTarget.value})}/>
          {book.finished && <button class="link" onClick={()=>update({finished:undefined})}>{t('bToDraft')}</button>}
        </> : <><h1>{title}</h1><Reading body={book.body} refs={book.refs}/>
          <h3>{t('bReferences')}</h3>
          {book.refs.map(r=><details class="ref" id={"source-"+r.num} key={r.id}><summary>[{r.num}] {r.title}</summary>
            <pre>{r.text}</pre>{/^https?:\/\//i.test(r.url) && <a href={r.url} target="_blank" rel="noreferrer">{r.url} ↗</a>}</details>)}
        </>}
      </section>
      <aside hidden={!edit} class="workbench">
        <div class="desk-tools">
          <button aria-pressed={tool==='refs'} onClick={()=>setTool('refs')}>{t('bSources',book.refs.length)}</button>
          <button aria-pressed={tool==='ai'} onClick={()=>setTool('ai')}>✦ {t('bAI')}{row.aiAnswerCount>0 && ' ('+row.aiAnswerCount+')'}</button>
        </div>
        <div hidden={tool!=='refs'}>
          <details open={!book.refs.length} class="picker"><summary>＋ {t('bAdd')}</summary>
            <input type="search" value={search} placeholder={t('bFind')} onInput={e=>setSearch(e.currentTarget.value)}/>
            {candidates.slice(0,12).map(s=><button disabled={adding} key={s.id} class="desk-row" onClick={()=>add([s.id])}>＋ {s.title}</button>)}
            {!candidates.length && <p>{t('bNoMatch')}</p>}
          </details>
          {book.refs.length>0 && <p class="help">{t('bSnapshot')}</p>}
          {book.refs.map((r,i)=><section key={r.id} class="ref">
            <details><summary>[{r.num}] {r.title}</summary>
              <pre>{r.text}</pre>
              <button disabled={!r.text} onMouseDown={e=>e.preventDefault()} onClick={e=>quote(r,e.currentTarget.parentElement!.querySelector('pre')!)}>{t('bExcerpt')}</button>
            </details>
            <div class="desk-tools"><button disabled={adding||!i} aria-label={t('bUp')} onClick={()=>shift(i,-1)}>↑</button>
              <button disabled={adding||i===book.refs.length-1} aria-label={t('bDown')} onClick={()=>shift(i,1)}>↓</button>
              <button class="link" disabled={adding} onClick={()=>{if(confirm(t('bRemoveAsk')))update({refs:book.refs.filter(x=>x.id!==r.id)});}}>{t('bRemove')}</button>
            </div></section>)}
        </div>
        <div hidden={tool!=='ai'}><BookAi id={row.id} refs={book.refs} settings={settings} append={append} finish={!book.body.trim() && title.trim() ? finishProposal : undefined} locked={pending || adding}/></div>
      </aside>
    </div>
  </div>;
}
