import { answerExcerpt, answerHeadline, isFreeForm, latestAnswer, parseAnswer, primaryAnswer, type SectionKey } from './ai';
import { bury, db } from './db';
import { applyClassify } from './classify-db';
import type { AiAnswer, Fragment, PromptTemplate } from './types';

// AI回答とユーザー作成テンプレートの保存。原資料（scraps / fragments）は書き換えない。

/** 回答の件数と、最新の回答の要点を項目に写す（一覧の表示用） */
export async function refreshCount(scrapId: string, now: number): Promise<void> {
  const list = await db.aiAnswers.where('scrapId').equals(scrapId).toArray();
  // 要点のある最新の回答（SNS投稿案などで一覧の要約を置き換えない）。ノートは最新の回答そのもの
  const note = (await db.scraps.get(scrapId))?.kind === 'note';
  const main = note ? latestAnswer(list) : primaryAnswer(list);
  await db.scraps.update(scrapId, {
    aiAnswerCount: list.length,
    aiExcerpt: main ? answerExcerpt(main) : undefined,
    aiHeadline: main ? answerHeadline(main) || undefined : undefined,
    updatedAt: now,
  });
}

export async function listAiAnswers(scrapId: string): Promise<AiAnswer[]> {
  const list = await db.aiAnswers.where('scrapId').equals(scrapId).toArray();
  return list.sort((a, b) => b.createdAt - a.createdAt);
}

export async function addAiAnswer(input: {
  geminiModel?: string;
  sourceLimit?: number; sourceNumbers?: number[];
  scrapId: string;
  raw: string;
  service?: AiAnswer['service'];
  templateId?: string;
  fragmentIds?: string[];
  expected?: SectionKey[];
  applyToScrap?: boolean; // 見出し（と日本語訳）をスクラップに反映する
  now?: number;
}): Promise<AiAnswer & { applied?: ApplyResult }> {
  const now = input.now ?? Date.now();
  const raw = input.raw.replace(/\r\n?/g, '\n').trim();
  const parsed = parseAnswer(raw, input.expected);
  const answer: AiAnswer = {
    id: crypto.randomUUID(),
    scrapId: input.scrapId,
    geminiModel: input.geminiModel,
    sourceLimit: input.sourceLimit, sourceNumbers: input.sourceNumbers,
    fragmentIds: input.fragmentIds,
    service: input.service,
    templateId: input.templateId,
    raw, // 解析の成否にかかわらず全文を保存する
    sections: parsed.sections,
    parseStatus: parsed.parseStatus,
    createdAt: now,
    updatedAt: now,
  };
  await db.transaction('rw', db.aiAnswers, db.scraps, async () => {
    await db.aiAnswers.add(answer);
    await refreshCount(input.scrapId, now);
  });
  if ((await db.scraps.get(input.scrapId))?.book) return answer; // 採用前の案でページを更新しない
  // 分類（種類と話題）があれば項目に付ける。失敗しても回答の保存は取り消さない
  if (answer.parseStatus !== 'failed') await applyClassify(input.scrapId, answer, now).catch(() => undefined);
  // ノートは仮のタイトルなので、回答の見出しを必ずタイトルにする（設定・レシピの形にかかわらず）
  const note = (await db.scraps.get(input.scrapId))?.kind === 'note';
  if (note) return { ...answer, applied: await applyAnswer(input.scrapId, { title: answerParts(answer).title, body: '' }, now) };
  // 作るレシピ（自由形式）の見出しではタイトルを置き換えない（要約のタイトルを保つ）
  if (!input.applyToScrap || isFreeForm(input.expected ?? [])) return answer;
  return { ...answer, applied: await applyAnswer(input.scrapId, answerParts(answer), now) };
}

export async function deleteAiAnswer(id: string): Promise<void> {
  await db.transaction('rw', db.aiAnswers, db.scraps, db.tombstones, async () => {
    const a = await db.aiAnswers.get(id);
    if (!a) return;
    await bury('aiAnswers', [id]);
    await db.aiAnswers.delete(id);
    await refreshCount(a.scrapId, Date.now());
  });
}

// ---- ユーザー作成テンプレート ----

export async function listCustomTemplates(): Promise<PromptTemplate[]> {
  const list = await db.promptTemplates.toArray();
  return list.sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);
}

export async function saveTemplate(t: PromptTemplate): Promise<void> {
  await db.promptTemplates.put({ ...t, builtIn: false, updatedAt: Date.now() });
}

export async function newTemplate(name: string, body: string, sections?: string[]): Promise<PromptTemplate> {
  const now = Date.now();
  const last = await db.promptTemplates.orderBy('order').last();
  const t: PromptTemplate = {
    id: crypto.randomUUID(),
    name,
    body,
    builtIn: false,
    ...(sections ? { sections } : {}),
    order: (last?.order ?? 0) + 1,
    createdAt: now,
    updatedAt: now,
  };
  await db.promptTemplates.add(t);
  return t;
}

export async function deleteTemplate(id: string): Promise<void> {
  await db.transaction('rw', db.promptTemplates, db.tombstones, async () => {
    await bury('promptTemplates', [id]);
    await db.promptTemplates.delete(id);
  });
}

// ---- 見出し・日本語訳の反映 ----

export { cleanTitle } from './ai';

export interface AnswerParts {
  title: string; // 空なら適用しない
  body: string; // 空なら適用しない
}

export function answerParts(a: Pick<AiAnswer, 'sections'>): AnswerParts {
  return {
    title: answerHeadline(a),
    body: (a.sections.find((s) => s.key === 'translation')?.body ?? '').trim(),
  };
}

export interface ApplyResult {
  titleChanged: boolean;
  fragmentAdded: boolean;
}

/**
 * 回答をスクラップに反映する: タイトルを見出しにし（元のタイトルは originalTitle に残す）、
 * 訳文を断片として追加する。元の本文の断片は変更しない。同じ訳文は重複して追加しない。
 */
export async function applyAnswer(
  scrapId: string,
  parts: AnswerParts,
  now = Date.now(),
): Promise<ApplyResult> {
  let titleChanged = false;
  let fragmentAdded = false;
  await db.transaction('rw', db.scraps, db.fragments, async () => {
    const scrap = await db.scraps.get(scrapId);
    if (!scrap) return;
    const patch: Partial<typeof scrap> = { updatedAt: now };
    if (parts.title && parts.title !== scrap.title) {
      patch.originalTitle = scrap.originalTitle ?? scrap.title;
      patch.title = parts.title;
      titleChanged = true;
    }
    if (parts.body) {
      const frags = await db.fragments.where('scrapId').equals(scrapId).toArray();
      if (!frags.some((f) => f.source === 'translation' && f.text === parts.body)) {
        const frag: Fragment = {
          id: crypto.randomUUID(),
          scrapId,
          order: frags.reduce((m, f) => Math.max(m, f.order), -1) + 1,
          source: 'translation',
          fieldLabel: 'translation',
          role: 'body',
          text: parts.body,
          truncated: false,
          createdAt: now,
        };
        await db.fragments.add(frag);
        fragmentAdded = true;
      }
    }
    await db.scraps.update(scrapId, patch);
  });
  return { titleChanged, fragmentAdded };
}

/** タイトルを適用前の元のタイトルに戻す（追加した訳文の断片は残す） */
export async function revertTitle(scrapId: string): Promise<void> {
  const scrap = await db.scraps.get(scrapId);
  if (!scrap?.originalTitle) return;
  await db.scraps.update(scrapId, { title: scrap.originalTitle, originalTitle: undefined, updatedAt: Date.now() });
}
