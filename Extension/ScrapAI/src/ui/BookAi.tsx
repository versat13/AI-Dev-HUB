import { useEffect, useState } from 'preact/hooks';
import { answerBodyMarkdown, getServices } from '@/lib/ai';
import { listAiAnswers } from '@/lib/ai-db';
import { auditCitations, bookPrompt, type Reference } from '@/lib/book';
import { getLocale, t } from '@/lib/i18n';
import { GEMINI_API, type Settings } from '@/lib/types';
import { apiMessage, getGeminiKey, listGeminiModels, otherModels } from '@/lib/ai-run';
import { runAi, ensureAiAccess } from './ai-run-ui';
import { copyText } from './clipboard';
import { useAiJobs, useLive } from './hooks';

const goals = ['bDigest','bOutline','bCompare','bCommon','bTimeline','bDisagree','bAction','bExtend'];
export function BookAi({id,refs,settings,append,finish,locked}:{
  id:string;refs:Reference[];settings:Settings;append:(s:string)=>void;finish?:(s:string)=>void;locked:boolean;
}) {
  const [service,setService] = useState(settings.aiButtonService);
  const ja=getLocale()==='ja';
  const [compact,setCompact]=useState(false);
  const [model,setModel]=useState('');
  const [models,setModels]=useState<string[]>([]);
  const [loading,setLoading]=useState(false);
  const [excluded,setExcluded] = useState<number[]>([]);
  const [goal,setGoal] = useState(goals[0]!);
  const [review,setReview] = useState(false);
  const [busy,setBusy] = useState(false);
  const [notice,setNotice] = useState('');
  const [part,setPart] = useState(false);
  const [manual,setManual] = useState('');
  const [chosen,setChosen] = useState('');
  const answers = useLive(()=>listAiAnswers(id),[id]) ?? [];
  const [dismissed,setDismissed]=useState<number>();
  const job = useAiJobs()[id];
  useEffect(()=>{
    if (review) document.querySelector('.send-book')?.scrollIntoView({block:'nearest'});
  },[review]);
  const [,tick] = useState(0);
  useEffect(()=>{
    if (job?.state!=='running') return;
    const h=setInterval(()=>tick(n=>n+1),2000);
    return ()=>clearInterval(h);
  },[job?.state]);
  const expired=job?.state==='running' && Date.now()-job.at>(job.long?120000:35000);
  const running=job?.state==='running' && !expired;
  const failed=expired || job?.state==='failed';
  const activeModel=model || settings.geminiModel;
  const services=[...getServices(settings.aiServices),{id:GEMINI_API,name:'Gemini API · '+activeModel}];
  const destination=services.find(s=>s.id===service);
  const selected=refs.filter(r=>r.text.trim() && !excluded.includes(r.num));
  const {prompt,partial,limit}=bookPrompt(selected,t(goal),ja,compact);
  useEffect(()=>setReview(false),[refs.map(r=>r.num).join(',')]);
  const answer=answers.find(a=>a.id===chosen)??answers[0];
  useEffect(()=>setPart(false),[answer?.id]);
  const text=answer && (answerBodyMarkdown(answer,getLocale()) || answer.raw);
  const present=refs.map(r=>r.num);
  const audit=auditCitations(text??'',answer?.sourceNumbers??present,present);
  useEffect(()=>{
    if (job?.state==='done' && answers.length && !chosen)
      document.querySelector('.book-ai .proposal')?.scrollIntoView({block:'nearest'});
  },[job?.at,answers[0]?.id]);
  useEffect(()=>{
    if (failed && !busy) document.querySelector('.book-ai .recovery')?.scrollIntoView({block:'nearest'});
  },[failed,busy]);
  function reviewWith(next:string, override='') {
    setService(next);setModel(override);setDismissed(job?.at);setNotice('');
    setReview(true);
    requestAnimationFrame(()=>document.querySelector('.send-book')?.scrollIntoView({block:'nearest'}));
  }
  async function alternatives() {
    setLoading(true);setNotice('');
    try {
      if (await ensureAiAccess(settings,GEMINI_API)!=='ok') throw new Error('permission');
      const key=await getGeminiKey();
      if (!key) throw new Error('no-key');
      const ids=otherModels(await listGeminiModels(key),activeModel);
      setModels(ids);
      if(!ids.length) setNotice(ja?'別の生成モデルが見つかりません。':'No other generation models found.');
    } catch(e) { setNotice(apiMessage(e instanceof Error?e.message:'api-network')); }
    finally { setLoading(false); }
  }
  async function send() {
    if (busy || running || !destination || locked || !selected.length) return;
    setBusy(true);setNotice('');setChosen('');setPart(false);
    try {
      await runAi(settings,id,{serviceId:service,sourceLimit:limit,modelOverride:service===GEMINI_API?activeModel:undefined,templateId:'builtin-digest',reviewedPrompt:prompt,sourceNumbers:selected.map(r=>r.num)});
      setReview(false);
    } catch {setNotice(t('bConnection'));}
    finally {setBusy(false);}
  }
  return <section class="book-ai">
    <p>{t('bPrivacy')}</p>
    <fieldset disabled={busy || running}>
      {refs.map(r=><label key={r.id}><input type="checkbox" disabled={!r.text.trim()} checked={selected.includes(r)}
        onChange={e=>{setReview(false);setExcluded(e.currentTarget.checked?excluded.filter(n=>n!==r.num):[...excluded,r.num]);}}/>
        [{r.num}] {r.title} {!r.text.trim() && t('noBody')}</label>)}
      {!selected.length && <p class="warn">{t('bNeed')}</p>}
      <select aria-label={t('bGoal')} value={goal} onChange={e=>{setGoal(e.currentTarget.value);setReview(false);}}>
        {goals.map(g=><option value={g}>{t(g)}</option>)}
      </select>
      <select aria-label={t('bService')} value={service} onChange={e=>{setDismissed(job?.at);setService(e.currentTarget.value);setModel('');setNotice('');setReview(false);}}>
        {!destination && <option value={service}>{t('bService')}</option>}
        {services.map(s=><option value={s.id}>{s.name}</option>)}
      </select>
      {service===GEMINI_API && <p class="help">{t('apiRetry503')}</p>}
      <label><input type="checkbox" checked={compact} onChange={()=>{setCompact(!compact);setReview(false);}}/>
        {ja?'節約モード（各資料の冒頭から合計最大6,000字）':'Short excerpts (up to 6,000 characters total)'}</label>
      <small>{ja?'送信文全体 ':'Request '}{prompt.length.toLocaleString()}{ja?'字':' characters'}</small>
      {partial>0 && <p class="warn">{t('bPartial',partial)}</p>}
      <button disabled={!selected.length} onClick={()=>setReview(!review)}>{t('bReview',selected.length)}</button>
      {review && !!selected.length && <div class="book-review">
        <pre>{prompt}</pre>
        <button onClick={async()=>setNotice(t(await copyText(prompt)?'copied':'copyFailed'))}>{t('bCopy')}</button>
        <button class="primary send-book" disabled={!destination || locked} onClick={send}>{t('bSend',destination?.name??'')}</button>
      </div>}
    </fieldset>
    <div role="status">
      {(busy||running) && <p>{t(running && (job?.tabId!=null || job?.long)?'bWaiting':'bPreparing')}</p>}
      {failed && job?.at!==dismissed && <p class="warn">{job?.reason && /^(HTTP |api-|no-key|permission|empty)/.test(job.reason) ? apiMessage(job.reason) : t('bConnection')+' '+t('bRetry')}</p>}
      {failed && !busy && service===GEMINI_API && job?.at!==dismissed && <div class="recovery">
        <strong>{ja?'資料を変えずに送信先を選び直す':'Review with another destination'}</strong>
        <p>{ja?'選ぶと確認画面が開きます。設定の既定値は変わりません。':'Review before sending. Defaults are unchanged.'}</p>
        {services.filter(s=>['chatgpt','gemini'].includes(s.id)).map(s=>
          <button onClick={()=>reviewWith(s.id)}>{s.name} Web →</button>)}
        <button disabled={loading} onClick={alternatives}>{loading?'…':ja?'別のAPIモデルを探す':'Find other API models'}</button>
        {models.filter(m=>m!==activeModel).map(m=><button onClick={()=>reviewWith(GEMINI_API,m)}>{m} →</button>)}
      </div>}
      {notice}
    </div>
    <details class="manual"><summary>{t('bManual')}</summary>
      <textarea placeholder={t('bPaste')} value={manual} onInput={e=>setManual(e.currentTarget.value)}/>
      <button disabled={!manual.trim()} onClick={()=>{append(manual.trim());setManual('');}}>{t('bUse')}</button>
    </details>
    {answer && text && <section class="proposal">
      <h3>{t('bProposal')}</h3>
      <small>{ja?'引用された資料 ':'Cited sources '}{audit.cited.length-audit.unsupported.length} / {(answer.sourceNumbers??present).length}</small>
      <select value={answer.id} onChange={e=>{setChosen(e.currentTarget.value);setPart(false);}} aria-label={t('bProposal')}>
        {answers.map((a,i)=><option value={a.id}>{i===0?t('bLatest'):''} {new Date(a.createdAt).toLocaleString()} · {a.geminiModel??a.service}</option>)}
      </select>
      {audit.unsupported.length>0 && <p class="warn">{t('apiInvalidRef',audit.unsupported.join(', '))}</p>}
      {(!audit.cited.length || audit.uncited>0) && <p class="warn">{t('apiNoRef',audit.uncited)}</p>}
      {audit.cited.length>0 && <details><summary>{t('apiCheckRef')}</summary>
        {refs.filter(r=>audit.cited.includes(r.num)).map(r=><details class="ref" key={r.num}>
          <summary>[{r.num}] {r.title}</summary><pre>{answer.sourceNumbers?r.text.slice(0,answer.sourceLimit??Math.floor(16000/answer.sourceNumbers.length)):r.text}</pre>
        </details>)}
      </details>}
      <textarea key={answer.id} readOnly value={text} onSelect={e=>setPart(e.currentTarget.selectionStart!==e.currentTarget.selectionEnd)} aria-label={t('bProposal')}/>
      <button class="primary" onMouseDown={e=>e.preventDefault()} onClick={e=>{
        const area=e.currentTarget.parentElement!.querySelector('textarea')!;
        const excerpt=area.value.slice(area.selectionStart,area.selectionEnd)||text;
        if(auditCitations(excerpt,answer.sourceNumbers??present,present).unsupported.length && !confirm(t('apiRefConfirm'))) return;
        append(excerpt);
        setPart(false);
        setNotice(t('bAppended'));
      }}>{t(part?'bSelection':'bUse')}</button>
      {finish && !part && !audit.unsupported.length && audit.cited.length>0 && !audit.uncited &&
        <button disabled={locked || busy || running} onClick={()=>finish(text)}>
          {ja?'この案でページを完成':'Finish page with this draft'}
        </button>}
      <p class="help">{t('bPart')}</p>
    </section>}
  </section>;
}
