// v1.3.13: 分類。要約と同じAIの回答の中で「種類」（どう使う記事か）と「話題」（何についてか）を答えさせる。
// 種類は決まった7つ。どれにも当てはまらなければAIが短い名前を作る（料理レシピ など）。話題はカテゴリとして付ける。
// ここはDBに触れない部分（プロンプトの文と回答の読み取り）。

export type Lang = 'ja' | 'en';

export const GENRES = ['news', 'explainer', 'howto', 'tool', 'case', 'opinion', 'research'] as const;
export type GenreKey = (typeof GENRES)[number];

export const GENRE_NAMES: Record<GenreKey, { ja: string; en: string; hint: Record<Lang, string>; aliases: string[] }> = {
  news: { ja: 'ニュース・発表', en: 'News', hint: { ja: '何かが出た・変わったことの知らせ', en: 'something was released or changed' }, aliases: ['ニュース', '発表', 'お知らせ', 'リリース', 'announcement', 'release'] },
  explainer: { ja: '解説', en: 'Explainer', hint: { ja: '仕組みや考え方の説明', en: 'explains how something works or a way of thinking' }, aliases: ['解説記事', '入門', '説明', 'explanation', 'guide', 'introduction'] },
  howto: { ja: '手順・実践', en: 'How-to', hint: { ja: '手を動かして再現できるやり方', en: 'steps you can follow and reproduce' }, aliases: ['手順', '実践', 'チュートリアル', 'ハウツー', 'tutorial', 'howto'] },
  tool: { ja: '道具・資源', en: 'Tool', hint: { ja: '自分も使えるもの（リポジトリ、サービス、ライブラリ、素材集など）', en: 'something you can use (a repository, service, library, collection, etc.)' }, aliases: ['道具', 'ツール', '資源', 'リソース', 'resource', 'tools', 'library'] },
  case: { ja: '事例・検証', en: 'Case study', hint: { ja: '誰かが試した結果、比較、評価', en: 'what someone tried, comparisons, evaluations' }, aliases: ['事例', '検証', '体験談', 'レビュー', '比較', 'case', 'review', 'benchmark', 'case studies'] },
  opinion: { ja: '意見・考察', en: 'Opinion', hint: { ja: '主張、予測、論評', en: 'arguments, predictions, commentary' }, aliases: ['意見', '考察', 'コラム', '論評', 'commentary', 'analysis', 'essay'] },
  research: { ja: '研究・データ', en: 'Research', hint: { ja: '論文、調査、統計', en: 'papers, surveys, statistics' }, aliases: ['研究', '論文', '調査', 'データ', 'paper', 'study', 'data'] },
};

export const isGenreKey = (g: string | undefined): g is GenreKey => !!g && (GENRES as readonly string[]).includes(g);

/** 画面に出す種類の名前（決まった7つは表示言語、AIが作ったものはそのまま） */
export function genreLabel(g: string, lang: Lang): string {
  return isGenreKey(g) ? GENRE_NAMES[g][lang] : g;
}

const norm = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[\s・/／&＆、,「」"'*`#]/g, '');

const GENRE_BY_NAME = new Map<string, GenreKey>();
for (const k of GENRES) for (const n of [k, GENRE_NAMES[k].ja, GENRE_NAMES[k].en, ...GENRE_NAMES[k].aliases]) GENRE_BY_NAME.set(norm(n), k);
const NONE = new Set(['その他', 'other', 'others', 'none', 'なし', '不明', 'unknown', 'n/a', '-'].map(norm));

export const GENRE_MAX = 16;
export const TOPIC_MAX = 24;

/** AIが書いた種類を、決まった7つのキーか、AIが作った名前にする。空・「その他」は undefined */
export function matchGenre(text: string): string | undefined {
  const t = text.trim().replace(/^[「『"'*]+|[」』"'*。.]+$/g, '').trim();
  const n = norm(t);
  if (!n || NONE.has(n)) return undefined;
  const hit = GENRE_BY_NAME.get(n);
  if (hit) return hit;
  // 「ニュース・発表（新しいモデル）」のような補足付きは、括弧の前で判定する
  const head = norm(t.replace(/[（(].*$/, ''));
  if (GENRE_BY_NAME.has(head)) return GENRE_BY_NAME.get(head);
  return t.replace(/[（(].*$/, '').replace(/^!+/, '').trim().slice(0, GENRE_MAX) || undefined;
}

export interface Classification {
  genre?: string; // GenreKey か、AIが作った種類の名前
  topics: string[];
}

/** 「分類」の節（種類: … / 話題: …）を読む */
export function parseClassify(body: string): Classification {
  let genre: string | undefined;
  let topics: string[] = [];
  for (const raw of body.split('\n')) {
    const line = raw.trim().replace(/^([-*・•]|\d+[.)])\s*/, '').replace(/\*\*/g, '');
    let m = line.match(/^(種類|ジャンル|type|genre|kind)\s*[:：]\s*(.*)$/i);
    if (m) {
      genre = matchGenre(m[2]!);
      continue;
    }
    m = line.match(/^(話題|トピック|テーマ|topics?|themes?|tags?|タグ)\s*[:：]\s*(.*)$/i);
    if (m) {
      topics = m[2]!
        .split(/[,、，/／|]/)
        .map((x) => x.trim().replace(/^#+/, '').replace(/^[「『"']+|[」』"'。.]+$/g, '').trim())
        .filter((x) => x && !NONE.has(norm(x)))
        .map((x) => x.slice(0, TOPIC_MAX));
    }
  }
  const seen = new Set<string>();
  topics = topics.filter((x) => !seen.has(norm(x)) && !!seen.add(norm(x))).slice(0, 3);
  return { genre, topics };
}

/** 既存の話題（カテゴリ名）と、AIが作った種類の名前。プロンプトに渡して使い回させる */
export interface Vocab {
  topics: string[];
  genres: string[];
}

const list = (xs: string[], lang: Lang) => xs.join(lang === 'ja' ? '、' : ', ');

/** プロンプトの「分類のしかた」。見出しの言語（headLang）で行の名前を、指示の言語（bodyLang）で説明を書く */
export function classifyGuide(bodyLang: Lang, headLang: Lang, vocab: Vocab = { topics: [], genres: [] }): string {
  const typeLine = headLang === 'ja' ? '種類' : 'Type';
  const topicLine = headLang === 'ja' ? '話題' : 'Topics';
  const types = GENRES.map((k) => `  - ${GENRE_NAMES[k][headLang]}: ${GENRE_NAMES[k].hint[bodyLang]}`).join('\n');
  const topics = vocab.topics.slice(0, 80);
  const genres = vocab.genres.slice(0, 30);
  if (bodyLang === 'ja') {
    return [
      '## 分類のしかた（「分類」の見出しの下に2行で書く）',
      `- 1行目は「${typeLine}: 」に続けて、資料の性質に合うものを次から1つ、書かれたとおりに書いてください。`,
      types,
      `- どれにも当てはまらないときは、資料の性質を表す短い名前（全角10字以内、例: 料理レシピ）を作ってください。${genres.length ? `これまでに作った名前（合うものがあればそれを使う）: ${list(genres, 'ja')}` : ''}`,
      `- 2行目は「${topicLine}: 」に続けて、何についての資料かを表す短い名前を1〜2個、「, 」で区切って書いてください。`,
      topics.length
        ? `  - 次の既存の話題に合うものがあれば、新しく作らずにそれをそのまま使ってください: ${list(topics, 'ja')}`
        : '',
      '  - 新しく作るときは、ほかの資料もまとめられる少し広い名前にしてください（固有名詞1つだけにしない、全角12字以内）。',
    ]
      .filter(Boolean)
      .join('\n');
  }
  return [
    '## How to classify (two lines under the classification heading)',
    `- Line 1: "${typeLine}: " followed by exactly one of these, written as shown:`,
    types,
    `- If none fits, make up a short name for what kind of material it is (a few words, e.g. "Cooking recipe").${genres.length ? ` Names made up before (reuse one if it fits): ${list(genres, 'en')}` : ''}`,
    `- Line 2: "${topicLine}: " followed by 1–2 short names for what the material is about, separated by ", ".`,
    topics.length ? `  - If one of these existing topics fits, use it exactly instead of making a new one: ${list(topics, 'en')}` : '',
    '  - New topics should be a little broad, so other materials can share them (not just one proper noun; a few words).',
  ]
    .filter(Boolean)
    .join('\n');
}
