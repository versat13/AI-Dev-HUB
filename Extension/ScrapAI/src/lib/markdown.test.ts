import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { addAiAnswer } from './ai-db';
import { db } from './db';
import {
  loadMdItems,
  mdFileBase,
  multiSourcePrompt,
  scrapMarkdown,
  scrapsMarkdown,
  writeMdFiles,
  type MdDir,
  type MdItem,
} from './markdown';
import { saveFromPage } from './save';
import { DEFAULT_SETTINGS, type AiAnswer, type Fragment, type MdExportOptions, type Scrap } from './types';

const ALL: MdExportOptions = { url: true, memo: true, ai: 'all', body: true, frontmatter: true };

const scrap = (over: Partial<Scrap> = {}): Scrap => ({
  id: 's1', url: 'https://ex.com/a', normalizedUrl: 'ex.com/a', title: 'RAGの記事', siteName: 'Ex', domain: 'ex.com',
  extractStatus: 'ok', stars: 4, pinned: false, archivedAt: null, categoryIds: [], memo: 'あとで試す', excerpt: '',
  aiAnswerCount: 0, createdAt: Date.UTC(2026, 11, 3), updatedAt: 0, ...over,
});
const frag = (order: number, text: string, over: Partial<Fragment> = {}): Fragment => ({
  id: `f${order}`, scrapId: 's1', order, source: 'readability', fieldLabel: 'article', role: 'body', text, truncated: false, createdAt: 0, ...over,
});
const answer = (createdAt: number, sections: AiAnswer['sections'], templateId = 'builtin-summary'): AiAnswer => ({
  id: `a${createdAt}`, scrapId: 's1', templateId, raw: '', sections, parseStatus: 'ok', createdAt, updatedAt: createdAt,
});
const item = (over: Partial<MdItem> = {}): MdItem => ({
  scrap: scrap(),
  frags: [frag(0, '本文です')],
  answers: [
    answer(1, [{ key: 'headline', body: 'RAG入門' }, { key: 'summary', body: '- 要点A' }]),
    answer(2, [{ key: 'headline', body: '投稿' }, { key: 'output', body: '投稿案です' }], 'builtin-post'),
  ],
  categories: ['AI', '学習'],
  ...over,
});

describe('Markdown書き出し', () => {
  beforeEach(async () => { for (const t of db.tables) await t.clear(); });

  it('メタ情報・タイトル・出典・メモ・AI・本文の順', () => {
    const md = scrapMarkdown(item(), ALL, 'ja', (id) => (id === 'builtin-post' ? 'SNS投稿案' : '要約'));
    expect(md).toBe(
      [
        '---',
        'title: "RAGの記事"',
        'url: "https://ex.com/a"',
        'site: "Ex"',
        'saved: 2026-12-03',
        'tags: ["AI", "学習"]',
        'rating: 4',
        'scrapai_id: "s1"',
        '---',
        '',
        '# RAGの記事',
        '',
        '出典: [Ex](https://ex.com/a)',
        '',
        '> あとで試す',
        '',
        '## AI: SNS投稿案',
        '',
        '**投稿**',
        '',
        '投稿案です',
        '',
        '## AI: 要約',
        '',
        '**RAG入門**',
        '',
        '### 要点',
        '',
        '- 要点A',
        '',
        '## 本文',
        '',
        '本文です',
        '',
      ].join('\n'),
    );
  });

  it('AIは「要約だけ」なら要点のある回答だけ、含めない設定や項目の省略も効く', () => {
    const md = scrapMarkdown(item(), { ...ALL, ai: 'main', frontmatter: false, url: false, memo: false, body: false }, 'ja');
    expect(md).toBe('# RAGの記事\n\n## AI: builtin-summary\n\n**RAG入門**\n\n### 要点\n\n- 要点A\n');
    expect(scrapMarkdown(item(), { ...ALL, ai: 'none' }, 'en')).not.toContain('## AI');
  });

  it('断片が複数なら断片ごとに見出し、添え書きとリンクも出す', () => {
    const md = scrapMarkdown(
      item({ frags: [frag(1, 'B', { fieldLabel: 'post', anchor: '#2', extras: [{ label: 'author', role: 'author', text: 'たろう' }], permalink: 'https://ex.com/a/2' }), frag(0, 'A')] }),
      { ...ALL, ai: 'none', frontmatter: false },
      'ja',
    );
    expect(md).toContain('## 本文\n\n### article\n\nA\n\n### post / #2\n\n- author: たろう\n- URL: https://ex.com/a/2\n\nB\n');
  });

  it('複数件は区切り線でつなぎ、メタ情報は付けない', () => {
    const md = scrapsMarkdown([item(), item({ scrap: scrap({ id: 's2', title: '二つ目' }) })], ALL, 'ja');
    expect(md).not.toContain('scrapai_id');
    expect(md).toContain('\n\n---\n\n# 二つ目');
  });

  it('まとめたプロンプト: 資料に番号を付け、最後に続きを書く行', () => {
    const p = multiSourcePrompt([item(), item({ scrap: scrap({ title: '二つ目' }) })], 'ja');
    expect(p.startsWith('<materials>\n<material index="1">')).toBe(true);
    expect(p).toContain('<material index="2">\nタイトル: 二つ目');
    expect(p.trimEnd().endsWith('上の2件の資料をもとに、')).toBe(true);
  });

  it('ファイル名: 使えない文字を除く', () => {
    expect(mdFileBase('a/b: c?*"<>|# [x]')).toBe('a b c x');
    expect(mdFileBase('  ')).toBe('scrap');
    expect(mdFileBase('x'.repeat(200)).length).toBe(80);
  });

  it('フォルダへ: 同じ項目なら上書き、別のノートは消さずに別名', async () => {
    const files = new Map<string, string>([['RAGの記事.md', '自分のノート']]);
    const dir: MdDir = { read: async (n) => files.get(n) ?? null, write: async (n, t) => void files.set(n, t) };
    const opts = { ...ALL, frontmatter: false }; // フォルダへは常にメタ情報を付ける
    let r = await writeMdFiles(dir, [item(), item({ scrap: scrap({ id: 's2' }) })], opts, 'ja');
    expect(r).toEqual({ created: 2, updated: 0 });
    expect(files.get('RAGの記事.md')).toBe('自分のノート');
    expect(files.get('RAGの記事 (2).md')).toContain('scrapai_id: "s1"');
    expect(files.get('RAGの記事 (3).md')).toContain('scrapai_id: "s2"');
    r = await writeMdFiles(dir, [item({ scrap: scrap({ memo: '更新' }) })], opts, 'ja');
    expect(r).toEqual({ created: 0, updated: 1 });
    expect(files.get('RAGの記事 (2).md')).toContain('> 更新');
    expect(files.size).toBe(3);
  });

  it('DBから集める: 指定の順、カテゴリは名前', async () => {
    const a = (await saveFromPage({ url: 'https://ex.com/1', title: '一' }, async () => null, DEFAULT_SETTINGS)).scrapId!;
    const b = (await saveFromPage({ url: 'https://ex.com/2', title: '二' }, async () => null, DEFAULT_SETTINGS)).scrapId!;
    await db.categories.add({ id: 'c1', name: '学習', order: 0, createdAt: 0, updatedAt: 0 });
    await db.scraps.update(a, { categoryIds: ['c1', 'gone'] });
    await addAiAnswer({ scrapId: a, raw: '## 見出し\nx\n## 要点\n- y' });
    const items = await loadMdItems([b, a, 'missing']);
    expect(items.map((x) => x.scrap.title)).toEqual(['二', '一']);
    expect(items[1]!.categories).toEqual(['学習']);
    expect(items[1]!.answers.length).toBe(1);
  });
});
