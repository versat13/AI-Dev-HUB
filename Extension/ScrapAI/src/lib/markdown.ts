import { answerBodyMarkdown, answerHeadline, materialsBlock, primaryAnswer, type Lang } from './ai';
import { db } from './db';
import type { AiAnswer, Fragment, MdExportOptions, Scrap } from './types';

// v1.3.10（改善計画 D）: スクラップをMarkdownにする。コピー・1つの.mdでダウンロード・フォルダへ1件1ファイル（Obsidianなど）。
// 複数件をまとめたプロンプトもここで作る（ノート機能でも使う）。

export interface MdItem {
  scrap: Scrap;
  frags: Fragment[];
  answers: AiAnswer[];
  categories: string[]; // カテゴリの名前
  sources?: { id: string; title: string; url: string }[]; // ノートの元の項目
}

const L = {
  ja: { ai: 'AI', body: '本文', memo: 'メモ', source: '出典', sources: '元の項目', manyEnd: (n: number) => `上の${n}件の資料をもとに、` },
  en: { ai: 'AI', body: 'Body', memo: 'Note', source: 'Source', sources: 'Sources', manyEnd: (n: number) => `Based on the ${n} materials above, ` },
};

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const yaml = (v: string) => JSON.stringify(v); // JSONの文字列はYAMLの二重引用符の文字列としても正しい

/** 先頭のメタ情報（YAML）。scrapai_id で、書き出し済みのファイルを見分ける */
export function frontmatter(item: MdItem): string {
  const s = item.scrap;
  const lines = [
    `title: ${yaml(s.title)}`,
    s.url ? `url: ${yaml(s.url)}` : '',
    s.kind === 'note' ? 'type: "note"' : '',
    s.siteName || s.domain ? `site: ${yaml(s.siteName || s.domain)}` : '',
    `saved: ${day(s.createdAt)}`,
    item.categories.length ? `tags: [${item.categories.map(yaml).join(', ')}]` : '',
    s.stars ? `rating: ${s.stars}` : '',
    `scrapai_id: ${yaml(s.id)}`,
  ].filter(Boolean);
  return ['---', ...lines, '---'].join('\n');
}

/** 1件分のMarkdown */
export function scrapMarkdown(
  item: MdItem,
  opts: MdExportOptions,
  lang: Lang,
  recipeName: (templateId: string) => string = (x) => x,
  labelOf: (label: string) => string = (x) => x,
): string {
  const { scrap } = item;
  const l = L[lang];
  const out: string[] = [];
  if (opts.frontmatter) out.push(frontmatter(item));
  out.push(`# ${scrap.title}`);
  if (opts.url && scrap.url) out.push(`${l.source}: [${scrap.siteName || scrap.domain || scrap.url}](${scrap.url})`);
  if (opts.memo && scrap.memo.trim()) out.push(scrap.memo.trim().split('\n').map((x) => `> ${x}`).join('\n'));

  if (scrap.book) out.push(scrap.book.body);
  if (!scrap.book && opts.ai !== 'none') {
    const ok = item.answers.filter((a) => a.parseStatus !== 'failed').sort((a, b) => b.createdAt - a.createdAt);
    // ノートは最新の回答が中身。それ以外は要点のある最新の回答
    const main = scrap.kind === 'note' ? ok[0] : primaryAnswer(ok);
    const list = opts.ai === 'all' ? ok : [main].filter((a): a is AiAnswer => !!a);
    for (const a of list) {
      const name = a.templateId ? recipeName(a.templateId) : '';
      const head = answerHeadline(a);
      out.push(`## ${l.ai}${name ? `: ${name}` : ''}`);
      // 見出しがタイトルと同じなら重ねない
      if (head && head !== scrap.title) out.push(`**${head}**`);
      out.push(answerBodyMarkdown(a, lang, 3));
    }
  }

  if (item.sources?.length) {
    out.push(`## ${l.sources}`);
    out.push(item.sources.map((x, i) => `${scrap.book?.refs[i]?.num ?? i + 1}. ${x.url ? `[${x.title}](${x.url})` : x.title}`).join('\n'));
  }

  if (opts.body && item.frags.length) {
    out.push(`## ${l.body}`);
    const many = item.frags.length > 1;
    for (const f of [...item.frags].sort((a, b) => a.order - b.order)) {
      const label = [labelOf(f.fieldLabel), f.anchor].filter(Boolean).join(' / ');
      if (many) out.push(`### ${label}`);
      const meta = [
        ...(f.extras ?? []).map((x) => `- ${labelOf(x.label)}: ${x.text}`),
        f.permalink && f.permalink !== scrap.url ? `- URL: ${f.permalink}` : '',
      ].filter(Boolean);
      if (meta.length) out.push(meta.join('\n'));
      out.push(f.text.trim());
    }
  }
  return out.filter((x) => x.trim()).join('\n\n') + '\n';
}

/** 複数件を1つのMarkdownに（項目の間は区切り線。メタ情報は付けない） */
export function scrapsMarkdown(
  items: MdItem[],
  opts: MdExportOptions,
  lang: Lang,
  recipeName?: (id: string) => string,
  labelOf?: (label: string) => string,
): string {
  if (items.length === 1) return scrapMarkdown(items[0]!, opts, lang, recipeName, labelOf);
  return items.map((it) => scrapMarkdown(it, { ...opts, frontmatter: false }, lang, recipeName, labelOf).trim()).join('\n\n---\n\n') + '\n';
}

/** 複数件の資料をまとめたプロンプト。最後の1行に続けて、やってほしいことを書いて使う */
export function multiSourcePrompt(
  items: Pick<MdItem, 'scrap' | 'frags'>[],
  lang: Lang,
  labelOf?: (label: string) => string,
): string {
  return [materialsBlock(items, lang, labelOf), '', L[lang].manyEnd(items.length)].join('\n');
}

/** ファイル名に使えない文字を除いた名前（拡張子なし） */
export function mdFileBase(title: string): string {
  const s = title
    .replace(/[\\/:*?"<>|#^[\]\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, 80)
    .trim();
  return s || 'scrap';
}

/** 書き出し先のフォルダ（File System Access の薄い包み。テストでは代役を使う） */
export interface MdDir {
  read(name: string): Promise<string | null>; // ないときは null
  write(name: string, text: string): Promise<void>;
}

/**
 * 1件1ファイルで書き出す。同じ名前のファイルがあり、それが同じ項目を書き出したもの（scrapai_id が同じ）なら上書き、
 * 別のファイルなら「名前 (2).md」のように別名にする（利用者のノートを消さない）。
 */
export async function writeMdFiles(
  dir: MdDir,
  items: MdItem[],
  opts: MdExportOptions,
  lang: Lang,
  recipeName?: (id: string) => string,
  labelOf?: (label: string) => string,
): Promise<{ created: number; updated: number }> {
  const used = new Set<string>();
  let created = 0;
  let updated = 0;
  for (const it of items) {
    const base = mdFileBase(it.scrap.title);
    const mark = `scrapai_id: ${yaml(it.scrap.id)}`;
    for (let i = 1; ; i++) {
      const name = i === 1 ? `${base}.md` : `${base} (${i}).md`;
      if (used.has(name.toLowerCase())) continue;
      const cur = await dir.read(name);
      if (cur !== null && !cur.includes(mark)) continue;
      used.add(name.toLowerCase());
      await dir.write(name, scrapMarkdown(it, { ...opts, frontmatter: true }, lang, recipeName, labelOf));
      if (cur === null) created++;
      else updated++;
      break;
    }
  }
  return { created, updated };
}

/** 選んだ項目の書き出しに必要なものを集める（ids の順） */
export async function loadMdItems(ids: string[]): Promise<MdItem[]> {
  const cats = new Map((await db.categories.toArray()).map((c) => [c.id, c.name]));
  const out: MdItem[] = [];
  for (const id of ids) {
    const scrap = await db.scraps.get(id);
    if (!scrap) continue;
    const frags = (await db.fragments.where('scrapId').equals(id).toArray()).sort((a, b) => a.order - b.order);
    const answers = await db.aiAnswers.where('scrapId').equals(id).toArray();
    const sources = scrap.book ? scrap.book.refs : scrap.kind === 'note'
      ? (await db.scraps.bulkGet(scrap.sourceIds ?? [])).filter((x): x is Scrap => !!x).map((x) => ({ id: x.id, title: x.title, url: x.url }))
      : undefined;
    out.push({ scrap, frags, answers, categories: scrap.categoryIds.map((c) => cats.get(c)).filter((x): x is string => !!x), sources });
  }
  return out;
}

/** フォルダの包み（File System Access API） */
export function handleMdDir(h: FileSystemDirectoryHandle): MdDir {
  return {
    async read(name) {
      try {
        return await (await (await h.getFileHandle(name)).getFile()).text();
      } catch {
        return null;
      }
    },
    async write(name, text) {
      const w = await (await h.getFileHandle(name, { create: true })).createWritable();
      await w.write(text);
      await w.close();
    },
  };
}

export async function savedMdFolder(): Promise<FileSystemDirectoryHandle | null> {
  return ((await db.meta.get('mdFolder'))?.value as FileSystemDirectoryHandle | undefined) ?? null;
}

export async function saveMdFolder(h: FileSystemDirectoryHandle): Promise<void> {
  await db.meta.put({ key: 'mdFolder', value: h });
}

/** ダウンロード用のファイル名（複数件をまとめたとき） */
export function mdBundleName(now = Date.now()): string {
  return `scrapai-${day(now)}.md`;
}
