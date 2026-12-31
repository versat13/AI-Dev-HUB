import { browser } from 'wxt/browser';
import { buildPrompt, getServices, promptLangs, resolveTemplates, type ResolvedTemplate } from './ai';
import { listCustomTemplates } from './ai-db';
import { listFragments, db } from './db';
import { isNote, noteSources } from './notes';
import { loadVocab } from './classify-db';
import { getLocale, resolveLocale, setLocale, t } from './i18n';
import type { AiServiceCfg, Settings } from './types';
import { fragLabel } from '../ui/format';

// 「AIボタン」の裏側: プロンプトを作り、Gemini API を呼ぶ／AIサービスのタブを裏で開く。
// Gemini API のキーは設定とは別の場所（この端末の storage.local）に置き、同期・書き出しには含めない。

export const GEMINI_KEY_STORAGE = 'geminiApiKey';
export const GEMINI_ORIGIN = 'https://generativelanguage.googleapis.com/*';
export const JOBS_KEY = 'aiJobs';

export type JobState = 'queued' | 'running' | 'done' | 'failed'; // queued: 一括AIの順番待ち
export interface Job {
  state: JobState;
  at: number;
  tabId?: number;
  reason?: string;
  long?: boolean; // 経過を知らせてこない処理（API）。表示上の「止まった」判定を長めにする
}
export type Jobs = Record<string, Job>;

export async function getGeminiKey(): Promise<string> {
  const r = await browser.storage.local.get(GEMINI_KEY_STORAGE);
  return typeof r[GEMINI_KEY_STORAGE] === 'string' ? (r[GEMINI_KEY_STORAGE] as string) : '';
}

export async function setGeminiKey(key: string): Promise<void> {
  if (key.trim()) await browser.storage.local.set({ [GEMINI_KEY_STORAGE]: key.trim() });
  else await browser.storage.local.remove(GEMINI_KEY_STORAGE);
}

// 同じキーを読み書きするため、背景処理での更新を順番に適用する。
let jobWrites = Promise.resolve();
function updateJobs(change: (jobs: Jobs) => void | false): Promise<void> {
  const write = jobWrites.then(async () => {
    const jobs = await getJobs();
    if (change(jobs) !== false) await browser.storage.session.set({ [JOBS_KEY]: jobs });
  });
  jobWrites = write.catch(() => undefined);
  return write;
}

export function setJob(scrapId: string, job: Omit<Job, 'at'>, mode?: 'heartbeat'): Promise<void> {
  return updateJobs((jobs) => {
    const prev = jobs[scrapId];
    if (mode === 'heartbeat') {
      if (prev?.state !== 'running' || (prev.tabId != null && prev.tabId !== job.tabId)) return false;
    }
    jobs[scrapId] = { ...job, at: Date.now() };
  });
}

/** 状態を消す（一括AIを止めたとき、順番待ちのままの項目など） */
export function clearJobs(scrapIds: string[], only?: JobState): Promise<void> {
  return updateJobs((jobs) => {
    for (const id of scrapIds) if (!only || jobs[id]?.state === only) delete jobs[id];
  });
}

export async function getJobs(): Promise<Jobs> {
  return ((await browser.storage.session.get(JOBS_KEY))[JOBS_KEY] as Jobs | undefined) ?? {};
}

/** 資料（保存した断片）からプロンプトを作る。画面と同じ言語の決め方 */
export async function promptFor(
  scrapId: string,
  settings: Pick<Settings, 'locale' | 'aiPromptLang'>,
  templateId: string,
  options: { reviewedPrompt?: string; includeMemo?: boolean; reviewMemo?: boolean } = {},
): Promise<{ prompt: string; tpl: ResolvedTemplate; withMemo?: string } | null> {
  const scrap = await db.scraps.get(scrapId);
  if (!scrap) return null;
  const uiCode = browser.i18n.getUILanguage();
  setLocale(resolveLocale(settings.locale, uiCode));
  const lang = getLocale();
  const langs = promptLangs(lang, settings.aiPromptLang, settings.locale === 'auto' ? uiCode : lang);
  const templates = resolveTemplates(await listCustomTemplates(), lang, langs.bodyLang);
  const tpl = templates.find((x) => x.id === templateId) ?? templates[0]!;
  // 詳細で確認した資料を再取得すると、除外した断片が戻ってしまう。
  const { reviewedPrompt, includeMemo = false, reviewMemo = false } = options;
  if (reviewedPrompt !== undefined) return { prompt: reviewedPrompt, tpl };
  const frags = await listFragments(scrapId);
  // ノートは元の項目たちを資料にする
  const sources = isNote(scrap) ? await noteSources(scrap) : undefined;
  const vocab = await loadVocab();
  const render = (include: boolean) => buildPrompt(tpl, scrap, frags, langs, l => fragLabel(l, langs.bodyLang), sources, vocab, include);
  const prompt = render(includeMemo);
  if (!reviewMemo || (!scrap.memo && !sources?.some(s => s.scrap.memo))) return { prompt, tpl };
  const withMemo = render(true);
  return { prompt, tpl, withMemo: withMemo !== prompt ? withMemo : undefined };
}

/** Gemini API のキーとして明らかにおかしい（途中に空白や改行がある・極端に短い）か。形式（AIza / AQ.）は決め打ちしない */
export function geminiKeyLooksWrong(key: string): boolean {
  const k = key.trim();
  return k !== '' && (/\s/.test(k) || k.length < 20);
}

// 認証情報をURLや例外に含めない。サーバー由来の任意のメッセージは保存しない。
async function geminiRequest(path: string, key: string, doFetch: typeof fetch, body?: string, model = '') {
  const signal = AbortSignal.timeout(body ? 90000 : 15000);
  let res: Response;
  try {
    const send = () => doFetch('https://generativelanguage.googleapis.com/v1beta/models' + path, {
      method: body ? 'POST' : 'GET', body, signal, redirect:'error',
      headers: { ...(body ? {'content-type':'application/json'} : {}), 'x-goog-api-key':key.trim() },
    });
    res = await send();
    // 明示的な503のみ1回。無応答・切断・利用枠・認証は再送しない。
    if (res.status === 503 && body) {
      const after = res.headers?.get('retry-after');
      const delay = after == null ? 5000 + Math.random()*3000
        : /^\d+$/.test(after) ? Number(after)*1000 : Date.parse(after)-Date.now();
      if (Number.isFinite(delay) && delay <= 10000) {
        await new Promise(resolve=>setTimeout(resolve,Math.max(1000,delay)));
        // 一覧取得には資料を含めない。取得不能なら元のモデルで一度だけ再試行。
        const ids = await listGeminiModels(key,doFetch).catch(()=>[]);
        model = fallbackModel(ids,model) ?? model;
        path = '/'+encodeURIComponent(model)+':generateContent';
        signal.throwIfAborted();
        res = await send();
      }
    }
  } catch {
    throw new Error(signal.aborted ? 'api-timeout' : 'api-network');
  }
  if (!res.ok) {
    const error = (await res.json().catch(()=>null))?.error;
    const reason = error?.details?.find?.((d:{reason?:string})=>d.reason)?.reason;
    const hint = ['API_KEY_INVALID','API_KEY_EXPIRED','ACCESS_TOKEN_TYPE_UNSUPPORTED','API_KEY_HTTP_REFERRER_BLOCKED','SERVICE_DISABLED','API_KEY_SERVICE_BLOCKED'].includes(reason) ? reason : '';
    throw new Error('HTTP '+res.status+(hint?' '+hint:''));
  }
  return {res,signal,model};
}

export function apiMessage(code: string): string {
  const status = code.match(/^HTTP (\d+)/)?.[1];
  const hints:Record<string,string> = {'400':'apiRequest','401':'apiAuth','402':'apiBilling','403':'apiAccess','404':'apiModel','429':'apiLimit',
    'api-network':'apiNetwork','api-timeout':'apiTimeout','api-partial':'apiPartial','api-blocked':'apiBlocked','empty':'apiEmpty','no-key':'geminiNoKey','permission':'apiPermission'};
  const hint = /API_KEY_INVALID|API_KEY_EXPIRED|ACCESS_TOKEN_TYPE_UNSUPPORTED/.test(code) ? 'apiAuth'
    : hints[status ?? code] ?? (status?.startsWith('5') ? 'apiServer' : '');
  return hint ? (status ? code+' · ' : '')+t(hint) : code;
}

export async function callGemini(prompt:string, model:string, key:string, doFetch:typeof fetch=fetch):Promise<string> {
  return (await generateGemini(prompt,model,key,doFetch)).text;
}

export async function generateGemini(prompt:string, model:string, key:string, doFetch:typeof fetch=fetch) {
  const id = model.trim().replace(/^models\//,'');
  const body = JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] });
  const {res,signal:resSignal,model:used} = await geminiRequest('/'+encodeURIComponent(id)+':generateContent',key,doFetch,body,id);
  const data = await res.json().catch(() => {
    throw new Error(resSignal?.aborted ? 'api-timeout' : 'api-network');
  });
  const candidate = data.candidates?.[0];
  if (data.promptFeedback?.blockReason || ['SAFETY','RECITATION','PROHIBITED_CONTENT'].includes(candidate?.finishReason)) throw new Error('api-blocked');
  if (candidate?.finishReason && candidate.finishReason !== 'STOP') throw new Error('api-partial');
  const parts:{text?:string;thought?:boolean}[] = candidate?.content?.parts ?? [];
  const text = parts.filter(p=>!p.thought).map(p=>p.text??'').join('').trim();
  if (!text) throw new Error('empty');
  return {text,model:used};
}

// FlashからProへの自動昇格や、用途の違うモデルへの再送を避ける。
export function fallbackModel(ids:string[], current:string) {
  const candidates=otherModels(ids,current).filter(id=>
    /^gemini-\d+(?:\.\d+)?-(?:flash(?:-lite)?|pro)(?:-\d{3})?$/.test(id) &&
    (!id.includes('-pro') || current.includes('-pro')));
  const rank=(id:string)=>id.includes('-pro')?2:id.includes('-lite')?1:0;
  return candidates.sort((a,b)=>rank(a)-rank(b)||b.localeCompare(a,'en',{numeric:true}))[0];
}

export async function listGeminiModels(key:string, doFetch:typeof fetch=fetch):Promise<string[]> {
  const {res,signal:resSignal} = await geminiRequest('?pageSize=1000',key,doFetch);
  const data = (await res.json().catch(()=>{throw new Error(resSignal.aborted?'api-timeout':'api-network');})) as { models?: { name?: string; supportedGenerationMethods?: string[] }[] };
  return (data.models ?? [])
    .filter((m) => m.name && m.supportedGenerationMethods?.includes('generateContent'))
    .map((m) => m.name!.replace(/^models\//, ''));
}

/** 一覧で確認できたテキスト生成用モデルのみ。自動で課金先やモデルを変更しない。 */
export function otherModels(ids:string[], current:string) {
  return [...new Set(ids)].filter(id=>id !== current.replace(/^models\//,'') &&
    /^gemini-[\w.-]+$/.test(id) && !/image|tts|audio|live|robotics|computer-use/i.test(id));
}

/** AIボタンの送り先のサービス（設定から。なければ先頭） */
export function pickService(settings: Pick<Settings, 'aiServices' | 'aiButtonService'>): AiServiceCfg | undefined {
  const list = getServices(settings.aiServices);
  return list.find((s) => s.id === settings.aiButtonService) ?? list[0];
}
