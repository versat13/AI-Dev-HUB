import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { buildPrompt, parseAnswer, resolveTemplates } from './ai';
import { addAiAnswer } from './ai-db';
import { classifyGuide, genreLabel, matchGenre, parseClassify } from './classify';
import { loadVocab, setGenre } from './classify-db';
import { createCategory, db } from './db';
import { DEFAULT_PARAMS, filterScraps, type ListParams } from './query';

const query = async (p: Partial<ListParams>) => filterScraps(await db.scraps.toArray(), { ...DEFAULT_PARAMS, ...p });

describe('分類: 読み取り', () => {
  it('種類は決まった7つに寄せ、当てはまらなければAIが作った名前のまま', () => {
    expect(matchGenre('ニュース・発表')).toBe('news');
    expect(matchGenre('News')).toBe('news');
    expect(matchGenre('**手順・実践**')).toBe('howto');
    expect(matchGenre('道具・資源（GitHubのリポジトリ）')).toBe('tool');
    expect(matchGenre('Case study')).toBe('case');
    expect(matchGenre('料理レシピ')).toBe('料理レシピ');
    expect(matchGenre('その他')).toBeUndefined();
    expect(matchGenre('!!変な名前')).toBe('変な名前');
    expect(genreLabel('howto', 'ja')).toBe('手順・実践');
    expect(genreLabel('料理レシピ', 'en')).toBe('料理レシピ');
  });

  it('「種類: 」「話題: 」の2行（英語の行名・箇条書き・#付き・重複も読む）', () => {
    expect(parseClassify('種類: 解説\n話題: RAG, 検索拡張生成、 #rag')).toEqual({ genre: 'explainer', topics: ['RAG', '検索拡張生成'] });
    expect(parseClassify('- **Type:** Tool\n- Topics: 「AIエージェント」 / Claude Code')).toEqual({ genre: 'tool', topics: ['AIエージェント', 'Claude Code'] });
    expect(parseClassify('なにもない')).toEqual({ genre: undefined, topics: [] });
  });

  it('プロンプト: 7つの種類と、既存の話題・作った種類を使い回すよう伝える', () => {
    const g = classifyGuide('ja', 'ja', { topics: ['RAG', 'ローカルLLM'], genres: ['料理レシピ'] });
    expect(g).toContain('種類: ');
    expect(g).toContain('研究・データ: 論文、調査、統計');
    expect(g).toContain('料理レシピ');
    expect(g).toContain('RAG、ローカルLLM');
    const en = classifyGuide('en', 'en');
    expect(en).toContain('"Type: "');
    expect(en).toContain('- Research: papers, surveys, statistics');
    expect(en).not.toContain('existing topics fits');
    const tpl = resolveTemplates([], 'ja').find((x) => x.id === 'builtin-summary')!;
    const p = buildPrompt(tpl, { title: 'T', url: 'https://a', siteName: '', memo: '', createdAt: 0 }, [], 'ja', undefined, undefined, { topics: ['RAG'], genres: [] });
    expect(p).toContain('## 分類\n');
    expect(p).toContain('既存の話題に合うものがあれば');
    // 作るレシピには分類を付けない（タイトルも一覧も置き換えないため）
    expect(resolveTemplates([], 'ja').find((x) => x.id === 'builtin-post')!.sections).not.toContain('classify');
  });

  it('回答の「分類」の節を読み取れる', () => {
    const r = parseAnswer('## 見出し\nx\n## 要点\n- y\n## 分類\n種類: 解説\n話題: RAG', ['headline', 'summary', 'classify']);
    expect(r.parseStatus).toBe('ok');
    expect(r.sections.find((s) => s.key === 'classify')?.body).toBe('種類: 解説\n話題: RAG');
    // 分類がなくても、ほかの見出しがそろっていれば ok
    expect(parseAnswer('## 見出し\nx\n## 要点\n- y', ['headline', 'summary', 'classify']).parseStatus).toBe('ok');
  });
});

const now = 1;
const scrap = async (over: Record<string, unknown> = {}) => {
  const id = crypto.randomUUID();
  await db.scraps.add({
    id, url: `https://ex.com/${id}`, normalizedUrl: id, title: 't', siteName: '', domain: 'ex.com', extractStatus: 'ok', stars: null, pinned: false,
    archivedAt: null, categoryIds: [], memo: '', excerpt: '', aiAnswerCount: 0, createdAt: now, updatedAt: now, ...over,
  });
  return id;
};
const answer = (genre: string, topics: string) => `## 見出し\nx\n## 要点\n- y\n## 分類\n種類: ${genre}\n話題: ${topics}`;

describe('分類: 項目への反映', () => {
  beforeEach(async () => { for (const t of db.tables) await t.clear(); });

  it('カテゴリのない項目に話題を付ける（同じ名前は使い回し、新規は候補に留める）', async () => {
    const rag = await createCategory('rag');
    const id = await scrap();
    await addAiAnswer({ scrapId: id, raw: answer('解説', 'ＲＡＧ, ベクトル検索') });
    const s = (await db.scraps.get(id))!;
    expect(s.genre).toBe('explainer');
    expect(s.genreBy).toBe('ai');
    expect(s.aiTopics).toEqual(['ＲＡＧ', 'ベクトル検索']);
    const cats = await db.categories.toArray();
    expect(cats.length).toBe(1);
    expect(s.categoryIds).toEqual([rag.id]);
    const { pendingTopics } = await import('./classify-db');
    expect(pendingTopics(s, cats)).toEqual(['ベクトル検索']);
    expect(cats.find((c) => c.id === rag.id)?.ai).toBeUndefined();
  });

  it('手で付けたカテゴリ・手で決めた種類は書き換えない（話題は aiTopics に残す）', async () => {
    const mine = await createCategory('自分の');
    const id = await scrap({ categoryIds: [mine.id] });
    await setGenre([id], '料理レシピ');
    await addAiAnswer({ scrapId: id, raw: answer('ニュース', '新しい話題') });
    const s = (await db.scraps.get(id))!;
    expect(s.categoryIds).toEqual([mine.id]);
    expect(s.genre).toBe('料理レシピ');
    expect(s.genreBy).toBe('user');
    expect(s.aiTopics).toEqual(['新しい話題']);
    expect((await db.categories.toArray()).length).toBe(1);
    // 種類を空に戻すと、AIがまた付けられる
    await setGenre([id], null);
    await addAiAnswer({ scrapId: id, raw: answer('研究・データ', 'x') });
    expect((await db.scraps.get(id))!.genre).toBe('research');
  });

  it('既存の話題はよく使われている順、AIが作った種類も渡す', async () => {
    const a = await createCategory('少ない');
    const b = await createCategory('多い');
    await scrap({ categoryIds: [b.id], genre: '料理レシピ' });
    await scrap({ categoryIds: [b.id, a.id], genre: 'news' });
    expect(await loadVocab()).toEqual({ topics: ['多い', '少ない'], genres: ['料理レシピ'] });
  });

  it('一覧の絞り込み: 種類・種類なし', async () => {
    await scrap({ genre: 'news' });
    await scrap({ genre: '料理レシピ' });
    await scrap();
    expect((await query({ genre: 'news' })).length).toBe(1);
    expect((await query({ genre: '料理レシピ' })).length).toBe(1);
    expect((await query({ genre: '!none' })).length).toBe(1);
    expect((await query({})).length).toBe(3);
  });
});

describe('分類: 2回目（統合・名前の変更・話題案・分類だけ）', () => {
  beforeEach(async () => { for (const t of db.tables) await t.clear(); });

  it('カテゴリの統合: 付け替えて（重なりは1つに）元を消す', async () => {
    const { mergeCategory } = await import('./db');
    const a = await createCategory('LLM');
    const b = await createCategory('大規模言語モデル');
    const x = await scrap({ categoryIds: [a.id] });
    const y = await scrap({ categoryIds: [a.id, b.id] });
    await mergeCategory(a.id, b.id);
    expect((await db.scraps.get(x))!.categoryIds).toEqual([b.id]);
    expect((await db.scraps.get(y))!.categoryIds).toEqual([b.id]);
    expect((await db.categories.toArray()).map((c) => c.name)).toEqual(['大規模言語モデル']);
    expect((await db.tombstones.toArray()).some((t) => t.id === a.id)).toBe(true);
  });

  it('種類の名前の変更: 決まった7つの名前にすれば統合、空なら外す', async () => {
    const { customGenres, renameGenre } = await import('./classify-db');
    const a = await scrap({ genre: 'お知らせ記事', genreBy: 'ai' });
    const b = await scrap({ genre: '料理', genreBy: 'ai' });
    const c = await scrap({ genre: 'レシピ', genreBy: 'user' });
    expect((await customGenres()).length).toBe(3);
    await renameGenre('お知らせ記事', 'ニュース・発表');
    expect((await db.scraps.get(a))!.genre).toBe('news');
    await renameGenre('料理', 'レシピ');
    expect((await db.scraps.get(b))!.genre).toBe('レシピ');
    expect((await db.scraps.get(c))!.genreBy).toBe('user');
    expect(await customGenres()).toEqual([{ name: 'レシピ', count: 2 }]);
    await renameGenre('レシピ', '');
    expect((await db.scraps.get(b))!.genre).toBeUndefined();
  });

  it('話題案: 付いていないものだけ出し、押すとカテゴリとして付ける', async () => {
    const { addTopic, pendingTopics } = await import('./classify-db');
    const mine = await createCategory('AIエージェント');
    const id = await scrap({ categoryIds: [mine.id], aiTopics: ['aiエージェント', '働き方'] });
    const s = (await db.scraps.get(id))!;
    expect(pendingTopics(s, await db.categories.toArray())).toEqual(['働き方']);
    await addTopic(id, '働き方');
    const after = (await db.scraps.get(id))!;
    expect(after.categoryIds.length).toBe(2);
    expect(pendingTopics(after, await db.categories.toArray())).toEqual([]);
    expect((await db.categories.toArray()).find((c) => c.name === '働き方')?.ai).toBe(true);
  });

  it('分類だけ: 本文は先頭だけ、AI要約を添える。結果は一覧の要約にしない', async () => {
    const tpl = resolveTemplates([], 'ja').find((x) => x.id === 'builtin-classify')!;
    expect(tpl.sections).toEqual(['classify']);
    const long = 'あ'.repeat(5000);
    const p = buildPrompt(tpl, { title: 'T', url: 'https://a', siteName: '', memo: '', createdAt: 0, aiExcerpt: '既存の要約' }, [{ fieldLabel: 'article', text: long }], 'ja');
    expect(p).toContain('既存の要約');
    expect(p.length).toBeLessThan(4500);
    const id = await scrap();
    await addAiAnswer({ scrapId: id, raw: answer('解説', '要約の話題'), expected: ['headline', 'summary', 'classify'], now: 1 });
    await addAiAnswer({ scrapId: id, raw: '## 分類\n種類: 研究・データ\n話題: x', expected: ['classify'], templateId: 'builtin-classify', now: 2 });
    const s = (await db.scraps.get(id))!;
    expect(s.genre).toBe('research');
    expect(s.aiExcerpt).toBe('y');
  });
});
