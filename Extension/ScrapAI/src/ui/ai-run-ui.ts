import { useEffect, useRef } from 'preact/hooks';
import { browser } from 'wxt/browser';
import { getServices } from '@/lib/ai';
import { GEMINI_ORIGIN, getGeminiKey, setJob } from '@/lib/ai-run';
import { getSettings } from '@/lib/settings';
import { GEMINI_API, type Settings } from '@/lib/types';

/**
 * AIを動かす（AIボタン・詳細画面の「Gemini API」）。送り先（AIサービスまたはGemini API）へのアクセスを
 * 初回だけ許可してもらい、背景に任せる。許可の確認はクリックの直後に出す必要があるので、設定は先に読んでおく。
 */
export async function runAi(s: Settings, scrapId: string, opts: { serviceId?: string; templateId?: string } = {}): Promise<void> {
  const access = await ensureAiAccess(s, opts.serviceId ?? s.aiButtonService);
  if (access !== 'ok') return void (await setJob(scrapId, { state: 'failed', reason: access }));
  await browser.runtime.sendMessage({ type: 'ai-run', scrapId, ...opts });
}

/** 送り先（AIサービスまたは Gemini API）へのアクセスを、必要なら許可してもらう。'ok' か失敗の理由 */
export async function ensureAiAccess(s: Settings, serviceId: string): Promise<'ok' | 'bad-url' | 'permission'> {
  let origin = GEMINI_ORIGIN;
  if (serviceId !== GEMINI_API) {
    const list = getServices(s.aiServices);
    const svc = list.find((x) => x.id === serviceId) ?? list[0];
    try {
      origin = `${new URL(svc!.url).origin}/*`;
    } catch {
      return 'bad-url'; // URLが空・書き間違い
    }
  }
  try {
    if ((await browser.permissions.contains({ origins: [origin] })) || (await browser.permissions.request({ origins: [origin] }))) return 'ok';
  } catch {
    // 許可の確認を出せなかった
  }
  return 'permission';
}

/** 一括AIを始める。'ok' 以外は理由（busy: 別の一括AIが動いている、no-key: Gemini APIのキーがない など） */
export async function startAiBatch(
  s: Settings,
  input: { ids: string[]; serviceId: string; templateId: string; skipExisting: boolean },
): Promise<{ ok: boolean; reason?: string; total?: number; skipped?: number }> {
  const access = await ensureAiAccess(s, input.serviceId);
  if (access !== 'ok') return { ok: false, reason: access };
  if (input.serviceId === GEMINI_API && !(await getGeminiKey())) return { ok: false, reason: 'no-key' };
  return (await browser.runtime.sendMessage({ type: 'ai-batch', ...input })) as { ok: boolean; reason?: string; total?: number; skipped?: number };
}

/** 選んだ項目をまとめてノートを作り、AIに渡す */
export async function startAiNote(
  s: Settings,
  input: { ids: string[]; serviceId: string; templateId: string; title: string },
): Promise<{ ok: boolean; reason?: string; noteId?: string }> {
  const access = await ensureAiAccess(s, input.serviceId);
  if (access !== 'ok') return { ok: false, reason: access };
  if (input.serviceId === GEMINI_API && !(await getGeminiKey())) return { ok: false, reason: 'no-key' };
  return (await browser.runtime.sendMessage({ type: 'ai-note', ...input })) as { ok: boolean; reason?: string; noteId?: string };
}

/** カードのAIボタンを押したときの処理 */
export function useAiRun(): (scrapId: string) => void {
  const cfg = useRef<Settings | null>(null);
  useEffect(() => {
    void getSettings().then((s) => (cfg.current = s));
    const on = (c: Record<string, { newValue?: unknown }>, area: string) => {
      if (area === 'local' && c.settings?.newValue) cfg.current = c.settings.newValue as Settings;
    };
    browser.storage.onChanged.addListener(on);
    return () => browser.storage.onChanged.removeListener(on);
  }, []);
  return async (scrapId) => runAi(cfg.current ?? (await getSettings()), scrapId);
}
