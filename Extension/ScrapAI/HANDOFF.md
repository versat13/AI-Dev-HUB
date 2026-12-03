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

## 現在の状態（v1.3.12）
- P0〜P6 完了（ストア申請の素材を除く）。ユニットテスト190件・e2e全通過（v1.3.12、Linux の Chrome for Testing、7本で240件）。
- AI連携：AIボタン（裏タブで入力・送信・回答取り込み）、Gemini API直接呼び出し（キーは storage.local、既定モデル gemini-3.8）、標準サービス ChatGPT/Claude/Gemini/Grok/Perplexity。
- 直近：v1.3.12 ノート（改善計画 C）。`Scrap.kind = 'note'`＋`sourceIds`（url は空、normalizedUrl は `note:<id>`、DB の版は変えない）。`lib/notes.ts`（`createNote`・`noteSources`：元の項目の断片を都度読む、削除済みは除く、入れ子のノートは展開）。プロンプトは `buildPrompt` の `sources` → `materialsBlock`（`<materials>` に番号付き）。まとめるレシピ `COMBINE_TEMPLATES`（ダイジェスト・比較表・共通点と相違点・調査ノート・週報、自由形式で出典を [n]）。1件用の選択肢では `forSingle` で除く。ノートの回答は形式・設定にかかわらず見出しをタイトルに、一覧は最新の回答（`latestAnswer`）。背景 `ai-note`（ノートを作って `handleAiRun`）。UI：一括バー「AI」に「1件ずつ／まとめてノート」、詳細はノートタブ（結果と元の項目へのリンク）、一覧は「ノート N件から」。操作バーは狭いと文字を隠す（container query）。
- 以前：v1.3.11 一括AI（`lib/ai-batch.ts`）、v1.3.10 書き出し（`lib/markdown.ts`）、v1.3.9 レシピ化と保存文字数 20000。詳細は PROGRESS.md。

## 次にやること（優先順）
改善計画（2026-12-03 合意、AIで二次加工しやすくする）は A→D→B→C の全段階を完了。
1. 実機確認の結果を受けた修正：実際のAIサイトでの自動入力・取り込み（「作る」「まとめる」の `## 出力` 形式、一括AI、ノートの長い資料）、フォルダへの書き出し、同期フォルダ、Gemini APIキー。
2. ストア申請の素材（STORE.md参照。新機能の説明も追加する）。

## 注意・落とし穴
- Gemini APIの「AQ.」形式キーは実キーで未確認（RESTで拒否される報告あり）。Grok/Perplexityの自動検出も実サイト未確認。
- activeTab はアイコンをクリックしたタブにだけ付与される → サイドパネルには保存ボタンを置けない。
- IndexedDBは boolean/null をインデックスできない → pinned/archived はメモリ内フィルタ。
- 抽出テキストは必ずプレーンテキストで表示（HTMLとして解釈しない）。
- ロケールのキーは `[A-Za-z0-9_@]` のみ（ハイフン不可、locales.test.tsで検査）。文言に `*/` を書かない（WXTの型定義が壊れる）。
- ノート（`kind: 'note'`）は url・domain が空。url を前提にする処理（リンク・ファビコン・ドメイン絞り込み）を足すときは除外する。
- 見出しの別名に「タイトル」「title」のような汎用語を足さない（本文中の行を見出しと誤認する）。
- 組み込みプロファイルのセレクタはサイト変更で合わなくなる（汎用抽出に自動で切替）。「次から自動で撮る」を選ぶと組み込みが「編集済み」になり更新が当たらない。
- 拡張機能の名前を変えると拡張機能IDが変わり、IndexedDBのデータは引き継がれない。
- 設定の入力欄は確定時保存の `CommitInput`（再描画で入力が消えないように）。
- e2eは `wxt build` し直してから実行する（古いdistで通ったように見える）。クラッシュしてもgrepで0件に見えるので `passed` 行まで確認。各mjsの先頭で初回サンプルを消す。snapshot.mjs は複製に `<all_urls>` を足している。

## 未確認（主なもの。全件は PROGRESS.md）
- 実際のAIサイトでの裏タブ送信・回答取り込み、実機のクリップボード、Gemini APIの実呼び出し。
- 実機のactiveTab付与・sidePanel.open、右クリックメニュー、ショートカットキー、GitHubの既定セレクタ。
- e2e（Windows）：パスを `fileURLToPath` に直し、利用者のターミナルで動く（v1.3.8で全通過）。クラウドのセッションでは `/usr/bin/google-chrome`（Chrome for Testing）を使えば動く：各 mjs の `channel: 'chromium'` を `executablePath: '/usr/bin/google-chrome'` に置き換えた一時コピー（e2e/ 内）で実行し、終わったら消す。
- v1.3.9 のレシピ（作る）の結果を実際のAIが「## 出力」の形で返すかは未確認。v1.3.10 のフォルダへの書き出し（showDirectoryPicker）は e2e で確認できない（書き込みの規則はユニットテストで確認）。v1.3.11 の一括AIは実際のAIサイトで未確認（ChatGPT は既定で手前に開くので、一括中は毎回タブが前に出る）。

## 作品ルール
### 配布（GitHub）
- ZIPは作らない。ビルド済み拡張を `Extension/ScrapAI/release/ScrapAI/` にcommitして渡す（フォルダ名は変えない。常に最新版を上書き）。
- 手順：`npx wxt build` → `release/ScrapAI` を `dist/chrome-mv3` で置き換え → HANDOFF/log更新 → commit・push。
- 納品の報告は1行：`https://github.com/versat13/AI-Dev-HUB/tree/main/Extension/ScrapAI/release/ScrapAI`（vX.Y.Z）。ユーザーはpullしてChromeで「再読み込み」する。
- バージョンはリリースごとに PATCH を +1（MAJOR/MINORは指示時のみ）。`wxt.config.ts`・`package.json`・`release/ScrapAI/manifest.json` の version を一致させる。
### 進め方
- コードを書く前に方針を示し、許可を得る。完了後は指示があるまで次の作業に進まない。
- 応答は日本語・簡潔・結論から。
