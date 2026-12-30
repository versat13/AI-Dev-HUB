# ScrapAI 引き継ぎ（2026-12-30）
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

## 現在の状態（v1.3.16）
- 型検査、単体208件、Chromium通し254件、Google Chrome 159のポップアップから模擬AI回答の再検索まで通過。ツールバー操作によるactiveTab付与と実AIは未確認。
- 保存から「整理」「AIに聞く」へ直接移動。検索は話題、種類、全半角の違いに対応し、メモや本文、回答などの該当部分を表示。個別AI完了後は「回答を見る」で開く。
- AIへのメモ添付は個別・一括・ノートとも既定でオフ。書き出しは従来どおり別設定。Chromeでの一連の操作は npm run test:chrome で再現できる（専用プロファイル、ローカル模擬AI）。
- 以下は v1.3.15 までの変更。
- UX改修（3617239 ベース）。保存対象と結果を明示し、一覧のAI送信と表示を区別。ポップアップとサイドパネルで詳細から戻る際に一覧を維持。管理画面は表示設定を折りたたみ、選択時だけ一括編集を表示。ページ選択は他ページを維持。幅1100px以下は一覧と詳細を切り替える。
- AIの完了と8秒ごとの定期連絡が重なると処理中に戻る競合を修正。背景処理で状態更新を直列化し、古いタブからの定期連絡を除外。回帰テストは ai-batch.test.ts。
- 詳細を本文・整理・AIに分割。種類1つと話題複数。既存のカテゴリIDを話題として使う。AIは話題未設定なら既存名を再利用し、新規は採用待ち。AIが付けた種類を固定できる。
- 一覧では送信前に内容を確認。詳細でGemini APIを使う場合も確認した文面をそのまま渡す。タブ切替時は資料の除外・回答の下書きを保つ。実サービスでの確認は未実施。
- v1.3.15はWindowsで型チェック、単体204件、Chromiumの通し確認7本254件が通過。最後のCSS調整後は再ビルドし、サンプル記事で表示・メモ・話題の再読込を確認。配布物は release/ScrapAI。
- P0〜P6 完了（ストア申請の素材を除く）。ユニットテスト202件・e2e全通過（v1.3.14、Linux の Chrome for Testing、7本で242件）。
- AI連携：AIボタン（裏タブで入力・送信・回答取り込み）、Gemini API直接呼び出し（キーは storage.local、既定モデル gemini-3.8）、標準サービス ChatGPT/Claude/Gemini/Grok/Perplexity。
- 前版：v1.3.14 分類（2回目）と見た目の整理。カテゴリの統合（`db.mergeCategory`、カテゴリ画面の「統合…」）、AIが作った種類の名前の変更・統合・外す（`classify-db.renameGenre`・`customGenres`、カテゴリ画面の下）、AIの話題案を詳細に点線のチップで出し押すと付ける（`pendingTopics`・`addTopic`）、「分類だけ」レシピ（`builtin-classify`、`brief`：タイトル・AI要約・本文の先頭1500字だけ渡す。中身の節がない回答は `hasContent` で一覧の要約にしない）、カテゴリで絞ると「この話題でノートを作る」（表示中を全選択し、AIメニューを「まとめてノート」で開く）。見た目：AIの印は1行に1つ（✦ の要約の行。タイトルの「AI」印は一覧から外し、件数は原文の表示のときだけ）、種類は箱にせず出典の横に文字で、サイドバーの「種類」「カテゴリ」は畳める・件数順・8件を超えたら「ほか N件」（種類なしは常に出す）、✦ のAI印はサイドバーでは出さない（カテゴリ画面だけ）、詳細のカテゴリは7個以上なら付いているものだけ並べ「＋カテゴリ」で絞り込んで選ぶ、種類は文字の選択欄。
- 以前：v1.3.13 分類（1回目、`lib/classify.ts`・`classify-db.ts`）、v1.3.12 ノート（`lib/notes.ts`、`kind: 'note'`）、v1.3.11 一括AI（`lib/ai-batch.ts`）、v1.3.10 書き出し（`lib/markdown.ts`）、v1.3.9 レシピ化と保存文字数 20000。詳細は PROGRESS.md。

## 次にやること（優先順）
1. 実機確認の結果を受けた修正：実際のAIサイトでの自動入力・取り込み（「作る」「まとめる」の `## 出力` 形式、分類の2行、一括AI、ノートの長い資料）、話題が増えすぎないか、フォルダへの書き出し、同期フォルダ、Gemini APIキー。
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
