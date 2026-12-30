import { isGenreKey, matchGenre, parseClassify, type Vocab } from './classify';
import { createCategory, db } from './db';
import type { AiAnswer, Scrap } from './types';

// 分類をDBに反映する部分（classify.ts の読み取り結果を、種類とカテゴリにする）

export const topicKey = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, '');

/** プロンプトに渡す既存の話題（カテゴリ名、よく使われている順）と、AIが作った種類の名前 */
export async function loadVocab(): Promise<Vocab> {
  const cats = await db.categories.toArray();
  const uses = new Map<string, number>();
  const genres = new Map<string, number>();
  await db.scraps.each((s) => {
    s.categoryIds.forEach((c) => uses.set(c, (uses.get(c) ?? 0) + 1));
    if (s.genre && !isGenreKey(s.genre)) genres.set(s.genre, (genres.get(s.genre) ?? 0) + 1);
  });
  return {
    topics: cats.sort((a, b) => (uses.get(b.id) ?? 0) - (uses.get(a.id) ?? 0) || a.order - b.order).map((c) => c.name),
    genres: [...genres.entries()].sort((a, b) => b[1] - a[1]).map(([g]) => g),
  };
}

/**
 * 回答の「分類」を項目に反映する。
 * - 種類: 手で決めていなければ付ける（AIが付けたものは新しい回答で上書き）
 * - 話題: カテゴリが1つもない項目にだけ付ける。同じ名前（大文字小文字・全角半角・空白の違いは同じとみなす）のカテゴリがあれば使い、なければ提案に留める
 */
export async function applyClassify(scrapId: string, answer: Pick<AiAnswer, 'sections'>, now = Date.now()): Promise<{ genre?: string; added: string[] }> {
  const body = answer.sections.find((s) => s.key === 'classify')?.body;
  if (!body) return { added: [] };
  const c = parseClassify(body);
  const scrap = await db.scraps.get(scrapId);
  if (!scrap) return { added: [] };
  const patch: Partial<Scrap> = { updatedAt: now };
  if (c.genre && scrap.genreBy !== 'user') Object.assign(patch, { genre: c.genre, genreBy: 'ai' });
  if (c.topics.length) patch.aiTopics = c.topics;
  const added: string[] = [];
  if (c.topics.length && scrap.categoryIds.length === 0) {
    const cats = await db.categories.toArray();
    for (const name of c.topics) {
      const cat = cats.find((x) => topicKey(x.name) === topicKey(name));
      if (!cat) continue;
      if (!added.includes(cat.id)) added.push(cat.id);
    }
    patch.categoryIds = added;
  }
  await db.scraps.update(scrapId, patch);
  return { genre: patch.genre, added };
}

/** 種類を手で決める（空なら未分類に戻し、AIがまた付けられるようにする） */
export async function setGenre(scrapIds: string[], genre: string | null): Promise<void> {
  const now = Date.now();
  await db.transaction('rw', db.scraps, async () => {
    for (const id of scrapIds) {
      await db.scraps.update(id, genre ? { genre, genreBy: 'user', updatedAt: now } : { genre: undefined, genreBy: undefined, updatedAt: now });
    }
  });
}

/** AIが作った種類と件数（多い順） */
export async function customGenres(): Promise<{ name: string; count: number }[]> {
  const m = new Map<string, number>();
  await db.scraps.each((s) => {
    if (s.genre && !isGenreKey(s.genre)) m.set(s.genre, (m.get(s.genre) ?? 0) + 1);
  });
  return [...m.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/**
 * 種類の名前を変える。ほかの種類と同じ名前（決まった7つの名前も含む）にすれば統合になる。空にすると種類を外す。
 * 誰が付けたか（genreBy）はそのまま
 */
export async function renameGenre(from: string, to: string): Promise<number> {
  const next = to.trim() ? matchGenre(to) : undefined;
  const now = Date.now();
  return db.scraps.where('id').notEqual('').filter((s) => s.genre === from).modify((s) => {
    if (next) s.genre = next;
    else {
      delete s.genre;
      delete s.genreBy;
    }
    s.updatedAt = now;
  });
}

/** AIの話題案のうち、まだ付いていないものを、カテゴリとして付ける（採用時になければ作る） */
export async function addTopic(scrapId: string, name: string): Promise<void> {
  await db.transaction('rw', db.categories, db.scraps, async () => {
    const s = await db.scraps.get(scrapId);
    if (!s || !name.trim()) return;
    const cats = await db.categories.toArray();
    let cat = cats.find((x) => topicKey(x.name) === topicKey(name));
    if (!cat) {
      cat = await createCategory(name);
      await db.categories.update(cat.id, { ai: true });
    }
    if (!s.categoryIds.includes(cat.id)) await db.scraps.update(scrapId, { categoryIds: [...s.categoryIds, cat.id], updatedAt: Date.now() });
  });
}

/** 話題案のうち、まだカテゴリとして付いていないもの */
export function pendingTopics(scrap: Pick<Scrap, 'aiTopics' | 'categoryIds'>, categories: { id: string; name: string }[]): string[] {
  const on = new Set(categories.filter((c) => scrap.categoryIds.includes(c.id)).map((c) => topicKey(c.name)));
  return (scrap.aiTopics ?? []).filter((t) => !on.has(topicKey(t)));
}
