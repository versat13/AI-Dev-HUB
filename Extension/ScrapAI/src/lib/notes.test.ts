import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { buildPrompt, COMBINE_TEMPLATES, isFreeForm, resolveTemplates } from './ai';
import { addAiAnswer } from './ai-db';
import { db } from './db';
import { loadMdItems, scrapMarkdown } from './markdown';
import { createNote, isNote, noteSources } from './notes';
import { saveFromPage } from './save';
import { DEFAULT_SETTINGS } from './types';

const save = async (n: number, text: string) =>
  (await saveFromPage({ url: `https://ex.com/${n}`, title: `記事${n}` }, async () => ({
    url: `https://ex.com/${n}`, title: `記事${n}`, ogTitle: '', siteName: '', description: '', ogImage: '', faviconUrl: '',
    selection: '', articleTitle: '', articleText: text, lang: 'ja',
  }), DEFAULT_SETTINGS)).scrapId!;

describe('ノート', () => {
  beforeEach(async () => { for (const t of db.tables) await t.clear(); });

  it('まとめるレシピは自由形式で、資料の番号で出典を示させる', () => {
    for (const b of COMBINE_TEMPLATES) {
      expect(b.group).toBe('combine');
      expect(isFreeForm(b.sections)).toBe(true);
      expect(b.body.ja).toContain('[1]');
      expect(b.body.en).toContain('[1]');
    }
  });

  it('ノートを作ると、URLなしの項目になり、資料は元の項目（削除済みは除く・入れ子のノートは展開）', async () => {
    const a = await save(1, 'Aの本文');
    const b = await save(2, 'Bの本文');
    const note = await createNote({ sourceIds: [a, b, a, 'gone'], title: '仮', now: 5 });
    expect(isNote(note)).toBe(true);
    expect(note).toMatchObject({ url: '', domain: '', sourceIds: [a, b, 'gone'], normalizedUrl: `note:${note.id}` });
    const src = await noteSources(note);
    expect(src.map((x) => x.scrap.id)).toEqual([a, b]);
    expect(src[0]!.frags[0]!.text).toBe('Aの本文');
    const outer = await createNote({ sourceIds: [note.id, b], title: '外' });
    expect((await noteSources(outer)).map((x) => x.scrap.id)).toEqual([a, b]);
  });

  it('ノートのプロンプトは元の項目を番号付きの資料にする', async () => {
    const note = await createNote({ sourceIds: [await save(1, 'Aの本文'), await save(2, 'Bの本文')], title: '仮' });
    const tpl = resolveTemplates([], 'ja').find((x) => x.id === 'builtin-digest')!;
    const p = buildPrompt(tpl, note, [], 'ja', undefined, await noteSources(note));
    expect(p).toContain('<materials>\n<material index="1">\nタイトル: 記事1');
    expect(p).toContain('<material index="2">');
    expect(p).toContain('Bの本文');
    expect(p).toContain('## 出力');
  });

  it('ノートの回答: 自由形式でも見出しをタイトルに、一覧には最新の回答', async () => {
    const note = await createNote({ sourceIds: [await save(1, 'A'), await save(2, 'B')], title: '仮' });
    await addAiAnswer({ scrapId: note.id, raw: '## 見出し\n2件のまとめ\n## 出力\n全体の結論 [1][2]', expected: ['headline', 'output'], applyToScrap: false, now: 10 });
    let s = (await db.scraps.get(note.id))!;
    expect(s.title).toBe('2件のまとめ');
    expect(s.aiExcerpt).toBe('全体の結論 [1][2]');
    await addAiAnswer({ scrapId: note.id, raw: '## 見出し\n比べた表\n## 出力\n| a | b |', expected: ['headline', 'output'], now: 20 });
    s = (await db.scraps.get(note.id))!;
    expect(s.title).toBe('比べた表');
    expect(s.aiExcerpt).toContain('| a | b |');
  });

  it('Markdown: ノートはURLなし、元の項目へのリンクを並べる', async () => {
    const a = await save(1, 'A');
    const note = await createNote({ sourceIds: [a], title: 'まとめ' });
    await addAiAnswer({ scrapId: note.id, raw: '## 見出し\nまとめ\n## 出力\n中身', expected: ['headline', 'output'] });
    const [item] = await loadMdItems([note.id]);
    const md = scrapMarkdown(item!, { url: true, memo: true, ai: 'main', body: true, frontmatter: true }, 'ja');
    expect(md).toContain('type: "note"');
    expect(md).not.toContain('url:');
    expect(md).not.toContain('出典:');
    expect(md).toContain('中身');
    expect(md).toContain('## 元の項目\n\n1. [記事1](https://ex.com/1)');
  });
});
