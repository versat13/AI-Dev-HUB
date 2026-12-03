# ScrapAI 引き継ぎ（2026-10-18）
種別：extension（Chrome MV3）。版ごとの詳細・未確認の全件は `PROGRESS.md`。

## 目的と方針
ページ・X投稿・GitHubなどをローカルに保存し、後で思い出す／AIに解説させる。
- Chrome Sync不使用。データは全てIndexedDB（端末内）。移行はJSONエクスポート/インポート、PC間は同期フォルダ。
- 保存はボタンを押したときだけ。保存時にAIへ問い合わせない。
- 権限は activeTab / scripting / storage / unlimitedStorage / sidePanel のみ。host_permissions は宣言しない（AIサービス等は optional_host_permissions で都度要求）。

## 環境（コマンドは `Extension/ScrapAI/` で実行）
- WXT 0.21 + Preact + TypeScript(strict) + Dexie 4 + @mozilla/readability + Vitest。
- 準備：`npm install`。確認：`npx tsc --noEmit` / `npx vitest run` / `npx wxt build`（出力 dist/chrome-mv3）/ `npm run test:e2e`。
- ビルドは `wxt.config.ts` の hook で host_permissions を削除している（消さないこと）。
- e2e：`e2e/*.mjs`（Playwright+Chromium、localhost用host_permissionsを足した複製で実行）。ai.mjsはclipboardを代役に差し替え。
- Webプレビュー（AI Studio用）：リポジトリ直下で `npm run dev`（ポート3000）。`src/lib/browser-shim.ts` が chrome API を代役する。拡張のビルドには含まれない。

## 現在の状態（v1.3.9）
- P0〜P6 完了（ストア申請の素材を除く）。ユニットテスト171件・e2e全通過（v1.3.9、Linux の Chrome for Testing、7本で226件）。
- AI連携：AIボタン（裏タブで入力・送信・回答取り込み）、Gemini API直接呼び出し（キーは storage.local、既定モデル gemini-3.8）、標準サービス ChatGPT/Claude/Gemini/Grok/Perplexity。
- 直近：v1.3.9 「レシピ」化（改善計画 A）。プロンプトを「読み解く」（見出し方式）と「作る」（自由形式＝`## 見出し`＋`## 出力`、`FREE_SECTION_KEYS`）に分類。組み込みに 全文翻訳・一行要約・タグ提案・Q&Aカード・SNS投稿案・記事の構成案・ToDo抽出 を追加。自作は `PromptTemplate.sections` で見出しを選ぶか自由形式（未指定は標準の見出し）。「出力」より後ろは見出しとして読まない。自由形式の回答はタイトルを置き換えず、一覧・詳細の「AI要約」は要点のある最新の回答（`primaryAnswer`）。回答カードに「結果をコピー」（`answerMarkdown`）とレシピ名、回答をレシピで絞るチップ。保存文字数の既定 1000→20000（保存済みの1000は読み込み時に置き換え）、プロンプトの資料上限 30000→60000、組み込みプロファイルの本文上限も引き上げ（BUILTIN_VERSION 4）。

## 次にやること（優先順）
改善計画（2026-12-03 合意）：スクラップをAIで二次加工しやすくする。A→D→B→C の順に1段階ずつリリース。
1. D 書き出し・コピー：1件/複数件を「Markdownでコピー」（含める内容を選ぶ：タイトル・URL・メモ・どのレシピの結果・本文）、Obsidian向けfrontmatter付き .md 書き出し、複数件をまとめたプロンプトのコピー。`answerMarkdown` を使い回す。
2. B 一括AI：一括バーに「AI」。選んだ複数件に同じレシピを順に実行（Gemini APIは連続、タブ方式は1件ずつ順番待ち、進み具合を表示）。
3. C ノート：選んだ複数件を1つの資料にしてAIへ（ダイジェスト・比較表・共通点と相違点・調査ノート・週報）。結果を新しい種類の項目「ノート」として保存し、元スクラップへのリンクを持つ。ノートもまた加工・書き出しできる。
4. 実機確認の結果を受けた修正（実際のAIサイトでの自動入力・取り込み、同期フォルダ、Gemini APIキー）。ストア申請の素材（STORE.md参照）。

## 注意・落とし穴
- Gemini APIの「AQ.」形式キーは実キーで未確認（RESTで拒否される報告あり）。Grok/Perplexityの自動検出も実サイト未確認。
- activeTab はアイコンをクリックしたタブにだけ付与される → サイドパネルには保存ボタンを置けない。
- IndexedDBは boolean/null をインデックスできない → pinned/archived はメモリ内フィルタ。
- 抽出テキストは必ずプレーンテキストで表示（HTMLとして解釈しない）。
- ロケールのキーは `[A-Za-z0-9_@]` のみ（ハイフン不可、locales.test.tsで検査）。文言に `*/` を書かない（WXTの型定義が壊れる）。
- 見出しの別名に「タイトル」「title」のような汎用語を足さない（本文中の行を見出しと誤認する）。
- 組み込みプロファイルのセレクタはサイト変更で合わなくなる（汎用抽出に自動で切替）。「次から自動で撮る」を選ぶと組み込みが「編集済み」になり更新が当たらない。
- 拡張機能の名前を変えると拡張機能IDが変わり、IndexedDBのデータは引き継がれない。
- 設定の入力欄は確定時保存の `CommitInput`（再描画で入力が消えないように）。
- e2eは `wxt build` し直してから実行する（古いdistで通ったように見える）。クラッシュしてもgrepで0件に見えるので `passed` 行まで確認。各mjsの先頭で初回サンプルを消す。snapshot.mjs は複製に `<all_urls>` を足している。

## 未確認（主なもの。全件は PROGRESS.md）
- 実際のAIサイトでの裏タブ送信・回答取り込み、実機のクリップボード、Gemini APIの実呼び出し。
- 実機のactiveTab付与・sidePanel.open、右クリックメニュー、ショートカットキー、GitHubの既定セレクタ。
- e2e（Windows）：パスを `fileURLToPath` に直し、利用者のターミナルで動く（v1.3.8で全通過）。クラウドのセッションでは `/usr/bin/google-chrome`（Chrome for Testing）を使えば動く：各 mjs の `channel: 'chromium'` を `executablePath: '/usr/bin/google-chrome'` に置き換えた一時コピー（e2e/ 内）で実行し、終わったら消す。
- v1.3.9 のレシピ（作る）の結果を実際のAIが「## 出力」の形で返すかは未確認。

## 作品ルール
### 配布（GitHub）
- ZIPは作らない。ビルド済み拡張を `Extension/ScrapAI/release/ScrapAI/` にcommitして渡す（フォルダ名は変えない。常に最新版を上書き）。
- 手順：`npx wxt build` → `release/ScrapAI` を `dist/chrome-mv3` で置き換え → HANDOFF/log更新 → commit・push。
- 納品の報告は1行：`https://github.com/versat13/AI-Dev-HUB/tree/main/Extension/ScrapAI/release/ScrapAI`（vX.Y.Z）。ユーザーはpullしてChromeで「再読み込み」する。
- バージョンはリリースごとに PATCH を +1（MAJOR/MINORは指示時のみ）。`wxt.config.ts`・`package.json`・`release/ScrapAI/manifest.json` の version を一致させる。
### 進め方
- コードを書く前に方針を示し、許可を得る。完了後は指示があるまで次の作業に進まない。
- 応答は日本語・簡潔・結論から。
