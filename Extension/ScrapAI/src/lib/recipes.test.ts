import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  ALL_SECTION_KEYS,
  BUILTIN_TEMPLATES,
  FREE_SECTION_KEYS,
  answerExcerpt,
  answerMarkdown,
  buildPrompt,
  formatBlock,
  isFreeForm,
  parseAnswer,
  primaryAnswer,
  resolveTemplates,
  templateSections,
} from './ai';
import { addAiAnswer } from './ai-db';
import { db } from './db';
import { saveFromPage } from './save';
import type { AiAnswer } from './types';

// v1.3.9: レシピ（読み解く=見出し方式 / 作る=自由形式）
const scrap = { title: 'T', url: 'https://a.example/x', siteName: '', memo: '', createdAt: 0 };
const frags = [{ fieldLabel: 'article', text: '本文', anchor: undefined, permalink: undefined, extras: undefined }];

describe('レシピ', () => {
  beforeEach(async () => { for (const t of db.tables) await t.clear(); });

  it('組み込みは「読み解く」と「作る」に分かれ、作るは自由形式', () => {
    for (const b of BUILTIN_TEMPLATES) {
      expect(['understand', 'create']).toContain(b.group);
      expect(isFreeForm(b.sections)).toBe(b.group === 'create');
      expect(b.body.ja).toContain('{{format}}');
      expect(b.body.en).toContain('{{format}}');
    }
    expect(BUILTIN_TEMPLATES.filter((b) => b.group === 'create').length).toBeGreaterThanOrEqual(5);
    expect(new Set(BUILTIN_TEMPLATES.map((b) => b.id)).size).toBe(BUILTIN_TEMPLATES.length);
  });

  it('自由形式のプロンプトは「出力」の見出しと注意書きを含む', () => {
    const fb = formatBlock(FREE_SECTION_KEYS, 'ja');
    expect(fb).toContain('## 見出し');
    expect(fb).toContain('## 出力');
    expect(fb).toContain('### 以下');
    expect(formatBlock(ALL_SECTION_KEYS, 'ja')).not.toContain('### 以下');
    const tpl = resolveTemplates([], 'ja').find((x) => x.id === 'builtin-post')!;
    expect(buildPrompt(tpl, scrap, frags, 'ja')).toContain('<material>');
  });

  it('「出力」より後ろは見出しとして読まない（中に「要点」などがあっても分けない）', () => {
    const raw = '```markdown\n## 見出し\nRAG入門\n\n## 出力\n### 構成案\n## 要点\n- a\n## 出典URL\nhttps://x\n```';
    const r = parseAnswer(raw, FREE_SECTION_KEYS);
    expect(r.parseStatus).toBe('ok');
    expect(r.sections.map((s) => s.key)).toEqual(['headline', 'output']);
    expect(r.sections[1]!.body).toBe('### 構成案\n## 要点\n- a\n## 出典URL\nhttps://x');
    expect(answerMarkdown({ ...r, raw }, 'ja')).toBe(r.sections[1]!.body);
    expect(answerExcerpt({ ...r, raw })).toContain('構成案');
  });

  it('見出し方式の回答は「# 見出し」＋「## 節」のMarkdownでコピーできる', () => {
    const raw = '## 見出し\nRAG入門\n## 要点\n- a\n- b\n## 出典URL\nhttps://x';
    const r = parseAnswer(raw);
    expect(answerMarkdown({ ...r, raw }, 'ja')).toBe('# RAG入門\n\n## 要点\n\n- a\n- b\n\n## 出典URL\n\nhttps://x');
    expect(answerMarkdown({ sections: [], parseStatus: 'failed', raw: ' 生の回答 ' }, 'ja')).toBe('生の回答');
  });

  it('自作プロンプトの見出し: 未指定は標準、不明なキーは捨てる', () => {
    expect(templateSections({})).toEqual(ALL_SECTION_KEYS);
    expect(templateSections({ sections: ['headline', 'nope', 'output'] })).toEqual(['headline', 'output']);
    const r = resolveTemplates(
      [{ id: 'c', name: 'C', body: '{{source}}{{format}}', builtIn: false, sections: FREE_SECTION_KEYS, order: 1, createdAt: 0, updatedAt: 0 }],
      'ja',
    );
    expect(r.at(-1)).toMatchObject({ id: 'c', group: 'custom', sections: FREE_SECTION_KEYS });
  });

  it('一覧の「AI要約」は要点のある最新の回答を優先する', () => {
    const a = (createdAt: number, keys: string[], parseStatus: AiAnswer['parseStatus'] = 'ok') => ({
      createdAt, parseStatus, sections: keys.map((key) => ({ key, body: key })),
    });
    const sum = a(1, ['headline', 'summary']);
    const post = a(2, ['headline', 'output']);
    expect(primaryAnswer([post, sum])).toBe(sum);
    expect(primaryAnswer([post])).toBe(post);
    expect(primaryAnswer([a(3, [], 'failed')])).toBeUndefined();
  });

  it('作るレシピの回答ではタイトルも一覧の要約も置き換えない', async () => {
    const o = await saveFromPage({ url: 'https://a.example/x', title: '元のタイトル' }, async () => null, { articleMaxChars: 1000 });
    const id = o.scrapId!;
    await addAiAnswer({ scrapId: id, raw: '## 見出し\n要約の見出し\n## 要点\n- 要約', expected: ['headline', 'summary'], applyToScrap: true, now: 10 });
    await addAiAnswer({ scrapId: id, raw: '## 見出し\n投稿の見出し\n## 出力\n投稿案', expected: FREE_SECTION_KEYS, applyToScrap: true, now: 20 });
    const s = (await db.scraps.get(id))!;
    expect(s.title).toBe('要約の見出し');
    expect(s.aiHeadline).toBe('要約の見出し');
    expect(s.aiExcerpt).toBe('要約');
    expect(s.aiAnswerCount).toBe(2);
  });
});
