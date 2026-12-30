import { classifyGuide, type Vocab } from './classify';
import { makeExcerpt } from './text';
import type { AiAnswer, AiServiceCfg, Fragment, PromptTemplate, Scrap } from './types';

// P4: AIに渡すプロンプトの生成と、AIの回答（固定Markdown形式）の読み取り。
// AIのAPIを呼ぶのは、利用者が Gemini API のキーを入れて「AIボタン」を使ったときだけ（ai-run.ts）。
// それ以外はプロンプトをコピーして、ユーザーが各AIサービスのWeb画面に貼る（または拡張が入力する）。

export type Lang = 'ja' | 'en';

export type SectionKey =
  | 'headline'
  | 'summary'
  | 'usefulness'
  | 'facts'
  | 'unverified'
  | 'prerequisites'
  | 'steps'
  | 'firstStep'
  | 'nextPrompt'
  | 'sources'
  | 'pros'
  | 'risks'
  | 'alternatives'
  | 'verdict'
  | 'translation'
  | 'output'
  | 'classify';

interface SectionDef {
  key: SectionKey;
  title: Record<Lang, string>; // 回答の見出し（プロンプトでこの文字列を指定する）
  hint: Record<Lang, string>; // 見出しの下に書く内容の説明
  aliases: string[]; // 見出しの言い換え（AIが少し変えても読み取れるように）
}

export const SECTIONS: SectionDef[] = [
  {
    key: 'headline',
    title: { ja: '見出し', en: 'Headline' },
    hint: {
      ja: '一覧に並べる短い見出し。内容が一目で分かる名詞句で、全角30字以内。投稿者名・サイト名・かぎかっこは入れない',
      en: 'a short title for a list view: a noun phrase that tells what it is about, at most 30 Japanese characters or 60 Latin characters; no author or site names, no quotation marks',
    },
    // 旧「日本語タイトル」もここに寄せる
    aliases: ['日本語タイトル', '日本語の見出し', '日本語見出し', '邦題', 'japanese title', 'headline'],
  },
  {
    key: 'summary',
    title: { ja: '要点', en: 'Key points' },
    hint: { ja: '3〜5行の箇条書き', en: '3–5 bullet points' },
    aliases: ['要約', '概要', 'まとめ', 'summary', 'tl;dr', 'tldr', 'key takeaways'],
  },
  {
    key: 'usefulness',
    title: { ja: '有用性', en: 'Usefulness' },
    hint: { ja: '誰の・どんな作業の役に立つか', en: 'who it helps and for what work' },
    aliases: ['使いどころ', '役に立つ点', 'メリット', 'why it matters', 'value'],
  },
  {
    key: 'facts',
    title: { ja: '確認済みの事実', en: 'Verified facts' },
    hint: { ja: '資料や公式情報で確認できる事実（出典があれば添える）', en: 'facts confirmed by the material or official sources (with sources if any)' },
    aliases: ['確認できた事実', '事実', 'facts', 'confirmed facts'],
  },
  {
    key: 'unverified',
    title: { ja: '未確認事項・確度の根拠', en: 'Unverified claims and basis' },
    hint: { ja: '確認できていない主張と、そう判断した根拠（数値の確度は不要）', en: 'claims that could not be confirmed and why (no numeric confidence needed)' },
    aliases: ['未確認事項', '未確認', '確度の根拠', '注意点', 'unverified', 'unverified claims', 'open questions', 'caveats'],
  },
  {
    key: 'prerequisites',
    title: { ja: '前提条件', en: 'Prerequisites' },
    hint: { ja: '試す・使うのに必要な環境、費用、アカウントなど', en: 'environment, cost, accounts etc. needed to try or use it' },
    aliases: ['前提', '必要なもの', 'requirements'],
  },
  {
    key: 'steps',
    title: { ja: '手順', en: 'Steps' },
    hint: { ja: '番号付きの手順。1手順に1つの操作。コマンドや設定値は資料のとおりに', en: 'numbered steps, one action each; copy commands and values exactly from the material' },
    aliases: ['やり方', '手順の一覧', 'how to', 'procedure'],
  },
  {
    key: 'firstStep',
    title: { ja: '最初の一歩', en: 'First step' },
    hint: { ja: '今日できる具体的な最初の操作', en: 'a concrete first action you can take today' },
    aliases: ['次の一歩', 'はじめの一歩', 'first steps', 'next step', 'next steps'],
  },
  {
    key: 'nextPrompt',
    title: { ja: '次回AIに渡す指示', en: 'Prompt for the next AI' },
    hint: { ja: '次にAIへ相談するときに、そのまま貼って使える指示文', en: 'an instruction I can paste as-is when asking an AI next time' },
    aliases: ['次回への指示', '次のAIへの指示', '次回の指示', 'next prompt', 'handoff', 'instructions for the next ai'],
  },
  {
    key: 'sources',
    title: { ja: '出典URL', en: 'Source URLs' },
    hint: { ja: '参照したURL（資料のURLを含む）', en: 'URLs referred to (including the material’s URL)' },
    aliases: ['出典', '参考URL', '参考', '参考文献', 'sources', 'references', 'links'],
  },
  {
    key: 'pros',
    title: { ja: 'メリット', en: 'Benefits' },
    hint: { ja: '使うと何が良くなるか（具体的に）', en: 'what concretely gets better if I use it' },
    aliases: ['利点', '長所', 'pros', 'advantages'],
  },
  {
    key: 'risks',
    title: { ja: 'リスク・注意点', en: 'Risks' },
    hint: { ja: '費用・手間・安全性・ロックインなど、失うもの', en: 'cost, effort, safety, lock-in — what I give up' },
    aliases: ['リスク', '注意点', 'デメリット', '短所', 'cons', 'risks and caveats', 'drawbacks'],
  },
  {
    key: 'alternatives',
    title: { ja: '代わりの手段', en: 'Alternatives' },
    hint: { ja: '同じ目的を果たせる他の方法と、その違い', en: 'other ways to reach the same goal and how they differ' },
    aliases: ['代替案', '代替手段', '他の選択肢', 'options'],
  },
  {
    key: 'verdict',
    title: { ja: '結論', en: 'Verdict' },
    hint: { ja: '使う / 様子見 / 使わない のどれかと、その理由を2〜3行で', en: 'one of: use it / wait / skip — with 2–3 lines of reasons' },
    aliases: ['判断', '結論と理由', 'recommendation', 'conclusion'],
  },
  {
    key: 'translation',
    title: { ja: '日本語訳', en: 'Translation' },
    hint: { ja: '本文全体の訳（意訳でよい。要約しない）', en: 'translation of the whole body (free translation is fine; do not summarize)' },
    aliases: ['本文の日本語訳', '翻訳', '和訳', '日本語訳本文', '訳文', 'japanese translation', 'translation'],
  },
  {
    // v1.3.13: 種類と話題（classify.ts）。書き方はプロンプトの「分類のしかた」で指示する
    key: 'classify',
    title: { ja: '分類', en: 'Classification' },
    hint: { ja: '「種類: 」と「話題: 」の2行。下の「分類のしかた」のとおりに', en: 'two lines, "Type: " and "Topics: ", as described under "How to classify" below' },
    aliases: ['カテゴリ', 'カテゴリー', '分類', 'category', 'categories', 'classification'],
  },
  {
    // 自由形式のレシピ用。この見出しより後ろは見出しとして読まず、全部を成果物として保存する
    key: 'output',
    title: { ja: '出力', en: 'Output' },
    hint: {
      ja: '上で指示した成果物そのもの。形式は指示どおり。この見出しの下で見出しを使うときは ### 以下にする',
      en: 'the deliverable itself, in the form asked for above; if you need headings under this one, use ### or deeper',
    },
    aliases: ['成果物', 'deliverable'],
  },
];

/** 自由形式のレシピ（見出し＋出力）の見出し */
export const FREE_SECTION_KEYS: SectionKey[] = ['headline', 'output'];

/** 見出しの並びが自由形式（出力を含む）か */
export const isFreeForm = (keys: readonly string[]): boolean => keys.includes('output');

// 「要約と検証」と自作テンプレートで使う標準の見出し。判断用の節と、旧版の「日本語訳」は含めない
export const ALL_SECTION_KEYS: SectionKey[] = [
  'headline', 'summary', 'usefulness', 'facts', 'unverified', 'prerequisites', 'firstStep', 'nextPrompt', 'sources', 'classify',
];

export function sectionTitle(key: string, lang: Lang): string {
  if (key === 'jaTitle') key = 'headline'; // v1.0.6 で保存した回答
  return SECTIONS.find((s) => s.key === key)?.title[lang] ?? key;
}

// ---- 組み込みテンプレート ----

/** レシピの分類: understand = 資料を読み解く（見出しに分けて保存） / create = 資料から何かを作る（自由形式） / custom = 自作 */
export type RecipeGroup = 'understand' | 'create' | 'combine' | 'custom'; // combine = 複数の資料をまとめてノートを作る

export interface BuiltinTemplate {
  id: string;
  name: Record<Lang, string>;
  body: Record<Lang, string>;
  sections: SectionKey[]; // {{format}} に入れる見出し
  group: Exclude<RecipeGroup, 'custom'>;
  brief?: boolean; // 資料を短くして渡す（タイトル・AI要約・本文の先頭だけ）。分類だけのときなど
}

// まとめる（ノート）のレシピ。資料は <material index="n"> で番号付きで渡すので、出典は [n] で示させる
const CITE = {
  ja: '- 資料の内容を使うときは、どの資料かを [1] [2] のように番号で示してください。',
  en: '- When you use something from the materials, cite them by number like [1] [2].',
};
function combine(id: string, name: Record<Lang, string>, ja: string, en: string): BuiltinTemplate {
  return {
    id,
    group: 'combine',
    name,
    sections: FREE_SECTION_KEYS,
    body: { ja: `{{source}}\n\n${ja}\n${CITE.ja}\n\n{{format}}`, en: `{{source}}\n\n${en}\n${CITE.en}\n\n{{format}}` },
  };
}

export const COMBINE_TEMPLATES: BuiltinTemplate[] = [
  combine(
    'builtin-digest',
    { ja: 'ダイジェスト', en: 'Digest' },
    `上の複数の資料を、まとめて読み返せるダイジェストにしてください。
- 最初に、全体を通して言えることを3行以内で書いてください。
- 続けて、資料ごとに「### [番号] 短い見出し」と、要点を1〜3行で書いてください。`,
    `Turn the materials above into one digest I can read back later.
- Start with what can be said across all of them, in three lines or fewer.
- Then, for each material, write "### [number] short heading" and 1–3 lines of key points.`,
  ),
  combine(
    'builtin-compare',
    { ja: '比較表', en: 'Comparison table' },
    `上の資料で扱っているもの（製品・手法・意見など）を比べる表を作ってください。
- 比べる観点は、資料から読み取れて違いが出るものを4〜7個選んでください。
- Markdownの表にし、資料に書かれていないマスは「—」にしてください。
- 表の後に、どれがどんな場合に向くかを3行以内で書いてください。`,
    `Make a table comparing what the materials above cover (products, methods, opinions, etc.).
- Choose 4–7 aspects that the materials actually address and that show differences.
- Use a Markdown table, and put "—" in cells the materials do not cover.
- After the table, say in three lines or fewer which one suits which situation.`,
  ),
  combine(
    'builtin-common',
    { ja: '共通点と相違点', en: 'Common ground and differences' },
    `上の資料を読み比べて、共通点と相違点を整理してください。
- 「### 共通点」「### 相違点」「### 食い違い」に分けてください。
- 食い違いには、どの資料がどう言っているかを並べ、どちらが確からしいかは資料から分かる範囲でだけ書いてください。`,
    `Compare the materials above and sort out what they share and where they differ.
- Use the sub-headings "### Common ground", "### Differences" and "### Conflicts".
- For conflicts, show which material says what, and judge which is more likely only as far as the materials allow.`,
  ),
  combine(
    'builtin-research',
    { ja: '調査ノート', en: 'Research note' },
    `上の資料をもとに、調べものの途中経過をまとめた調査ノートを作ってください。
- 「### 問い」には、これらの資料から考えて、私が調べていそうなことを1行で書いてください。
- 「### 分かったこと」「### まだ分からないこと」「### 次に調べること」を続けてください。
- 次に調べることは、検索語や確認先が分かる具体的な形にしてください。`,
    `Write a research note summarizing where my research stands, based on the materials above.
- Under "### Question", say in one line what I seem to be looking into.
- Then "### What we know", "### Still unclear" and "### Next to check".
- Make the next steps concrete, with search terms or places to check.`,
  ),
  combine(
    'builtin-weekly',
    { ja: '週報（読んだもの）', en: 'Weekly reading recap' },
    `上の資料は、私がこの期間に読んで保存したものです。読んだもののふり返りを書いてください。
- 話題ごとに「### 話題」の見出しでまとめ、それぞれ要点を2〜4行で書いてください。
- 最後に「### 気づき」と「### やってみること」を、それぞれ3つ以内で書いてください。`,
    `The materials above are what I read and saved during this period. Write a recap of my reading.
- Group them by topic under "### topic" headings, with 2–4 lines of key points each.
- End with "### Takeaways" and "### Things to try", three or fewer each.`,
  ),
];

// 構成は「役割 → 資料 → やること → 回答の形式」。長い資料を先に置き、指示と形式を最後に置くと守られやすい
// （Anthropic: 長文は上・質問は末尾で品質が最大30%向上 / OpenAI GPT-4.1: 指示は資料の前後に置くのが最良）
export const BUILTIN_TEMPLATES: BuiltinTemplate[] = [
  {
    id: 'builtin-summary',
    group: 'understand',
    name: { ja: '要約', en: 'Summarize' },
    sections: ['headline', 'summary', 'usefulness', 'nextPrompt', 'sources', 'classify'],
    body: {
      ja: `あなたは、あとで読み返す人のために資料を要約する編集者です。

{{source}}

上の資料を、あとで見返したときに5秒で中身を思い出せるように要約してください。
- 要点は、資料の結論と、その根拠になる具体的な事実（数字・名前・手段）を優先してください。
- 「有用性」には、誰がどんな作業で使えるかを書いてください。
- 「次回AIに渡す指示」は、この資料を知らないAIにそのまま貼って通じる文にしてください。

{{format}}`,
      en: `You are an editor who summarizes material for someone who will look it up again later.

{{source}}

Summarize the material above so that it can be recalled in five seconds when looked up again.
- In the key points, put the conclusion first, then the concrete facts behind it (numbers, names, methods).
- Under usefulness, say who could use it and for what work.
- Write the prompt for the next AI so that it works when pasted into an AI that has never seen this material.

{{format}}`,
    },
  },
  {
    id: 'builtin-brief',
    group: 'understand',
    name: { ja: '要点抽出', en: 'Key points' },
    sections: ['headline', 'summary', 'classify'],
    body: {
      ja: `{{source}}

上の資料から、要点を3つだけ抜き出してください。
- 1項目1行で、資料の言葉をなるべく使ってください。
- 資料にないことは足さないでください。

{{format}}`,
      en: `{{source}}

Pull exactly three key points out of the material above.
- One line each, using the material's own wording where possible.
- Add nothing that is not in the material.

{{format}}`,
    },
  },
  {
    id: 'builtin-verify',
    group: 'understand',
    name: { ja: '情報の精査', en: 'Fact-check' },
    sections: ['headline', 'summary', 'facts', 'unverified', 'sources', 'classify'],
    body: {
      ja: `あなたは慎重なファクトチェッカーです。

{{source}}

上の資料の主張を、どこまで信じてよいか精査してください。
- 「確認済みの事実」には、資料の中で根拠が示されている主張だけを入れ、それぞれに資料からの短い引用を「」で添えてください。
- 根拠が示されていない主張、あなたの知識と食い違う主張は「未確認事項・確度の根拠」に入れ、なぜそう判断したかを書いてください。
- あなた自身の知識を使ったときは「（一般知識）」と付けて、資料の内容と区別してください。

{{format}}`,
      en: `You are a careful fact-checker.

{{source}}

Check how far the claims in the material above can be trusted.
- Under verified facts, include only claims the material backs up, each with a short quote from the material in quotation marks.
- Put claims without support, or that conflict with what you know, under the unverified section and explain your reasoning.
- When you use your own knowledge, mark it "(general knowledge)" to keep it apart from the material.

{{format}}`,
    },
  },
  {
    id: 'builtin-try',
    group: 'understand',
    name: { ja: '手順確認', en: 'Steps to try' },
    sections: ['headline', 'prerequisites', 'steps', 'firstStep', 'unverified', 'sources', 'classify'],
    body: {
      ja: `あなたは丁寧な技術コーチです。

{{source}}

上の資料の内容を、私が自分で試せる手順に直してください。
- 必要な環境・費用・アカウント・権限を、漏れなく「前提条件」に挙げてください。
- 「最初の一歩」は、30分以内に終わり、終わったかどうかが分かる操作にしてください。
- 資料から読み取れない手順は推測で補わず、「未確認事項・確度の根拠」に書いてください。

{{format}}`,
      en: `You are a patient technical coach.

{{source}}

Turn the material above into steps I can follow to try it myself.
- List every prerequisite (environment, cost, accounts, permissions).
- Make the first step something that takes 30 minutes or less and has a clear "done" state.
- Do not fill missing steps with guesses; put them under the unverified section.

{{format}}`,
    },
  },
  {
    id: 'builtin-decide',
    group: 'understand',
    name: { ja: '導入判断', en: 'Decide' },
    sections: ['headline', 'summary', 'pros', 'risks', 'alternatives', 'verdict', 'sources', 'classify'],
    body: {
      ja: `あなたは率直な相談相手です。

{{source}}

上の資料で紹介されているものを、私が使うべきか判断する材料をください。
- 良い点だけでなく、費用・手間・安全性・やめにくさなどの損も同じ重さで書いてください。
- 代わりの手段は、実在するものだけを挙げてください。
- 「結論」は「使う」「様子見」「使わない」のどれか1つを選び、理由を短く書いてください。

{{format}}`,
      en: `You are a frank advisor.

{{source}}

Give me what I need to decide whether to use what the material above describes.
- Weigh the costs (money, effort, safety, lock-in) as seriously as the benefits.
- Only list alternatives that actually exist.
- In the verdict, pick exactly one of "use it", "wait" or "skip", with short reasons.

{{format}}`,
    },
  },
  {
    id: 'builtin-translate',
    group: 'understand',
    name: { ja: '全文翻訳', en: 'Translate' },
    sections: ['headline', 'translation'],
    body: {
      ja: `あなたは正確で読みやすい訳文を書く翻訳者です。

{{source}}

上の資料の本文を、{{lang}}に訳してください。
- 要約せず、全文を訳してください。意訳でかまいませんが、数字・固有名詞・コマンドは変えないでください。
- 資料がすでに{{lang}}のときは、「翻訳」の見出しに「訳す必要なし」とだけ書いてください。

{{format}}`,
      en: `You are a translator who writes accurate, readable translations.

{{source}}

Translate the body of the material above into {{lang}}.
- Translate all of it; do not summarize. Natural phrasing is fine, but keep numbers, proper nouns and commands unchanged.
- If the material is already in {{lang}}, write only "No translation needed" under the translation heading.

{{format}}`,
    },
  },
  {
    id: 'builtin-oneline',
    group: 'create',
    name: { ja: '一行要約', en: 'One-liner' },
    sections: FREE_SECTION_KEYS,
    body: {
      ja: `{{source}}

上の資料の中身を、1文で言い表してください。
- 全角60字以内。何について・何が分かるかが伝わるようにしてください。
- 誇張や宣伝文句は使わないでください。

{{format}}`,
      en: `{{source}}

Sum up the material above in one sentence.
- At most 60 Japanese characters or 120 Latin characters, saying what it is about and what it tells you.
- No hype or marketing language.

{{format}}`,
    },
  },
  {
    id: 'builtin-tags',
    group: 'create',
    name: { ja: 'タグ提案', en: 'Suggest tags' },
    sections: FREE_SECTION_KEYS,
    body: {
      ja: `あなたは資料を整理する司書です。

{{source}}

上の資料に付けるタグを5〜8個提案してください。
- 分野、扱っている物・サービスの名前、使いみち（例: 学習、比較検討、手順）を混ぜてください。
- 1行に、カンマ区切りで並べてください。# は付けないでください。
- 2行目に、この資料を入れるのに向いたフォルダ名を1つ書いてください。

{{format}}`,
      en: `You are a librarian who organizes material.

{{source}}

Suggest 5–8 tags for the material above.
- Mix the field, the names of the things or services it covers, and what it is useful for (e.g. learning, comparison, how-to).
- Put them on one line, separated by commas, without "#".
- On the second line, give one folder name that would suit this material.

{{format}}`,
    },
  },
  {
    id: 'builtin-qa',
    group: 'create',
    name: { ja: 'Q&Aカード', en: 'Q&A cards' },
    sections: FREE_SECTION_KEYS,
    body: {
      ja: `あなたは学習用の問題を作る先生です。

{{source}}

上の資料の内容を覚えるための、一問一答を5〜10組作ってください。
- 「Q: 」「A: 」で始まる2行を1組とし、組の間は空行で区切ってください。
- 答えは資料の中にあることだけにし、1〜2行で答えられる問いにしてください。

{{format}}`,
      en: `You are a teacher who writes study questions.

{{source}}

Write 5–10 question-and-answer pairs for remembering the material above.
- Each pair is two lines starting with "Q: " and "A: ", with a blank line between pairs.
- Answers must come from the material and fit in one or two lines.

{{format}}`,
    },
  },
  {
    id: 'builtin-post',
    group: 'create',
    name: { ja: 'SNS投稿案', en: 'Social post' },
    sections: FREE_SECTION_KEYS,
    body: {
      ja: `あなたは、読んだものを自分の言葉で紹介するのが上手な書き手です。

{{source}}

上の資料を紹介するSNS投稿の案を3つ書いてください。
- それぞれ全角140字以内で、切り口を変えてください（要点、意外な点、自分ならどう使うか など）。
- 資料にないことを足したり、大げさに言ったりしないでください。
- 各案の末尾に資料のURLを付け、案と案の間は空行で区切ってください。

{{format}}`,
      en: `You are a writer who is good at sharing what they read in their own words.

{{source}}

Write three draft social media posts that introduce the material above.
- Each at most 280 characters, each from a different angle (the main point, something surprising, how I might use it, etc.).
- Do not add anything that is not in the material, and do not exaggerate.
- End each draft with the material's URL, and separate drafts with a blank line.

{{format}}`,
    },
  },
  {
    id: 'builtin-outline',
    group: 'create',
    name: { ja: '記事の構成案', en: 'Article outline' },
    sections: FREE_SECTION_KEYS,
    body: {
      ja: `あなたは技術ブログの編集者です。

{{source}}

上の資料をもとに、私が自分の記事を書くための構成案を作ってください。
- 最初に、想定する読者を1行で書いてください。
- 次に、記事のタイトル案を3つ挙げてください。
- 続けて、見出し（### ）ごとに、その節で書くことを箇条書きで2〜4行書いてください。
- 資料にない内容を書くべき節には「（自分で調べる）」と付けてください。

{{format}}`,
      en: `You are an editor for a tech blog.

{{source}}

Based on the material above, make an outline I can use to write my own article.
- First, one line on the intended reader.
- Then three title ideas.
- Then, for each section heading (###), 2–4 bullet points on what the section should cover.
- Mark sections that need content not in the material with "(research needed)".

{{format}}`,
    },
  },
  {
    id: 'builtin-todo',
    group: 'create',
    name: { ja: 'ToDo抽出', en: 'To-do list' },
    sections: FREE_SECTION_KEYS,
    body: {
      ja: `{{source}}

上の資料から、私がやるべきこと・試せることを、チェックリストにしてください。
- 「- [ ] 」で始まる1行1項目にし、動詞で終わる具体的な行動にしてください。
- 資料から読み取れる行動だけにし、順番に意味があるときはその順に並べてください。

{{format}}`,
      en: `{{source}}

Turn the material above into a checklist of things I should do or could try.
- One item per line starting with "- [ ] ", each a concrete action.
- Only actions that come from the material; keep a meaningful order if there is one.

{{format}}`,
    },
  },
];

// 分類だけ（要約済みの項目向け）。本文を全部は渡さず、タイトル・AI要約・本文の先頭で判断させる
BUILTIN_TEMPLATES.push({
  id: 'builtin-classify',
  group: 'understand',
  brief: true,
  name: { ja: '分類だけ', en: 'Classify only' },
  sections: ['classify'],
  body: {
    ja: `{{source}}

上の資料を分類してください。資料は一部だけなので、タイトルとAI要約から判断してかまいません。

{{format}}`,
    en: `{{source}}

Classify the material above. Only part of it is included, so judging from the title and the AI summary is fine.

{{format}}`,
  },
});

/** 短くした資料（brief のレシピ）で渡す本文の文字数 */
export const BRIEF_SOURCE_MAX = 1500;

export const DEFAULT_TEMPLATE_ID = 'builtin-summary';

/** 選択肢として使うテンプレート（組み込みは表示言語に合わせて展開する） */
export interface ResolvedTemplate {
  id: string;
  name: string;
  body: string;
  builtIn: boolean;
  sections: SectionKey[];
  group: RecipeGroup;
  brief?: boolean;
}

/** 自作テンプレートの見出し（未指定 = 標準の見出し。旧版で作ったもの） */
export function templateSections(c: Pick<PromptTemplate, 'sections'>): SectionKey[] {
  const known = (c.sections ?? []).filter((k): k is SectionKey => SECTIONS.some((s) => s.key === k));
  return known.length ? known : ALL_SECTION_KEYS;
}

/** nameLang: 一覧に出す名前の言語（表示言語）、bodyLang: プロンプト本文の言語 */
export function resolveTemplates(custom: PromptTemplate[], nameLang: Lang, bodyLang: Lang = nameLang): ResolvedTemplate[] {
  return [
    ...[...BUILTIN_TEMPLATES, ...COMBINE_TEMPLATES].map((b) => ({ id: b.id, name: b.name[nameLang], body: b.body[bodyLang], builtIn: true, sections: b.sections, group: b.group, brief: b.brief })),
    ...[...custom]
      .sort((a, b) => a.order - b.order || a.createdAt - b.createdAt)
      .map((c) => ({ id: c.id, name: c.name, body: c.body, builtIn: false, sections: templateSections(c), group: 'custom' as const })),
  ];
}

// ---- プロンプト生成 ----

export const PROMPT_SOURCE_MAX = 60_000; // 資料部分の上限（文字）。超えたら末尾を省略する

const L = {
  ja: { title: 'タイトル', url: 'URL', site: 'サイト', saved: '保存日時', memo: '私のメモ', frag: '断片', omitted: '（文字数が多いため、以降は省略しました）' },
  en: { title: 'Title', url: 'URL', site: 'Site', saved: 'Saved', memo: 'My note', frag: 'Fragment', omitted: '(The rest was omitted because it is too long.)' },
};

/**
 * プロンプトの言語の組み合わせ。
 * - bodyLang: 指示文の言語（既定は英語。英語の指示のほうが守られやすい）
 * - headLang: 見出しの言語（表示言語。回答をそのまま読めるように）
 * - answerLang: 回答させる言語の名前（bodyLang の言葉で書く。例: 'Japanese' / '日本語'）
 */
export interface PromptLangs {
  bodyLang: Lang;
  headLang: Lang;
  answerLang: string;
}

export function languageName(code: string, inLang: Lang): string {
  try {
    return new Intl.DisplayNames([inLang], { type: 'language' }).of(code.split('-')[0]!) ?? code;
  } catch {
    return code;
  }
}

/** 表示言語の設定から、プロンプトの言語の組み合わせを決める */
export function promptLangs(uiLang: Lang, mode: 'en' | 'native', uiLanguageCode: string = uiLang): PromptLangs {
  // EN方式は見出しも英語にそろえる（指示の言語と見出しの言語が混ざると形式が崩れやすい）。
  // 見出しの下の本文だけ利用者の言語で書かせ、画面では見出しを利用者の言語で表示する
  const bodyLang: Lang = mode === 'en' ? 'en' : uiLang;
  return { bodyLang, headLang: bodyLang, answerLang: languageName(uiLanguageCode, bodyLang) };
}

const asLangs = (l: Lang | PromptLangs): PromptLangs =>
  typeof l === 'string' ? { bodyLang: l, headLang: l, answerLang: languageName(l, l) } : l;

const RULES = {
  ja: (lang: string) => `## 回答の形式（厳守）
- 回答全体を、1つのコードブロック（\`\`\`markdown で始め \`\`\` で終える）の中に書いてください。コピーしたときに「##」が消えないようにするためです。
- 下の見出しを、名前を変えず・訳さず・番号を付けず、この順番で使ってください。各見出しは「## 」で始まる1行にしてください。
- 回答は見出しごとに分けて保存し、一覧に表示します。そのため見出しを増やさず、名前と順番も変えないでください。書くことがない見出しは「なし」と書いてください。
- 資料に書かれていないことを推測で埋めないでください。資料から分からないときは「資料に記載なし」と書いてください。
- 回答の中でコードを示すときは、\`\`\` ではなく ~~~ で囲んでください。
- コードブロックの外には何も書かないでください。
- 回答は${lang}で書いてください。`,
  en: (lang: string) => `## Answer format (follow strictly)
- Put the entire answer inside ONE fenced code block (start with \`\`\`markdown and end with \`\`\`), so the "##" marks survive copying.
- Use the headings below exactly as written, in English — do not rename, translate or number them — in this order, each on its own line starting with "## ". Only the text under each heading is written in the answer language.
- The answer is split by these headings, saved and shown in a list, so do not add, rename or reorder headings. If a heading has nothing to say, write "None".
- Do not fill gaps with guesses. If the material does not say, write "Not in the material".
- If you show code inside the answer, fence it with ~~~ instead of \`\`\`.
- Write nothing outside the code block.
- Write the answer in ${lang}.`,
};

const FREE_NOTE = {
  ja: (out: string) => `- 「${out}」の見出しの下には、上で指示した成果物を指示どおりの形で書いてください。そこで見出しが必要なら ### 以下を使ってください。`,
  en: (out: string) => `- Under the "${out}" heading, write the deliverable asked for above, in the form asked for. If you need headings there, use ### or deeper.`,
};

export function formatBlock(keys: SectionKey[], langs: Lang | PromptLangs, vocab?: Vocab): string {
  const { bodyLang, headLang, answerLang } = asLangs(langs);
  const free = isFreeForm(keys) ? `\n${FREE_NOTE[bodyLang](SECTIONS.find((x) => x.key === 'output')!.title[headLang])}` : '';
  const heads = keys
    .map((k) => {
      const s = SECTIONS.find((x) => x.key === k)!;
      const hint = bodyLang === 'ja' ? `（${s.hint.ja}）` : `(${s.hint.en})`;
      return `## ${s.title[headLang]}\n${hint}`;
    })
    .join('\n\n');
  const cls = keys.includes('classify') ? `\n\n${classifyGuide(bodyLang, headLang, vocab)}` : '';
  return `${RULES[bodyLang](answerLang)}${free}${cls}\n\n\`\`\`markdown\n${heads}\n\`\`\``;
}

const esc = (v: string) => v.replace(/"/g, "'");

/** 断片だけの部分。各断片を <fragment> で囲み、境界をはっきりさせる */
export function fragmentsBlock(
  scrapUrl: string,
  frags: Pick<Fragment, 'fieldLabel' | 'text' | 'anchor' | 'permalink' | 'extras'>[],
  lang: Lang,
  labelOf: (label: string) => string = (x) => x,
  max = PROMPT_SOURCE_MAX,
): string {
  const l = L[lang];
  const parts: string[] = [];
  let used = 0;
  let omitted = false;
  frags.forEach((f, i) => {
    if (omitted) return;
    const label = [labelOf(f.fieldLabel), f.anchor].filter(Boolean).join(' / ');
    const meta = [
      ...(f.extras ?? []).map((x) => `${labelOf(x.label)}: ${x.text}`),
      f.permalink && f.permalink !== scrapUrl ? `URL: ${f.permalink}` : '',
    ].filter(Boolean);
    let text = f.text;
    if (used + text.length > max) {
      text = text.slice(0, Math.max(0, max - used));
      omitted = true;
    }
    used += text.length;
    const body = [...meta, ...(meta.length ? [''] : []), text].join('\n').trimEnd();
    parts.push(`<fragment index="${i + 1}" label="${esc(label)}">\n${body}\n</fragment>`);
  });
  if (omitted) parts.push(l.omitted);
  return parts.join('\n\n');
}

/**
 * 資料の部分。全体を <material> で囲む（資料と指示の境界をはっきりさせると、指示の取り違えが減る）
 */
export function sourceBlock(
  scrap: Pick<Scrap, 'title' | 'url' | 'siteName' | 'memo' | 'createdAt'>,
  frags: Pick<Fragment, 'fieldLabel' | 'text' | 'anchor' | 'permalink' | 'extras'>[],
  lang: Lang,
  labelOf: (label: string) => string = (x) => x,
  max = PROMPT_SOURCE_MAX,
): string {
  const l = L[lang];
  const head = [
    `${l.title}: ${scrap.title}`,
    `${l.url}: ${scrap.url}`,
    scrap.siteName ? `${l.site}: ${scrap.siteName}` : '',
    `${l.saved}: ${new Date(scrap.createdAt).toISOString().slice(0, 10)}`,
    scrap.memo.trim() ? `${l.memo}: ${scrap.memo.trim()}` : '',
  ].filter(Boolean);
  const body = fragmentsBlock(scrap.url, frags, lang, labelOf, max);
  return ['<material>', head.join('\n'), '', body, '</material>'].join('\n').replace(/\n{3,}/g, '\n\n');
}

/** 複数の資料を番号付きでまとめる（ノート・まとめてプロンプト）。全体で total 字までを件数で等分する（1件2000字は確保） */
export function materialsBlock(
  items: { scrap: Pick<Scrap, 'title' | 'url' | 'siteName' | 'memo' | 'createdAt'>; frags: Pick<Fragment, 'fieldLabel' | 'text' | 'anchor' | 'permalink' | 'extras'>[] }[],
  lang: Lang,
  labelOf?: (label: string) => string,
  total = PROMPT_SOURCE_MAX * 2,
): string {
  const each = Math.max(2000, Math.floor(total / Math.max(1, items.length)));
  const blocks = items.map((it, i) => sourceBlock(it.scrap, it.frags, lang, labelOf, each).replace(/^<material>/, `<material index="${i + 1}">`));
  return ['<materials>', ...blocks, '</materials>'].join('\n');
}

export function buildPrompt(
  tpl: Pick<ResolvedTemplate, 'body' | 'sections' | 'brief'>,
  scrap: Pick<Scrap, 'title' | 'url' | 'siteName' | 'memo' | 'createdAt' | 'aiExcerpt'>,
  frags: Pick<Fragment, 'fieldLabel' | 'text' | 'anchor' | 'permalink' | 'extras'>[],
  langs: Lang | PromptLangs,
  labelOf?: (label: string) => string,
  sources?: Parameters<typeof materialsBlock>[0], // ノート: 元の項目たち（あれば、これを資料にする）
  vocab?: Vocab, // 分類: 既存の話題・AIが作った種類（使い回させる）
  includeMemo = true,
): string {
  if (!includeMemo) {
    scrap = { ...scrap, memo: '' };
    sources = sources?.map(s => ({ ...s, scrap: { ...s.scrap, memo: '' } }));
  }
  const l = asLangs(langs);
  // 短くした資料: 今のAI要約（あれば）＋本文の先頭
  if (tpl.brief && !sources) {
    const ai = scrap.aiExcerpt ? [{ fieldLabel: 'aiSummary', text: scrap.aiExcerpt }] : [];
    const max = (scrap.aiExcerpt?.length ?? 0) + BRIEF_SOURCE_MAX;
    const short = [...ai, ...frags];
    return renderPrompt(tpl, scrap, l, sourceBlock(scrap, short, l.bodyLang, labelOf, max), fragmentsBlock(scrap.url, short, l.bodyLang, labelOf, max), vocab);
  }
  const source = sources ? materialsBlock(sources, l.bodyLang, labelOf) : sourceBlock(scrap, frags, l.bodyLang, labelOf);
  return renderPrompt(tpl, scrap, l, source, sources ? source : fragmentsBlock(scrap.url, frags, l.bodyLang, labelOf), vocab);
}

function renderPrompt(
  tpl: Pick<ResolvedTemplate, 'body' | 'sections'>,
  scrap: Pick<Scrap, 'title' | 'url' | 'siteName' | 'memo'>,
  l: PromptLangs,
  source: string,
  fragments: string,
  vocab?: Vocab,
): string {
  const vars: Record<string, string> = {
    format: formatBlock(tpl.sections, l, vocab),
    lang: l.answerLang,
    source,
    title: scrap.title,
    url: scrap.url,
    site: scrap.siteName,
    memo: scrap.memo,
    fragments,
  };
  // 未知の {{...}} はそのまま残す
  return tpl.body.replace(/\{\{(\w+)\}\}/g, (m, k: string) => vars[k] ?? m).trim();
}

// ---- 回答の読み取り ----

function norm(s: string): string {
  return s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[（(][^）)]*[）)]/g, '') // 括弧書きの補足を除く
    .replace(/[\s・:：*_`#.。、,]/g, '');
}

const NAME_TO_KEY = new Map<string, SectionKey>();
// 記号のない行は、正式な見出し名と完全に一致するときだけ見出しとみなす（別名は本文中に出やすいため使わない）
const PLAIN_TITLE_TO_KEY = new Map<string, SectionKey>();
for (const s of SECTIONS) {
  for (const n of [s.title.ja, s.title.en, ...s.aliases]) NAME_TO_KEY.set(norm(n), s.key);
  for (const n of [s.title.ja, s.title.en]) PLAIN_TITLE_TO_KEY.set(norm(n), s.key);
}

/** 見出し行なら、その節のキーを返す（#見出し、**太字だけの行**、「見出し：」だけの行） */
export function headingKey(line: string): SectionKey | null {
  const t = line.trim();
  if (!t || t.length > 60) return null;
  let m = t.match(/^#{1,6}\s+(.+?)\s*#*$/);
  let name = m?.[1];
  if (!name) {
    m = t.match(/^\*\*(.+?)\*\*\s*[:：]?$/) ?? t.match(/^(.{1,30}?)\s*[:：]$/);
    name = m?.[1];
  }
  if (!name) return PLAIN_TITLE_TO_KEY.get(norm(t)) ?? null;
  name = name.replace(/^\*\*(.+)\*\*$/, '$1').replace(/^(\d+[.)．、]|[①-⑳]|[-・])\s*/, '');
  return NAME_TO_KEY.get(norm(name)) ?? null;
}

export interface ParsedAnswer {
  sections: AiAnswer['sections'];
  parseStatus: AiAnswer['parseStatus'];
}

/**
 * 貼り付けられた回答を節に分ける。原文は呼び出し側で必ず保存する（ここでは捨てない）。
 * ok: 期待した見出しが全てある / partial: 一部だけ / failed: 1つも見つからない
 */
export function parseAnswer(raw: string, expected: SectionKey[] = ALL_SECTION_KEYS): ParsedAnswer {
  // コードブロックの囲み（```markdown など）だけの行は捨てる
  const lines = raw
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .filter((line) => !/^\s*(```|~~~)[\w-]*\s*$/.test(line));
  const found = new Map<string, string[]>();
  const order: string[] = [];
  let cur = 'intro';
  const push = (key: string, line: string) => {
    if (!found.has(key)) {
      found.set(key, []);
      order.push(key);
    }
    found.get(key)!.push(line);
  };
  for (const line of lines) {
    // 「出力」より後ろは自由形式の成果物なので、見出しとして読まない
    const k = cur === 'output' ? null : headingKey(line);
    if (k) {
      cur = k;
      if (!found.has(k)) {
        found.set(k, []);
        order.push(k);
      }
      continue;
    }
    push(cur, line);
  }
  const sections = order
    .map((key) => ({ key, body: found.get(key)!.join('\n').trim() }))
    .filter((s) => s.body || s.key !== 'intro');
  const known = new Set(sections.map((s) => s.key).filter((k) => k !== 'intro'));
  if (known.size === 0) return { sections: [], parseStatus: 'failed' };
  // 分類は付け足しの情報なので、なくても「一部だけ」にしない（AIが省いたり、古い回答を貼ったりしたとき）
  const complete = expected.filter((k) => k !== 'classify').every((k) => known.has(k));
  return { sections, parseStatus: complete ? 'ok' : 'partial' };
}

/** 見出し行の装飾（#、**、「」、先頭の記号）を外して1行のタイトルにする */
export function cleanTitle(body: string): string {
  const line = body.split('\n').map((l) => l.trim()).find(Boolean) ?? '';
  return line
    .replace(/^#{1,6}\s+/, '')
    .replace(/^[-*・]\s+/, '')
    .replace(/^\*\*(.+)\*\*$/, '$1')
    .replace(/^[「『"“](.+)[」』"”]$/, '$1')
    .trim()
    .slice(0, 200);
}

/** 回答の「見出し」（旧版の「日本語タイトル」も）を1行のタイトルにする */
export function answerHeadline(a: Pick<AiAnswer, 'sections'>): string {
  return cleanTitle(a.sections.find((s) => s.key === 'headline' || s.key === 'jaTitle')?.body ?? '');
}

/**
 * 一覧・詳細の「AI要約」に出す回答。要点（summary）のある最新の回答を優先し、なければ最新の回答。
 * SNS投稿案などを作っても、一覧の要約が置き換わらないようにする。list は新しい順でなくてもよい
 */
export function primaryAnswer<T extends Pick<AiAnswer, 'sections' | 'parseStatus' | 'createdAt'>>(list: T[]): T | undefined {
  // 分類だけの回答（中身の節がない）は一覧の要約にしない
  const ok = list.filter((a) => a.parseStatus !== 'failed' && hasContent(a)).sort((a, b) => b.createdAt - a.createdAt);
  return ok.find((a) => a.sections.some((s) => s.key === 'summary')) ?? ok[0];
}

const META_KEYS = new Set(['headline', 'jaTitle', 'classify', 'intro']);
/** 見出し・分類のほかに中身のある回答か */
export const hasContent = (a: Pick<AiAnswer, 'sections'>): boolean => a.sections.some((s) => !META_KEYS.has(s.key) && s.body.trim());

/** 読み取れた回答のうち最新のもの（ノートの中身として見せる） */
export function latestAnswer<T extends Pick<AiAnswer, 'parseStatus' | 'createdAt'>>(list: T[]): T | undefined {
  return list.filter((a) => a.parseStatus !== 'failed').sort((a, b) => b.createdAt - a.createdAt)[0];
}

/**
 * 回答の本文をMarkdownにする（見出しの行は含めない）。自由形式は「出力」の中身だけ、
 * 見出し方式は各節を level の深さの見出し（## など）で並べる。読み取れなかった回答は原文。
 */
export function answerBodyMarkdown(a: Pick<AiAnswer, 'sections' | 'raw' | 'parseStatus'>, lang: Lang, level = 2): string {
  if (a.parseStatus === 'failed') return a.raw.trim();
  const out = a.sections.find((s) => s.key === 'output');
  if (out) return out.body.trim();
  const h = '#'.repeat(level);
  return a.sections
    .filter((s) => s.key !== 'headline' && s.key !== 'jaTitle' && s.body.trim())
    .map((s) => (s.key === 'intro' ? s.body.trim() : `${h} ${sectionTitle(s.key, lang)}\n\n${s.body.trim()}`))
    .join('\n\n');
}

/**
 * 回答を貼り付けやすいMarkdownにする。自由形式は「出力」の中身だけ、
 * 見出し方式は「# 見出し」に続けて各節を「## 節の名前」で並べる。
 */
export function answerMarkdown(a: Pick<AiAnswer, 'sections' | 'raw' | 'parseStatus'>, lang: Lang): string {
  const body = answerBodyMarkdown(a, lang, 2);
  if (a.parseStatus === 'failed' || a.sections.some((s) => s.key === 'output')) return body;
  const head = answerHeadline(a);
  return [head ? `# ${head}` : '', body].filter(Boolean).join('\n\n');
}

/** 一覧で使う回答の要点。カード（大）で全文に近く見せられるよう長めに持つ（表示側で行数を切る） */
export const AI_EXCERPT_MAX = 600;
export function answerExcerpt(a: Pick<AiAnswer, 'sections' | 'raw'>): string {
  const s =
    a.sections.find((x) => x.key === 'summary') ??
    a.sections.find((x) => x.key !== 'intro' && x.key !== 'headline' && x.key !== 'jaTitle');
  // 箇条書きの記号は外し、行の区切りは「 / 」にして1行に収める
  const body = (s?.body ?? a.raw)
    .split('\n')
    .map((l) => l.trim().replace(/^([-*・•]|\d+[.)])\s*/, ''))
    .filter(Boolean)
    .join(' / ');
  return makeExcerpt(body, AI_EXCERPT_MAX);
}

// ---- AIサービス ----

// tempUrl: 一時チャット（履歴に残らない・過去の会話や記憶の影響を受けにくい）で開くURL。
// Gemini はURLで一時チャットを指定する方法が見つからないため通常のチャットで開く
export const AI_SERVICES: AiServiceCfg[] = [
  { id: 'chatgpt', name: 'ChatGPT', url: 'https://chatgpt.com/', tempUrl: 'https://chatgpt.com/?temporary-chat=true', builtIn: true, autoSend: false, closeOnDone: true, background: false },
  { id: 'claude', name: 'Claude', url: 'https://claude.ai/new', tempUrl: 'https://claude.ai/new?incognito', builtIn: true, autoSend: false, closeOnDone: true },
  { id: 'gemini', name: 'Gemini', url: 'https://gemini.google.com/app', builtIn: true, autoSend: false, closeOnDone: true },
  { id: 'grok', name: 'Grok', url: 'https://grok.com/', tempUrl: 'https://grok.com/c#private', builtIn: true, autoSend: false, closeOnDone: true },
  { id: 'perplexity', name: 'Perplexity', url: 'https://www.perplexity.ai/', builtIn: true, autoSend: false, closeOnDone: true },
];

export type AiServiceId = string;

/** 設定のAIサービス一覧。未設定なら標準のもの。標準のものが消えていれば補う */
export function getServices(list: AiServiceCfg[] | null | undefined): AiServiceCfg[] {
  if (!list) return AI_SERVICES.map((s) => ({ ...s }));
  // 標準のもの（決まった順。保存済みの設定があればそれを使う）→ 自分で追加したもの
  const builtIns = AI_SERVICES.map((d) => ({ ...d, ...(list.find((s) => s.id === d.id) ?? {}) })); // 保存になかった項目（新しく足した一時チャットURLなど）は標準で補う
  return [...builtIns, ...list.filter((s) => !AI_SERVICES.some((d) => d.id === s.id))];
}

/** AIサービスを開くURL。一時チャットを選んでいて、そのサービスが対応していれば一時チャットのURL */
export function serviceUrl(s: Pick<AiServiceCfg, 'url' | 'tempUrl'>, temporary: boolean): string {
  return (temporary && s.tempUrl) || s.url;
}
