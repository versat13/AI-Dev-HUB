import { browser } from 'wxt/browser';
import { clearJobs, setJob, type Job } from './ai-run';
import { db } from './db';
import { GEMINI_API } from './types';

// v1.3.11（改善計画 B）: 一括AI。選んだ項目に同じプロンプトを1件ずつ順に実行する。
// 進み具合は storage.session に置く（背景ページが止まっても続きから進められ、画面はこれを見て表示する）。
// 1件ごとの実行は「AIボタン」と同じ（背景の handleAiRun）。終わりの知らせ（完了・失敗）を受けて次へ進む。

export const BATCH_KEY = 'aiBatch';

export interface Batch {
  includeMemo?: boolean;
  serviceId: string;
  templateId: string;
  queue: string[]; // まだ始めていない項目
  current: string | null; // 実行中の項目
  total: number; // 実行する件数（飛ばした分は含めない）
  done: number;
  failed: number;
  skipped: number; // 同じプロンプトの結果がすでにあって飛ばした件数
  failures: { scrapId: string; reason: string }[];
  stopped: boolean;
  startedAt: number;
  finishedAt: number | null;
}

export async function getBatch(): Promise<Batch | null> {
  return ((await browser.storage.session.get(BATCH_KEY))[BATCH_KEY] as Batch | undefined) ?? null;
}

async function putBatch(b: Batch | null): Promise<void> {
  if (b) await browser.storage.session.set({ [BATCH_KEY]: b });
  else await browser.storage.session.remove(BATCH_KEY);
}

/** 動いているはずなのに連絡が途絶えた項目（タブは8秒ごとに連絡する。Gemini API は連絡がないので長めに待つ） */
export function stalledJob(job: Pick<Job, 'state' | 'at' | 'long'>, now = Date.now()): boolean {
  return job.state === 'running' && now - job.at > (job.long ? 150_000 : 60_000);
}

export const batchActive = (b: Batch | null): b is Batch => !!b && b.finishedAt == null;

/** 実行する項目。skipExisting なら、同じプロンプトで読み取れた回答がある項目を除く（順番は ids のまま） */
export async function pickTargets(ids: string[], templateId: string, skipExisting: boolean): Promise<{ targets: string[]; skipped: number }> {
  const exists = new Set((await db.scraps.bulkGet(ids)).filter((s) => !!s && !s.book).map((s) => s!.id));
  const list = [...new Set(ids)].filter((id) => exists.has(id));
  if (!skipExisting) return { targets: list, skipped: 0 };
  const answered = new Set(
    (await db.aiAnswers.where('scrapId').anyOf(list).toArray())
      .filter((a) => a.templateId === templateId && a.parseStatus !== 'failed')
      .map((a) => a.scrapId),
  );
  return { targets: list.filter((id) => !answered.has(id)), skipped: list.length - list.filter((id) => !answered.has(id)).length };
}

export interface BatchDeps {
  run: (scrapId: string, serviceId: string, templateId: string, includeMemo?: boolean) => Promise<unknown>; // 1件を始める（待たなくてよい）
  wait: (ms: number) => Promise<void>;
  now?: () => number;
}

// 背景ページの中で、進み具合の読み書きが重ならないように1つずつ処理する
let chain: Promise<unknown> = Promise.resolve();
function locked<T>(fn: () => Promise<T>): Promise<T> {
  const p = chain.then(fn, fn);
  chain = p.catch(() => undefined);
  return p;
}

/** 次の項目を始める。止めた・全部終わったなら締めくくる */
async function advance(deps: BatchDeps): Promise<void> {
  const next = await locked(async () => {
    const b = await getBatch();
    if (!batchActive(b) || b.current) return null;
    if (b.stopped || b.queue.length === 0) {
      await clearJobs(b.queue, 'queued');
      await putBatch({ ...b, queue: [], finishedAt: (deps.now ?? Date.now)() });
      return null;
    }
    const [id, ...rest] = b.queue;
    await putBatch({ ...b, queue: rest, current: id! });
    return { id: id!, serviceId: b.serviceId, templateId: b.templateId, includeMemo: b.includeMemo };
  });
  // 実行は待たない（Gemini API はここで終わりの知らせまで進むため、ロックの外で動かす）
  if (next) void deps.run(next.id, next.serviceId, next.templateId, next.includeMemo);
}

export async function startBatch(
  input: { ids: string[]; serviceId: string; templateId: string; skipExisting: boolean; includeMemo?: boolean },
  deps: BatchDeps,
): Promise<{ ok: boolean; reason?: string; total?: number; skipped?: number }> {
  const started = await locked(async () => {
    if (batchActive(await getBatch())) return { ok: false, reason: 'busy' };
    const { targets, skipped } = await pickTargets(input.ids, input.templateId, input.skipExisting);
    const now = (deps.now ?? Date.now)();
    await putBatch({
      serviceId: input.serviceId,
      templateId: input.templateId,
      includeMemo: input.includeMemo === true,
      queue: targets,
      current: null,
      total: targets.length,
      done: 0,
      failed: 0,
      skipped,
      failures: [],
      stopped: false,
      startedAt: now,
      finishedAt: targets.length ? null : now,
    });
    for (const id of targets) await setJob(id, { state: 'queued' });
    return { ok: true, total: targets.length, skipped };
  });
  if (started.ok) await advance(deps);
  return started;
}

/** 1件の終わり（完了・失敗）。一括AIで実行中の項目なら、少し間を空けて次へ進む */
export async function batchItemEnded(scrapId: string, ok: boolean, reason: string | undefined, deps: BatchDeps): Promise<void> {
  const b = await locked(async () => {
    const b = await getBatch();
    if (!batchActive(b) || b.current !== scrapId) return null;
    const next: Batch = {
      ...b,
      current: null,
      done: b.done + (ok ? 1 : 0),
      failed: b.failed + (ok ? 0 : 1),
      failures: ok ? b.failures : [...b.failures, { scrapId, reason: reason ?? 'error' }],
    };
    await putBatch(next);
    return next;
  });
  if (!b) return;
  // Gemini API は無料枠の回数制限があるので間を空ける。タブ方式もタブの開閉が続かないよう少し待つ
  if (b.queue.length && !b.stopped) await deps.wait(b.serviceId === GEMINI_API ? 5000 : 1500);
  await advance(deps);
}

/** 止める（実行中の1件は最後まで動き、そのあと次へ進まない） */
export async function stopBatch(deps: BatchDeps): Promise<void> {
  await locked(async () => {
    const b = await getBatch();
    if (batchActive(b)) await putBatch({ ...b, stopped: true });
  });
  await advance(deps); // 実行中の項目がなければ、ここで締めくくる
}

/** 終わった一括AIの表示を消す */
export async function clearBatch(): Promise<void> {
  await locked(async () => {
    if (!batchActive(await getBatch())) await putBatch(null);
  });
}
