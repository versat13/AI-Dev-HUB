import Dexie, { type Table } from 'dexie';
import { answerExcerpt, answerHeadline } from './ai';
import { excerptOf, makeExcerpt } from './text';
import type {
  AiAnswer,
  Category,
  Fragment,
  PromptTemplate,
  Scrap,
  SiteProfile,
  Snapshot,
} from './types';

export const SCHEMA_VERSION = 7; // 2: snapshots / 3: aiExcerpt / 4: aiHeadline / 5: 概要の作り直し / 6: tombstones（同期用の削除記録） / 7: favicons（ドメインのアイコン）

class ScrapDB extends Dexie {
  scraps!: Table<Scrap, string>;
  fragments!: Table<Fragment, string>;
  aiAnswers!: Table<AiAnswer, string>;
  categories!: Table<Category, string>;
  siteProfiles!: Table<SiteProfile, string>;
  promptTemplates!: Table<PromptTemplate, string>;
  meta!: Table<{ key: string; value: unknown }, string>;
  snapshots!: Table<Snapshot, string>;
  tombstones!: Table<Tombstone, string>;
  favicons!: Table<Favicon, string>;

  constructor(name = 'scrapai') {
    super(name);
    // 注意: boolean と null は IndexedDB のキーにできないため pinned はインデックスしない
    // （一覧は件数が数千件までの想定なのでメモリ内フィルタで足りる）。
    this.version(1).stores({
      scraps: 'id, normalizedUrl, createdAt, updatedAt, domain, stars, archivedAt, *categoryIds',
      fragments: 'id, scrapId, [scrapId+order]',
      aiAnswers: 'id, scrapId',
      categories: 'id, order',
      siteProfiles: 'id, priority',
      promptTemplates: 'id, order',
      meta: 'key',
    });
    this.version(2)
      .stores({ snapshots: 'id, scrapId' })
      .upgrade((tx) => tx.table('meta').put({ key: 'schemaVersion', value: 2 }));
    // 3: 既存のAI回答から一覧用の要点（aiExcerpt）を作る
    this.version(3)
      .stores({})
      .upgrade(async (tx) => {
        const answers = (await tx.table('aiAnswers').toArray()) as AiAnswer[];
        const latest = new Map<string, AiAnswer>();
        for (const a of answers) {
          const cur = latest.get(a.scrapId);
          if (!cur || a.createdAt > cur.createdAt) latest.set(a.scrapId, a);
        }
        for (const [scrapId, a] of latest) {
          if (a.parseStatus !== 'failed') await tx.table('scraps').update(scrapId, { aiExcerpt: answerExcerpt(a) });
        }
        await tx.table('meta').put({ key: 'schemaVersion', value: 3 });
      });
    // 4: 一覧の「AI要約」表示用に見出しを持たせ、要点を長めに作り直す
    this.version(4)
      .stores({})
      .upgrade(async (tx) => {
        const latest = new Map<string, AiAnswer>();
        for (const a of (await tx.table('aiAnswers').toArray()) as AiAnswer[]) {
          const cur = latest.get(a.scrapId);
          if (!cur || a.createdAt > cur.createdAt) latest.set(a.scrapId, a);
        }
        for (const [scrapId, a] of latest) {
          if (a.parseStatus === 'failed') continue;
          await tx.table('scraps').update(scrapId, { aiExcerpt: answerExcerpt(a), aiHeadline: answerHeadline(a) || undefined });
        }
        await tx.table('meta').put({ key: 'schemaVersion', value: 4 });
      });
    // 5: タイトルだけの断片が概要になっていたもの（Zenn など）を作り直す
    this.version(5)
      .stores({})
      .upgrade(async (tx) => {
        const frags = (await tx.table('fragments').toArray()) as Fragment[];
        const by = new Map<string, Fragment[]>();
        for (const f of frags.sort((a, b) => a.order - b.order)) by.set(f.scrapId, [...(by.get(f.scrapId) ?? []), f]);
        for (const [scrapId, list] of by) await tx.table('scraps').update(scrapId, { excerpt: excerptOf(list) });
        await tx.table('meta').put({ key: 'schemaVersion', value: 5 });
      });
    // 6: 同期のために「消したもの」の記録を残す（他のPCから消したものが戻ってこないように）
    this.version(6)
      .stores({ tombstones: 'id, table, deletedAt' })
      .upgrade((tx) => tx.table('meta').put({ key: 'schemaVersion', value: 6 }));
    // 拡張機能の更新で別のページがDBを新しい版に上げるとき: 警告を出さず、握っている接続を静かに閉じる。
    // 開いたままの画面（管理画面など）は古いコードのままなので読み込み直す。背景ページは次の利用時に自動で開き直す。
    // 7: ドメインごとのアイコン（保存時にそのページから取る。そのドメインの項目が無くなれば消す）
    this.version(7)
      .stores({ favicons: 'domain' })
      .upgrade((tx) => tx.table('meta').put({ key: 'schemaVersion', value: 7 }));
    this.on('versionchange', () => {
      this.close({ disableAutoOpen: false });
      if (typeof document !== 'undefined' && typeof location !== 'undefined') setTimeout(() => location.reload(), 0);
      return false;
    });
    this.on('populate', (tx) => {
      tx.table('meta').add({ key: 'schemaVersion', value: SCHEMA_VERSION });
    });
  }
}

export const db = new ScrapDB();

/** 同期の対象になる表 */
export type SyncTable = 'scraps' | 'fragments' | 'aiAnswers' | 'categories' | 'snapshots' | 'siteProfiles' | 'promptTemplates';
export interface Tombstone {
  id: string; // 消した記録のID
  table: SyncTable;
  deletedAt: number;
}

/** ドメインのアイコン（dataURL）。この端末だけに置く（同期・書き出しの対象外） */
export interface Favicon {
  domain: string;
  data: string;
  updatedAt: number;
}

export async function setFavicon(domain: string, data: string | undefined): Promise<void> {
  if (domain && data) await db.favicons.put({ domain, data, updatedAt: Date.now() });
}

/** 項目が1つも無いドメインのアイコンを消す */
export async function pruneFavicons(): Promise<void> {
  const domains = new Set((await db.scraps.orderBy('domain').uniqueKeys()) as string[]);
  const stale = (await db.favicons.toCollection().primaryKeys()).filter((d) => !domains.has(d));
  if (stale.length) await db.favicons.bulkDelete(stale);
}

/** 消したことを記録する（呼び出し側のトランザクションに db.tombstones を含めること） */
export async function bury(table: SyncTable, ids: string[], now = Date.now()): Promise<void> {
  if (ids.length) await db.tombstones.bulkPut(ids.map((id) => ({ id, table, deletedAt: now })));
}

function uuid(): string {
  return crypto.randomUUID();
}

// ---- 取得 ----

/** 同じ normalizedUrl の項目のうち、最後に更新されたものを返す */
export async function findScrapByNormalizedUrl(normalizedUrl: string): Promise<Scrap | undefined> {
  const list = await db.scraps.where('normalizedUrl').equals(normalizedUrl).toArray();
  if (list.length === 0) return undefined;
  return list.reduce((a, b) => (b.updatedAt > a.updatedAt ? b : a));
}

export async function listFragments(scrapId: string): Promise<Fragment[]> {
  const list = await db.fragments.where('scrapId').equals(scrapId).toArray();
  return list.sort((a, b) => a.order - b.order);
}

// ---- 項目の更新 ----

export async function updateScrap(
  id: string,
  patch: Partial<Pick<Scrap, 'aiTopics' | 'memo' | 'stars' | 'pinned' | 'categoryIds' | 'archivedAt' | 'title' | 'originalTitle'>>,
): Promise<void> {
  await db.scraps.update(id, { ...patch, updatedAt: Date.now() });
}

/** アーカイブ: 通常一覧から退避するだけで、データは消さない */
export async function archiveScraps(ids: string[]): Promise<void> {
  const now = Date.now();
  await db.scraps.where('id').anyOf(ids).modify((s) => {
    s.archivedAt = now;
    s.updatedAt = now;
  });
}

export async function restoreScraps(ids: string[]): Promise<void> {
  const now = Date.now();
  await db.scraps.where('id').anyOf(ids).modify((s) => {
    s.archivedAt = null;
    s.updatedAt = now;
  });
}

/** Scrap と配下の Fragment / AiAnswer を1トランザクションで完全削除する */
export async function deleteScraps(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await db.transaction('rw', [db.scraps, db.fragments, db.aiAnswers, db.snapshots, db.tombstones], async () => {
    await bury('fragments', await db.fragments.where('scrapId').anyOf(ids).primaryKeys());
    await bury('aiAnswers', await db.aiAnswers.where('scrapId').anyOf(ids).primaryKeys());
    await bury('snapshots', await db.snapshots.where('scrapId').anyOf(ids).primaryKeys());
    await bury('scraps', ids);
    await db.fragments.where('scrapId').anyOf(ids).delete();
    await db.aiAnswers.where('scrapId').anyOf(ids).delete();
    await db.snapshots.where('scrapId').anyOf(ids).delete();
    await db.scraps.bulkDelete(ids);
  });
  // 呼び出し元が別のトランザクションの中なら、掃除はその呼び出し側に任せる
  if (!Dexie.currentTransaction) await pruneFavicons();
}

export async function deleteScrap(id: string): Promise<void> {
  await deleteScraps([id]);
}

/** 複数項目にカテゴリを付ける／外す */
export async function setCategoryOn(ids: string[], categoryId: string, on: boolean): Promise<void> {
  const now = Date.now();
  await db.scraps.where('id').anyOf(ids).modify((s) => {
    const has = s.categoryIds.includes(categoryId);
    if (on && !has) s.categoryIds = [...s.categoryIds, categoryId];
    if (!on && has) s.categoryIds = s.categoryIds.filter((c) => c !== categoryId);
    s.updatedAt = now;
  });
}

/** 複数項目の星をまとめて付ける（null で外す） */
export async function setStarsOn(ids: string[], stars: number | null): Promise<void> {
  const now = Date.now();
  await db.scraps.where('id').anyOf(ids).modify((s) => {
    s.stars = stars;
    s.updatedAt = now;
  });
}

/** 複数項目のピン留めをまとめて付ける／外す */
export async function setPinnedOn(ids: string[], pinned: boolean): Promise<void> {
  const now = Date.now();
  await db.scraps.where('id').anyOf(ids).modify((s) => {
    s.pinned = pinned;
    s.updatedAt = now;
  });
}

// ---- カテゴリ ----

export async function createCategory(name: string): Promise<Category> {
  const trimmed = name.trim();
  const all = await db.categories.toArray();
  const dup = all.find((c) => c.name === trimmed);
  if (dup) return dup; // 同名は作らず既存を返す
  const now = Date.now();
  const category: Category = {
    id: uuid(),
    name: trimmed,
    order: all.reduce((m, c) => Math.max(m, c.order), -1) + 1,
    createdAt: now,
    updatedAt: now,
  };
  await db.categories.add(category);
  return category;
}

export async function renameCategory(id: string, name: string): Promise<void> {
  const trimmed = name.trim();
  if (!trimmed) return;
  await db.categories.update(id, { name: trimmed, updatedAt: Date.now() });
}

/** カテゴリを削除し、各項目の categoryIds から外す（項目自体は残る） */
export async function deleteCategory(id: string): Promise<void> {
  await db.transaction('rw', db.categories, db.scraps, db.tombstones, async () => {
    const now = Date.now();
    await db.scraps.where('categoryIds').equals(id).modify((s) => {
      s.categoryIds = s.categoryIds.filter((c) => c !== id);
      s.updatedAt = now;
    });
    await bury('categories', [id], now);
    await db.categories.delete(id);
  });
}

/** カテゴリを統合する: from の付いた項目を into に付け替え、from を消す（似た話題が増えたとき） */
export async function mergeCategory(fromId: string, intoId: string): Promise<void> {
  if (fromId === intoId) return;
  await db.transaction('rw', db.categories, db.scraps, db.tombstones, async () => {
    if (!(await db.categories.get(intoId))) return;
    const now = Date.now();
    await db.scraps.where('categoryIds').equals(fromId).modify((s) => {
      s.categoryIds = [...new Set(s.categoryIds.map((c) => (c === fromId ? intoId : c)))];
      s.updatedAt = now;
    });
    await bury('categories', [fromId], now);
    await db.categories.delete(fromId);
  });
}

/** 並び順を1つ上／下へ動かす */
export async function moveCategory(id: string, dir: -1 | 1): Promise<void> {
  const all = (await db.categories.toArray()).sort((a, b) => a.order - b.order);
  const i = all.findIndex((c) => c.id === id);
  const j = i + dir;
  const a = all[i];
  const b = all[j];
  if (!a || !b) return;
  await db.transaction('rw', db.categories, async () => {
    await db.categories.update(a.id, { order: b.order });
    await db.categories.update(b.id, { order: a.order });
  });
}

// ---- 断片 ----

async function refreshExcerpt(scrapId: string): Promise<void> {
  const frags = await listFragments(scrapId);
  await db.scraps.update(scrapId, { excerpt: excerptOf(frags), updatedAt: Date.now() });
}

/** 断片を削除する（概要も作り直す）。保存の取り消しにも使う */
export async function deleteFragments(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await db.transaction('rw', db.scraps, db.fragments, db.tombstones, async () => {
    const targets = await db.fragments.where('id').anyOf(ids).toArray();
    await bury('fragments', ids);
    await db.fragments.bulkDelete(ids);
    for (const scrapId of new Set(targets.map((f) => f.scrapId))) await refreshExcerpt(scrapId);
  });
}

/**
 * 断片を別の項目に切り出す。元の項目と同じURL・タイトルで、評価・カテゴリ・メモは空から始める。
 * 断片が1つしかない項目からは切り出せない（空の項目ができるため）。
 */
export async function splitFragment(fragmentId: string): Promise<string | undefined> {
  return db.transaction('rw', db.scraps, db.fragments, async () => {
    const frag = await db.fragments.get(fragmentId);
    if (!frag) return undefined;
    const src = await db.scraps.get(frag.scrapId);
    if (!src) return undefined;
    const count = await db.fragments.where('scrapId').equals(src.id).count();
    if (count < 2) return undefined;

    const now = Date.now();
    const created: Scrap = {
      id: uuid(),
      url: src.url,
      normalizedUrl: src.normalizedUrl,
      title: src.title,
      siteName: src.siteName,
      domain: src.domain,
      ogImageUrl: src.ogImageUrl,
      faviconUrl: src.faviconUrl,
      profileId: src.profileId,
      extractStatus: 'ok',
      stars: null,
      pinned: false,
      archivedAt: null,
      categoryIds: [],
      memo: '',
      excerpt: makeExcerpt(frag.text),
      aiAnswerCount: 0,
      createdAt: now,
      updatedAt: now,
    };
    await db.scraps.add(created);
    await db.fragments.update(fragmentId, { scrapId: created.id, order: 0, updatedAt: Date.now() });
    await refreshExcerpt(src.id);
    return created.id;
  });
}

// ---- サイトプロファイル ----

export async function listProfiles(): Promise<SiteProfile[]> {
  const list = await db.siteProfiles.toArray();
  return list.sort((a, b) => b.priority - a.priority || a.name.localeCompare(b.name));
}

/** 保存。組み込みを編集した場合は modified を立てる（以後の自動更新で上書きしない） */
export async function saveProfile(p: SiteProfile): Promise<void> {
  const now = Date.now();
  await db.siteProfiles.put({ ...p, modified: p.builtIn ? true : undefined, updatedAt: now });
}

export function newProfile(partial: Partial<SiteProfile> = {}): SiteProfile {
  const now = Date.now();
  return {
    id: uuid(),
    name: '',
    builtIn: false,
    enabled: true,
    urlPatterns: [],
    priority: 200, // ユーザー作成は組み込みより優先
    fields: [],
    createdAt: now,
    updatedAt: now,
    ...partial,
  };
}

/** 組み込みは削除できない（無効化する）。ユーザー作成のみ削除する */
export async function deleteProfile(id: string): Promise<void> {
  const p = await db.siteProfiles.get(id);
  if (!p || p.builtIn) return;
  await db.transaction('rw', db.siteProfiles, db.tombstones, async () => {
    await bury('siteProfiles', [id]);
    await db.siteProfiles.delete(id);
  });
}
