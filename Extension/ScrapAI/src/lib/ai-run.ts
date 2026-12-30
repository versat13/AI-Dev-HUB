import { browser } from 'wxt/browser';
import { buildPrompt, getServices, promptLangs, resolveTemplates, type ResolvedTemplate } from './ai';
import { listCustomTemplates } from './ai-db';
import { listFragments, db } from './db';
import { isNote, noteSources } from './notes';
import { loadVocab } from './classify-db';
import { getLocale, resolveLocale, setLocale } from './i18n';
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

/** Gemini API にプロンプトを送り、回答の文章を返す。失敗は Error（メッセージにキーは含めない） */
export async function callGemini(
  prompt: string,
  model: string,
  key: string,
  doFetch: typeof fetch = fetch,
): Promise<string> {
  const base = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const body = JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] });
  const k = key.trim();
  let res = await doFetch(base, { method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': k }, body });
  // 新しい形式のキー（AQ.…）はヘッダーで通らないことがあると報告されているため、拒否されたらURLのキー指定で1回だけやり直す
  if (!res.ok && (res.status === 400 || res.status === 401 || res.status === 403)) {
    const retry = await doFetch(`${base}?key=${encodeURIComponent(k)}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
    if (retry.ok) res = retry;
  }
  if (!res.ok) {
    // 原因が分かるよう、APIが返した説明文を添える（キーはAPIの応答に含まれない）
    const detail = ((await res.json().catch(() => null)) as { error?: { message?: string } } | null)?.error?.message;
    throw new Error(`HTTP ${res.status}${detail ? `: ${detail.slice(0, 120)}` : ''}`);
  }
  const data = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
  const text = (data.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('').trim();
  if (!text) throw new Error('empty');
  return text;
}

/** 使えるモデル名の一覧（generateContent に対応したもの）。失敗は Error（HTTP <状態>） */
export async function listGeminiModels(key: string, doFetch: typeof fetch = fetch): Promise<string[]> {
  const base = 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=200';
  const k = key.trim();
  let res = await doFetch(base, { headers: { 'x-goog-api-key': k } });
  if (!res.ok && (res.status === 400 || res.status === 401 || res.status === 403)) {
    const retry = await doFetch(`${base}&key=${encodeURIComponent(k)}`);
    if (retry.ok) res = retry;
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = (await res.json()) as { models?: { name?: string; supportedGenerationMethods?: string[] }[] };
  return (data.models ?? [])
    .filter((m) => m.name && m.supportedGenerationMethods?.includes('generateContent'))
    .map((m) => m.name!.replace(/^models\//, ''));
}

/** AIボタンの送り先のサービス（設定から。なければ先頭） */
export function pickService(settings: Pick<Settings, 'aiServices' | 'aiButtonService'>): AiServiceCfg | undefined {
  const list = getServices(settings.aiServices);
  return list.find((s) => s.id === settings.aiButtonService) ?? list[0];
}
