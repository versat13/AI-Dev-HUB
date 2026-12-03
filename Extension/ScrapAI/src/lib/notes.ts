import { db } from './db';
import type { Fragment, Scrap } from './types';

// v1.3.12（改善計画 C）: ノート。選んだ複数の項目をまとめてAIに渡し、その結果を1つの項目として持つ。
// ノート自体は本文（断片）を持たない。資料は元の項目（sourceIds）をその都度読む（元の項目を直せばノートにも効く）。

export const isNote = (s: Pick<Scrap, 'kind'> | null | undefined): boolean => s?.kind === 'note';

export async function createNote(input: { sourceIds: string[]; title: string; now?: number }): Promise<Scrap> {
  const now = input.now ?? Date.now();
  const id = crypto.randomUUID();
  const note: Scrap = {
    id,
    kind: 'note',
    sourceIds: [...new Set(input.sourceIds)],
    url: '',
    normalizedUrl: `note:${id}`, // ページの保存（同じURLの検出）と重ならないように
    title: input.title,
    siteName: '',
    domain: '',
    extractStatus: 'ok',
    stars: null,
    pinned: false,
    archivedAt: null,
    categoryIds: [],
    memo: '',
    excerpt: '',
    aiAnswerCount: 0,
    createdAt: now,
    updatedAt: now,
  };
  await db.scraps.add(note);
  return note;
}

/** ノートの資料（元の項目と、その断片）。削除された項目は除く。元の項目がノートなら、そのノートの資料を使う */
export async function noteSources(note: Pick<Scrap, 'sourceIds'>, depth = 0): Promise<{ scrap: Scrap; frags: Fragment[] }[]> {
  const out: { scrap: Scrap; frags: Fragment[] }[] = [];
  for (const id of note.sourceIds ?? []) {
    const scrap = await db.scraps.get(id);
    if (!scrap) continue;
    if (isNote(scrap)) {
      if (depth < 2) out.push(...(await noteSources(scrap, depth + 1)));
      continue;
    }
    const frags = (await db.fragments.where('scrapId').equals(id).toArray()).sort((a, b) => a.order - b.order);
    out.push({ scrap, frags });
  }
  // 同じ項目が重なったら1つに
  return out.filter((x, i) => out.findIndex((y) => y.scrap.id === x.scrap.id) === i);
}
