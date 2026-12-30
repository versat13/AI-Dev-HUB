import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// storage.session の代役（一括AIの進み具合と、項目ごとの状態を置く場所）
const session = new Map<string, unknown>();
vi.mock('wxt/browser', () => ({
  browser: {
    i18n: { getUILanguage: () => 'ja' },
    storage: {
      session: {
        get: async (k: string) => (session.has(k) ? { [k]: structuredClone(session.get(k)) } : {}),
        set: async (o: Record<string, unknown>) => void Object.entries(o).forEach(([k, v]) => session.set(k, structuredClone(v))),
        remove: async (k: string) => void session.delete(k),
      },
    },
  },
}));

const { batchItemEnded, getBatch, stalledJob, startBatch, stopBatch, clearBatch, pickTargets } = await import('./ai-batch');
const { getJobs, setJob } = await import('./ai-run');
const { addAiAnswer } = await import('./ai-db');
const { db } = await import('./db');
const { saveFromPage } = await import('./save');
const { DEFAULT_SETTINGS } = await import('./types');

const save = async (n: number) => (await saveFromPage({ url: `https://ex.com/${n}`, title: `t${n}` }, async () => null, DEFAULT_SETTINGS)).scrapId!;
const flush = () => new Promise((r) => setTimeout(r, 0));

function deps() {
  const ran: string[] = [];
  const waits: number[] = [];
  return {
    ran,
    waits,
    d: {
      run: async (id: string) => void ran.push(id),
      wait: async (ms: number) => void waits.push(ms),
      now: () => 1000,
    },
  };
}

describe('一括AI', () => {
  beforeEach(async () => {
    session.clear();
    for (const t of db.tables) await t.clear();
  });

  it('詳細からの依頼は確認した文面だけを使い、除外した資料を足さない', async () => {
    const { promptFor } = await import('./ai-run');
    const id = await save(1);
    const preview = '表示した部分のみ';
    const result = await promptFor(id, DEFAULT_SETTINGS, 'builtin-summary', { reviewedPrompt: preview });
    expect(result?.prompt).toBe(preview);
    expect((await promptFor(id, DEFAULT_SETTINGS, 'builtin-summary'))?.prompt).toContain('https://ex.com/1');
  });

  it('メモは明示したときだけ元記事とノートのプロンプトに入る', async () => {
    const { promptFor } = await import('./ai-run');
    const { createNote } = await import('./notes');
    const id = await save(2);
    await db.scraps.update(id, { memo: '自分だけの備忘録' });
    const note = await createNote({ sourceIds: [id], title: 'まとめ' });
    for (const target of [id, note.id]) {
      const result = await promptFor(target, DEFAULT_SETTINGS, 'builtin-summary', { reviewMemo: true });
      expect(result?.prompt).not.toContain('自分だけの備忘録');
      expect(result?.withMemo).toContain('自分だけの備忘録');
      expect((await promptFor(target, DEFAULT_SETTINGS, 'builtin-summary', { includeMemo: true }))?.prompt).toEqual(result?.withMemo);
    }
  });

  it('一括依頼でメモの選択を次の項目にも渡す', async () => {
    const ids = [await save(3), await save(4)];
    const selected: boolean[] = [];
    const d = { ...deps().d, run: async (_id: string, _service: string, _template: string, include?: boolean) => {
      selected.push(!!include);
    } };
    await startBatch({ ids, serviceId: 'claude', templateId: 'builtin-summary', skipExisting: false, includeMemo: true }, d);
    await flush();
    await batchItemEnded(ids[0]!, true, undefined, d);
    await flush();
    expect(selected).toEqual([true, true]);
  });

  it('完了と重なった定期連絡で処理中に戻らず、別の項目も消えない', async () => {
    await setJob('a', { state: 'running', tabId: 7 });
    await Promise.all([
      setJob('a', { state: 'done' }),
      setJob('b', { state: 'queued' }),
      setJob('a', { state: 'running', tabId: 7 }, 'heartbeat'),
    ]);
    const jobs = await getJobs();
    expect(jobs.a?.state).toBe('done');
    expect(jobs.b?.state).toBe('queued');
    await setJob('a', { state: 'running', tabId: 8 });
    await setJob('a', { state: 'running', tabId: 7 }, 'heartbeat');
    expect((await getJobs()).a?.tabId).toBe(8);
  });

  it('1件ずつ順に実行し、終わりの知らせで次へ。最後に締めくくる', async () => {
    const ids = [await save(1), await save(2), await save(3)];
    const { ran, waits, d } = deps();
    expect(await startBatch({ ids, serviceId: 'claude', templateId: 'builtin-summary', skipExisting: true }, d)).toEqual({ ok: true, total: 3, skipped: 0 });
    await flush();
    expect(ran).toEqual([ids[0]]);
    let jobs = await getJobs();
    expect([jobs[ids[1]!]?.state, jobs[ids[2]!]?.state]).toEqual(['queued', 'queued']);

    await batchItemEnded('someone-else', true, undefined, d); // 一括AIと関係ない項目の知らせは無視
    await batchItemEnded(ids[0]!, true, undefined, d);
    await flush();
    expect(ran).toEqual([ids[0], ids[1]]);
    expect(waits).toEqual([1500]);
    await batchItemEnded(ids[1]!, false, 'timeout', d);
    await flush();
    await batchItemEnded(ids[2]!, true, undefined, d);
    await flush();
    const b = (await getBatch())!;
    expect(b).toMatchObject({ done: 2, failed: 1, current: null, queue: [], finishedAt: 1000, failures: [{ scrapId: ids[1], reason: 'timeout' }] });
    expect(ran.length).toBe(3);
    await clearBatch();
    expect(await getBatch()).toBeNull();
  });

  it('同じプロンプトの結果がある項目は飛ばす（読み取れなかった回答は数えない）', async () => {
    const [a, b, c] = [await save(1), await save(2), await save(3)];
    await addAiAnswer({ scrapId: a, raw: '## 見出し\nx\n## 要点\n- y', templateId: 'builtin-summary' });
    await addAiAnswer({ scrapId: b, raw: 'ただの文章', templateId: 'builtin-summary' });
    await addAiAnswer({ scrapId: c, raw: '## 見出し\nx\n## 出力\ny', templateId: 'builtin-post' });
    expect(await pickTargets([a, b, c, 'gone'], 'builtin-summary', true)).toEqual({ targets: [b, c], skipped: 1 });
    expect(await pickTargets([a, b], 'builtin-summary', false)).toEqual({ targets: [a, b], skipped: 0 });
  });

  it('動いている間は新しく始められない。Gemini APIは5秒空ける', async () => {
    const ids = [await save(1), await save(2)];
    const { waits, d } = deps();
    await startBatch({ ids, serviceId: 'gemini-api', templateId: 'builtin-summary', skipExisting: false }, d);
    expect(await startBatch({ ids, serviceId: 'claude', templateId: 'builtin-summary', skipExisting: false }, d)).toEqual({ ok: false, reason: 'busy' });
    await batchItemEnded(ids[0]!, true, undefined, d);
    expect(waits).toEqual([5000]);
  });

  it('止める: 実行中の1件が終わったら次へ進まず、順番待ちの印を消す', async () => {
    const ids = [await save(1), await save(2), await save(3)];
    const { ran, d } = deps();
    await startBatch({ ids, serviceId: 'claude', templateId: 'builtin-summary', skipExisting: false }, d);
    await flush();
    await stopBatch(d);
    expect((await getBatch())!.finishedAt).toBeNull(); // まだ1件動いている
    await batchItemEnded(ids[0]!, true, undefined, d);
    await flush();
    expect(ran).toEqual([ids[0]]);
    const b = (await getBatch())!;
    expect(b.finishedAt).toBe(1000);
    expect(b.done).toBe(1);
    const jobs = await getJobs();
    expect(jobs[ids[1]!]).toBeUndefined();
    expect(jobs[ids[2]!]).toBeUndefined();
  });

  it('実行する項目がなければすぐ終わる', async () => {
    const { ran, d } = deps();
    expect(await startBatch({ ids: ['gone'], serviceId: 'claude', templateId: 'x', skipExisting: true }, d)).toEqual({ ok: true, total: 0, skipped: 0 });
    expect((await getBatch())!.finishedAt).toBe(1000);
    expect(ran).toEqual([]);
  });

  it('連絡が途絶えた判定: タブは60秒、APIは150秒', () => {
    expect(stalledJob({ state: 'running', at: 0 }, 60_001)).toBe(true);
    expect(stalledJob({ state: 'running', at: 0 }, 59_000)).toBe(false);
    expect(stalledJob({ state: 'running', at: 0, long: true }, 100_000)).toBe(false);
    expect(stalledJob({ state: 'queued', at: 0 }, 999_999)).toBe(false);
  });
});
