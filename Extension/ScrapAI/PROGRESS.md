## v1.3.22　503時のモデル切替（2027-01-01）

生成テストと通常生成で503のとき、一覧から別の安定版Flash系を優先し1回再試行。長いRetry-Afterは再送しない。実応答モデルを記録。型・ビルド・単体223件通過。実機・実API未検証。

## v1.3.21　資料検索と生成失敗からの復帰（2027-01-01）

- スクラップブックのAPI失敗時にモデル一覧から代替を選択、またはWeb版へ移動。選択のみで送信しない。既定設定は変更しない。503で待機時間指定がない場合は5〜8秒後に同一モデルに1回のみ再試行。応答本文の読み取り失敗も分類。
- 節約モードの上限は資料本文合計6,000字。通常は16,000字。資料ごとの送信上限を回答と一緒に保存して照合。文字数はトークン数と異なる。末尾の訂正は抜粋で欠落し得る。
- 出典本文・URLの検索、候補の複数語検索、引用数表示と小見出し、空のページでの案採用と完成。引用番号の検査は内容の正確さを保証しない。
- 型検査、ビルド、単体221件。実API・Chromeの確認は今回行わず。503改善の実測なし。

## v1.3.19–1.3.20　Chromeでの自動送信と取り込み（2026-12-31）

- 展開版のファイルを更新したら chrome://extensions で再読み込みし、登録版を確認する。今回、管理画面更新後も旧版の登録が残っていた。
- 1.3.19で複数段落の二重入力を修正。送信確認ボタンを表示範囲に移し、送信先変更で前のエラーを消す。Gemini Webでサンプル3件の送信と取り込みに成功。ChatGPTでは入力の重複は消えたが送信が止まった。
- 1.3.20でChatGPTの初期化を待ち、現在の入力欄を再取得して全文を照合。自動送信・自動回収を実機で確認。二度押しはしない。同じページに両案を保持。Gemini案は資料外の不明点を末尾に追加。ChatGPT案は5秒の例を一般化せず6か所の引用先も一致。本文へ追記後、外部送信に関する表現を通常保存に限定し、完成・再読込・原文リンク・一覧からの再表示を確認。
- 設定済みgemini-3.8-flashは短文生成でOKとHTTP 503の両方を確認。1.3.20では3件の要約が503、その後同じ設定で短文生成成功。混雑が解消した後の要約成功は未確認。
- 型検査・217テスト成功。隔離環境でサンプル表示待ちのタイムアウトが2回発生。通常環境の一時プロファイルでChrome 159のe2e/chrome.mjsは全通過。

## v1.3.18　生成エラーと出典照合（2026-12-31）

- [Googleのモデル仕様](https://ai.google.dev/gemini-api/docs/models/gemini-3.8-flash)に合わせ、旧既定の gemini-3.8 を gemini-3.8-flash に補正。既に正しいモデルを選んでいる場合は維持。モデル一覧の取得と短い文章の生成を切り分ける。キーをURLに含める再送とAPIの任意のエラー本文の転記を廃止。
- [トラブルシューティング](https://ai.google.dev/gemini-api/docs/troubleshooting)を参照。生成で503が返った場合のみ短い待機後に1回再試行する。Retry-Afterが10秒超の場合は自動再試行なし。タイムアウト・認証エラー・利用枠超過も自動再試行なし。思考パートと中断応答を完成本文に混ぜない。
- 架空の観測速報、訂正、意識調査をChromeのChatGPTとGeminiで比較。両者とも数値と訂正を反映。繰り返し、母数の省略、過剰な出典を抑えるようプロンプトを変更。Webの実回答はテキストとして再入力し、専用プロファイルの手動貼り付け経路を検証。回答時の資料番号を保持し、送っていない番号・削除された番号・番号のない行を警告。主張内容の正誤は人が照合する。
- 型検査・単体215件・専用Chrome 159で保存、検索、模擬429→503→成功、実回答の貼り付け、編集、3件の出典照合、完成とHTML出力を確認。
- AI Studioの利用者情報やキー、実トラフィックの数値は記録しない。Chrome用試験は合成データと模擬API。実キーでの成功は未確認。

## v1.3.17　スクラップブック（2026-12-30）

- 保存一覧の「ページにまとめる」、ホーム、振り返りから、1件でもAIなしでも作成。新規と既存ページを選択。期間・話題・未収録、下書き、本文検索に対応。ノートは元のデータを保ったままコピー。
- 資料名・URL・本文の控えを追加時に固定。引用と参考資料は番号でつなぎ、資料の削除後も本文を保持。見出し・引用・箇条書き・チェック項目の簡易記法、Markdownコピー、閲覧時のHTML保存。控えの全文や未採用案をHTMLに含めない。
- AIは要約・構成・比較・共通点・時系列・矛盾点・次の行動・追記の8種類。送信前に資料・送信先・文面・省略を確認。AI案を選択して追記でき、本文と題は手動で保つ。コピーと貼り付けも可能。
- [Gemini Notebookの資料選択とノート](https://support.google.com/gemininotebook/answer/16262519?hl=en)、[Readwiseの処理範囲](https://docs.readwise.io/reader/guides/ghostreader/custom-prompts)、[Chromeのワーカーの寿命](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle)を参照。処理状況は storage.session、回答・本文は IndexedDB。外部サービスの送信成功を画面だけで保証できないため自動の再クリックを廃止。
- 型検査、単体212件、Chromium 7本254件。送信変更後にbridge 30件を再実行。Google Chrome 159で入力欄が遅れて消える模擬サイト、既存回答の除外、タブ終了と再試行、部分採用、手動追記、完成・検索・出典ジャンプ・HTML保存を確認。実AIと実キーは未検証。

## v1.3.16　Chromeで保存から再検索まで検証（2026-12-30）

- 保存直後に「整理」と「AIに聞く」を追加。ポップアップやサイドパネルで個別依頼を完了したら「回答を見る」で該当記事のAIタブへ移動。
- 以前は確定した話題と種類が検索対象外だった。日英の種類名・話題を対象に加え、全角と半角を正規化。メモ・元タイトル・本文・回答の一致箇所を抜粋して強調。
- AIに渡すメモは既定でオフ。個別依頼・一括依頼・ノート作成で選択できる。送信済みの回答や保存済みのメモは変更しない。
- Google Chrome とローカルの模擬AIを使う一連の検証を e2e/chrome.mjs に追加。テスト用のループバック権限は配布物に含めない。

## v1.3.15　保存・検索・詳細とAI連携の再設計（2026-12-30）

- 保存結果を確認しやすくし、一覧へ戻るときの検索・位置を保持。選択中に限って編集操作を表示し、ページ単位の選択と全解除を区別。
- 詳細の最初の画面を本文に統一。評価・分類・メモは整理に集約。話題なしの項目をサイドバーから抽出。分類済みの資料を移行する必要はない。
- 以前は一度のAI回答で新しい話題が自動的に増えた。新規は候補として保ち、利用者が選んだ時だけ作成する。既存の話題は表記ゆれを吸収して照合する。
- 一覧からの個別依頼は確認後に送信する。詳細の依頼はサービスごとに送信・入力・コピーを区別。既存の回答を優先し手動貼り付けを折りたたむ。一括AIは従来の専用手順を使う。
- Gemini APIで詳細の除外が反映されない問題と、定期通知で完了状態が戻る競合を修正。確認済みの文面をそのまま使い、ジョブ更新を直列化。

# ScrapAI 進捗メモ
- v1.0.0：P0+P1（保存・抽出・重複検出）
- v1.0.1：P2（一覧・検索・絞り込み・カテゴリ・アーカイブ・サイドパネル・管理タブ）。P1の取り消しバグ修正
- v1.0.2：P3（サイト別プロファイル、ピッカー）。実ページ（ふたば・X）のDOMを見本に既定セレクタを決定
- v1.0.3：名称を ScrapNest → ScrapAI に変更（内部のDB名も scrapai）。機能変更なし
- テスト見本：`src/lib/__fixtures__/`（ふたば・Xの実ページ由来を最小化したもの）
- 2026-10-17：AI Studio用Webプレビュー（リポジトリ直下のVite＋`src/lib/browser-shim.ts`）を追加（Gemini 3.8）。拡張のビルドには影響なし

## 版ごとの詳細（2026-10-18 旧HANDOFF.mdから移動）
- v1.3.14（2026-12-03）：分類（2回目）と見た目の整理（frontend-design スキルの「構造は情報を運ぶ」「飾りを1つ外す」に沿って、既存の紙＋紺インク＋AIは黄の方針は変えずに整理）。機能：`db.mergeCategory`（付け替え・重なりは1つに・元は tombstone）、`classify-db.customGenres/renameGenre`（決まった7つの名前にすれば統合、空なら外す、genreBy は保つ）・`addTopic`・`pendingTopics`、`ai.ts` の `builtin-classify`（`BuiltinTemplate.brief`、`BRIEF_SOURCE_MAX` 1500、AI要約を `aiSummary` の断片として添える、`buildPrompt` を `renderPrompt` に分けた）、`hasContent`（見出し・分類だけの回答は `primaryAnswer` で除く）。UI：管理画面 `SideGroup`（畳む状態は localStorage、件数順、limit 8、`keep`）、カテゴリ画面に「統合…」と `GenreManager`、詳細の話題案 `.suggest-chip`、カテゴリが7個以上なら付いているものだけ＋「＋カテゴリ」の入力で絞り込み（`.cat-pick`）、`GenreSelect` は文字の選択欄（`field-sizing: content`）、一覧の行から `.ai-badge` と（AI要約の表示のときの）件数を外し、種類は `.genre-text` で出典の横に。「この話題でノートを作る」：`Popover.openSignal`→`BulkAiMenu.initialMode='note'`（手で開いたときは1件ずつ）。e2e ai.mjs：AIの印と件数の確認を新しい見た目に合わせた。
- v1.3.13（2026-12-03）：分類（1回目）。方針（利用者と合意）：種類＝どう使う記事か（決まった7つ＋当てはまらなければAIが名前を作る＝料理レシピなどAI以外の使い方にも対応）、話題＝何についてか（AIが作り、既存を優先して使い回す）。要約と同じ1回の呼び出しで答えさせる（二度手間にしない）。`classify.ts`（`GENRES`・`GENRE_NAMES`・`matchGenre`・`parseClassify`・`classifyGuide`・`genreLabel`）、`classify-db.ts`（`loadVocab`・`applyClassify`・`setGenre`）。`ai.ts`：節 `classify`、組み込み「読み解く」5種（翻訳以外）と `ALL_SECTION_KEYS` の末尾に追加、`formatBlock(keys, langs, vocab)`・`buildPrompt(..., vocab)`、`parseAnswer` は classify がなくても ok。`addAiAnswer` が保存後に `applyClassify`。型：`Scrap.genre/genreBy/aiTopics`、`Category.ai`。`query.ts`：`ListParams.genre`・`GENRE_NONE`。UI：管理画面左「種類」（決まった7つ→AIが作った種類→種類なし）、カテゴリのAI印、`ActiveFilters` に種類、一覧のタイトル前に `.genre-tag`（AIが付けたものは点線）、詳細の `GenreSelect`。テスト：classify.test.ts 9件、e2e bridge.mjs に1件（モックAIの回答に Classification を追加）。
- v1.3.12（2026-12-03）：改善計画 C ノート。型 `Scrap.kind?: 'note'`・`sourceIds?`。`lib/notes.ts`（`isNote`・`createNote`・`noteSources`）。`ai.ts`：`RecipeGroup` に 'combine'、`COMBINE_TEMPLATES` 5種（builtin-digest/compare/common/research/weekly）、`materialsBlock`（全体で `PROMPT_SOURCE_MAX*2` を件数で等分、1件2000字以上。`markdown.multiSourcePrompt` もこれを使う）、`buildPrompt(..., sources)`、`latestAnswer`。`ai-run.promptFor` はノートなら `noteSources`。`ai-db`：ノートは回答の見出しを必ずタイトルに（`aiApplyHeadline`・自由形式に関係なく）、`refreshCount` は最新の回答。`markdown`：ノートはプロパティ `type: "note"`、url なし、「## 元の項目」に番号付きリンク。背景メッセージ `ai-note`。UI：`TemplateSelect` に `forSingle`・グループ「まとめる（ノート）」、`BulkAiMenu` に「1件ずつ／まとめてノート」（2件以上、作ったノートを詳細で開く）、`AiPanel` はノートで元の項目を資料にし全レシピを選べる、`DetailView` のノートタブ（`NoteBody`：最新の結果・結果をコピー・元の項目へのリンク、削除済みは表示だけ）、`ScrapRow` の「ノート N件から」（原文表示でもAIの結果を出す）、プロンプト画面に「まとめる」の組み込み。操作バー：`container-type: inline-size`、860px以下で文字を隠す、560px以下で「全選択／解除」の短い言葉（aria-label は元のまま）。テスト：notes.test.ts 5件、e2e bridge.mjs に4件。
- v1.3.11（2026-12-03）：改善計画 B 一括AI。`lib/ai-batch.ts`（`Batch`：queue/current/total/done/failed/skipped/failures/stopped/finishedAt。`startBatch`・`batchItemEnded`・`stopBatch`・`clearBatch`・`pickTargets`・`stalledJob`。読み書きは `locked` で直列化し、実行はロックの外で始める）。背景：メッセージ `ai-batch`/`ai-batch-stop`/`ai-batch-clear`、完了・失敗はすべて `endJob` 経由、`watchStall`（20秒ごと）、`tabs.onRemoved`（実行中タブを閉じたら 'closed'）。`handleAiJob` は一括中の失敗でタブを手前に出さない。`ai-run.ts`：`JobState` に 'queued'、`clearJobs`・`getJobs`。`ai-run-ui.ts`：`ensureAiAccess` を切り出し、`startAiBatch`（許可・Gemini キーの確認）。UI：`ui/BulkAi.tsx`（`BulkAiMenu`・`BatchStatus`・`useAiBatch`）、カードの「待機中」、アイコン spark。テスト：ai-batch.test.ts 6件（`wxt/browser` を vi.mock）、e2e bridge.mjs に7件（モックAIで2件を順に実行・飛ばす）。
- v1.3.10（2026-12-03）：改善計画 D 書き出し。`lib/markdown.ts`：1件のMarkdown（プロパティ title/url/site/saved/tags=カテゴリ名/rating/scrapai_id → `# タイトル` → 出典 → `> メモ` → `## AI: レシピ名`（見出しは太字、節は ###、`answerBodyMarkdown`）→ `## 本文`（断片が複数なら `### 項目名 / 番号`、添え書きとURL））。複数件は `---` でつなぎプロパティなし。`multiSourcePrompt`：`<materials>` に `<material index="n">`、最後の行「上のN件の資料をもとに、」。`writeMdFiles`：同名で別内容のファイルは消さず「 (2)」。フォルダへは常にプロパティ付き。`mdFileBase` は使えない文字を空白に・80字。UI：一括バー「書き出し」（含める内容のチェックとAIの結果の3択はメニュー内、設定 `mdExport` に保存、結果は `.bulk-note` に6秒）、詳細「…」に「Markdownでコピー」。メニューの高さ上限を `min(75vh, 560px)` に。e2e ai.mjs に3件追加。
- v1.3.9（2026-12-03）：改善計画 A「レシピ」化と保存文字数の引き上げ。`BuiltinTemplate.group`（understand/create）、`ResolvedTemplate.group`（custom も）、選択肢は `ui/TemplateSelect.tsx` の optgroup。新しい節 `output`（自由形式。`parseAnswer` はこの後ろを見出しとして読まない、`formatBlock` は「### 以下を使う」注意を足す）。組み込み追加：builtin-translate（v1.0.10で外した翻訳を同じIDで復活、見出し＋日本語訳）、builtin-oneline/tags/qa/post/outline/todo（自由形式）。自作 `PromptTemplate.sections?`（`templateSections()`、未指定は標準の見出し）、編集画面に「回答の形」。`primaryAnswer()`：一覧の aiExcerpt/aiHeadline と詳細の「AI要約」枠は要点（summary）のある最新の回答を優先。自由形式の回答は `applyToScrap` でもタイトルを置き換えない。回答カードに「結果をコピー」（`answerMarkdown()`：自由形式は出力だけ、見出し方式は `# 見出し`＋`## 節`）、レシピ名、回答の絞り込みチップ。保存文字数の既定 1000→20000（`getSettings` で保存済みの1000を置き換え）、`PROMPT_SOURCE_MAX` 30000→60000、組み込みの本文上限（記事型 8000→20000、Wikipedia 6000→20000、GitHub README 3000→20000・Issue 3000→10000、Stack Overflow 4000→10000、BUILTIN_VERSION 4）。e2e ai.mjs の名前欄セレクタを `.tpl-editor input.tpl-name` に。
- v1.3.8：保存は http/https/file のページだけ（新しいChromeは自分の拡張ページのURLも返し、「__MSG_actionTitle__」の項目ができていた）。翻訳が使える環境ではコンパクト表示の全行に翻訳ボタン幅の空き枠 `.row-tr-slot` を置き、下段の位置をそろえる（カード表示では出さない）。
- v1.3.7：カード表示で下段（出典・状態・星・カテゴリ）がはみ出していたのを修正（`.rows.grid` のときだけ折り返す。コンパクト表示は従来どおり位置をそろえる）。AIボタンの送り先名「Gemini API（タブを開かない）」→「Gemini API」。
- v1.3.6：回答の予備探索は100字以上のものだけ採用（Grokの考え中「Grok 10s 作業しました」を回答として取り込んでいた）。Grokの回答は pre のコードブロック（`data-testid=assistant-message` 内）。
- v1.3.5：Grok対応（一時チャットは `https://grok.com/c#private`、送信ボタン `chat-submit`、回答 `.response-content-markdown`）。送信確認の比較を空白そろえに変更（段落ごとに空行が入る入力欄で「送信済み」と誤判定していた）。回答の取り込みは実機未確認。
- v1.3.4：Gemini設定に「一覧を取得」（ListModels、generateContent対応のみ候補に出す。実キーでは未確認）。
- v1.3.3：Geminiの既定モデルを gemini-3.8 に（旧既定 gemini-2.5-flash は読み込み時に置き換え）。並び順は「項目（保存日/更新日/評価/タイトル/ドメイン）＋昇降順ボタン」（`SortKey` = `field-asc|desc`）。管理タブのツールバーは 列（選択式・カード時のみ）→表示切替（コンパクト/カード/カード大）、画像ボタンは常に表示（AI要約/原文の左）。一括バーは折り返さない。AIサービスの並びは 標準（ChatGPT・Claude・Gemini・Grok・Perplexity）→Gemini API→自作（`getServices`が標準を決まった順に並べる）。Gemini APIキーは前後の空白を除き、ヘッダーで拒否されたら `?key=` で1回やり直す。キー欄に「AIza… / AQ.…」の案内、空白混じり・短すぎは赤字で注意。
- P0〜P6 完了（ストア申請の素材を除く）。ユニットテスト162件、e2e（ui/profiles/ai/data/snapshot/sync/bridge）全通過。`npm run test:e2e`で一括実行。
- P1：保存（URL+タイトルを先に確定、抽出失敗でも残る）、重複検出、範囲選択の断片追加、取り消し。
- P2：ポップアップ=一覧+「このページをスクラップ」ボタン。サイドパネル=一覧+詳細（保存ボタンなし）。管理タブ=一覧/詳細/絞り込み/一括操作/カテゴリ/設定。
- P4：AIテンプレート（組み込み3種+自作）、プロンプトをコピー/ChatGPT・Claude・Geminiを開く（自動入力・送信なし）、回答の貼り付け→固定見出しで構造化（原文は常に保存）、AI要約あり/なし連動、検索対象。
- P5：設定画面でエクスポート/インポート（JSON、`scrapai-export` v1）。含める内容を選択（星・ピン・カテゴリ既定ON）、重複はスキップ（既定）/上書き/別項目、不正ファイルは何も書き込まず拒否。
- 日本語訳：テンプレート「日本語に訳す」→回答の「日本語タイトル」「日本語訳」を「日本語訳を適用」でタイトル（元は`originalTitle`に保持、戻せる）と訳文の断片(source=translation)に反映。検索は両方のタイトル対象。
- P6：ショートカット（`commands`登録のみ・キー未割り当て、保存時はアイコンに✓バッジ）、右クリック「ScrapAIに保存」（設定でオン時のみ`contextMenus`任意権限を要求）、本番アイコン、`PRIVACY.md`、`STORE.md`。カード表示は列数を自動/1〜6で選択（`cardColumns`）。
- v1.0.8 UI刷新：紙(#f6f7f9)+紺インク3段階の強弱、黄色はAI専用。一覧は「あるものだけ表示」（未評価・AIなしは出さない）、相対日付、ドメイン頭文字の印。管理はサイドバー（一覧/アーカイブ/カテゴリ件数）＋絞り込みポップ＋有効条件チップ。詳細は本文/AIタブ、操作は「…」メニュー。AIは①聞く②貼る。
- 見出し：全テンプレートの先頭に「## 見出し」。回答保存時にタイトルを自動置換（設定`aiApplyHeadline`、既定ON）。手でタイトルを編集すると`originalTitle`を消し、そのタイトルが基準になる。旧`jaTitle`も読める。
- v1.3.1（実機の指摘を受けた修正）：
  - 裏タブ送信：送信ボタン→Enterを3秒ごとに試し、入力欄が空になるまで確認（最大15秒）。送れなければ `not-sent` で失敗→タブを手前に出し案内。サービスごとの「裏のタブで開く」（`AiServiceCfg.background`、ChatGPTは既定オフ＝手前で開く）。
  - 「処理中」が戻らない対策：タブ側が8秒ごとに `ai-job running` を送り、UIは30秒連絡が途絶えたら「失敗」に戻す（API実行は連絡がないので120秒）。
  - Gemini API：失敗理由（HTTP番号とAPIの説明文）をボタンのツールチップと詳細のAI欄に表示。詳細の「聞く」に「Gemini API」ボタン（`ai-run` に `serviceId/templateId` を渡す）。カスタムサービスのURLが不正でも例外を出さない（`bad-url`）。
  - カード右側は 翻訳→AI要約 の順。翻訳の失敗理由を分けた（API なし／言語の組み合わせ不可／準備中・失敗）。詳細のAI欄は回答を折りたたみ、「もう一度AIに聞く」を展開。「N件選択中」の幅を確保。
- v1.3.0：
  - AIボタン：ポップアップ・サイドパネルのカード右側に「✦ AI要約」（`ScrapRow.AiRunButton`、押下処理 `ui/ai-run-ui.ts`）。背景の `ai-run`（`handleAiRun`）が、AIサービスのタブを裏（active:false）で開き `aibridge.content.ts` を `auto:true` で注入 → 入力・送信 → 回答の文章が6秒変わらなければ `ai-answer`（auto）で取り込み → `closeOnDone` ならタブを閉じる。失敗（入力欄なし・240秒タイムアウト・保存失敗）は `ai-job` で通知 → タブを手前に出して手動の取り込みボタンで続けられる。状態は `storage.session` の `aiJobs`（`ai-run.ts` の `setJob`、UIは `useAiJobs`）。
  - Gemini API：`ai-run.ts` の `callGemini`（`x-goog-api-key` ヘッダー、URLにキーを入れない）。キーは `storage.local` の `geminiApiKey`（設定・同期・書き出しに入れない）。モデルは設定 `geminiModel`（既定 gemini-2.5-flash）。使うときだけ `generativelanguage.googleapis.com` への任意権限を要求。
  - 管理画面「AI連携」（`ui/AiSettings.tsx`）：AIボタンの送り先/プロンプト、Gemini API、AIサービス（標準3つも編集・初期値に戻す、自作の追加/削除。名前・URL・一時チャットURL・入力欄/送信/回答のセレクタ・自動送信・成功時に閉じる）＋従来のAI共通設定（設定画面から移動）。サービス設定は `settings.aiServices`（null=標準）、`getServices()` で標準の欠けを補う。`ai-bridge.ts` の find* は利用者指定セレクタを先に試す。
  - `optional_host_permissions` を `https://*/*` に変更（実際に求めるのは選んだサービスだけ）。PRIVACY/STORE更新。vitestに `@` の別名を追加。
- v1.2.0：
  - ドメインのアイコン：保存時に `extract.content.ts` がページ自身の `<link rel=icon>`（なければ `/favicon.ico`）を fetch して dataURL で返し、`favicons` 表（DB v7、キーはドメイン）に保存。権限の追加なし。項目が1件もなくなったドメインは `pruneFavicons()` で削除（`deleteScraps`・インポート・同期後）。同期・書き出しの対象外（端末ローカル）。表示は `SourceMark`（`useFavicon`、なければ頭文字）。
  - スナップショット：どのサイトでも保存結果に「撮る」を出す（範囲の設定がなければ画面に見える範囲、ルールのセレクタ `@viewport`）。「次から自動で撮る」は設定のないサイトならドメイン用の自作プロファイルを作る。自動で撮るのは新規・断片追加に加え、上書き保存/新規保存と右クリック・ショートカット保存（`explicit`）でも。
  - ポップアップ：幅460px。カードを押すとポップアップ内に詳細（サイドパネルは開かない）。保存結果の「本文を取得しました」行は廃止（失敗/一部のみ警告）。保存済みのボタンは「上書き保存」「新規保存」。ポップアップ・サイドパネルは50件ずつ（右下に `2 / 5`）。
  - 管理画面：操作バー `BulkBar.tsx`（常時表示・Gmail風。全選択チェック、表示中をすべて選択/選択解除、カテゴリ（チェック/一部は–）、評価1〜5/外す、ピン留め/外す、アーカイブ/復元、その他=スナップショット削除・削除）。ページ送り（`pageSize` 既定50、数字入力）。カードに縮小スナップショット（`listSnapshots`、カード100px/大160px）。詳細のスナップショットも高さ320pxまで。
  - ChatGPTの回答取り込み修正：コードブロックが `pre` でなく `div[data-code-block-source] > code`。改行が失われても見出し前で補う。
  - DBの `versionchange` で警告を出さず接続を閉じ、画面は読み込み直す（"Another connection wants to upgrade" 対策）。
  - 設定：表示は 言語→テーマ→ピン留め→パネル。保存文字数の既定は1000。用語「AIサイト」→「AIサービス」。
- v1.1.0：
  - 同期（管理画面「同期」）：同期フォルダ方式。File System Accessで利用者が選んだフォルダに `scrapai-sync-<端末ID>.json` をPCごとに書き、他PCのファイルを記録ごとに新しい方優先で統合（`sync.ts`）。削除は `tombstones` 表（DB v6、120日保持）で伝える。カテゴリは名前で寄せる。管理画面を開いている間は1分ごと・フォーカス時に自動同期、変化がなければ書かない。Chrome再起動後はフォルダの許可し直しが必要。
  - AIのボタン一つ化：`optional_host_permissions`（chatgpt/claude/gemini）を初回に要求。`aibridge.content.ts` を開いたタブに注入し、入力欄へ自動入力（`aiAutoSend`で送信）、右下「ScrapAIに取り込む」で最後の見出し付きコードブロックを保存。場所は既知のセレクタ→画面の形から推定（`ai-bridge.ts`）。失敗時はコピー＆貼り付け。
  - PRIVACY.md / STORE.md を新機能に合わせて更新（日英の掲載文）。
- v1.0.13：テーマ（ライト既定/ダーク/システム、`data-theme`）。カードに見出しと本文の区切り線。YouTubeはスナップショット「たずねる」。ふたばを組み込みから外した（未編集は削除、編集済みは自作化）。初回サンプル3件（`samples.ts`、`meta.samplesSeeded`で一度だけ）。概要は「タイトルだけの断片」を使わない（DB v5で作り直し）。ポップアップは検索・絞り込み・AI/原文を1行に。
- v1.0.12：カード下段は 出典｜状態｜星（幅固定）｜カテゴリ（表示中の最長に幅を合わせ右端）。カード（大）は表示に関係なく回答のないカードへ最初の断片600字（12行）。AI見出しのタイトルに「AI」印。詳細はタブの上に「AI要約」枠、AIタブは回答があれば回答が先頭・手順は「もう一度AIに聞く」に折りたたみ。詳細ペインは右からスライド表示。インポートのボタン名を「インポート」。
- v1.0.11：
  - プロンプト（旧AIテンプレート、英語 Prompts）：要約（既定）/要点抽出/情報の精査/手順確認/導入判断。構成は「役割→<material>資料→やること→回答の形式」（長文を先・指示を後、資料はタグで囲む、「資料に記載なし」を許可、精査は引用で根拠）。
  - 一覧：「AI要約」表示はタイトルも最新回答の見出し（`aiHeadline`、DB v4）。カード（大）を追加（`Density`）。下段は 出典（表示中の最長ドメイン幅）/状態/カテゴリ右寄せ/星5つ分の幅固定、保存日時は詳細のみ。
  - タイトル整形 `cleanPageTitle`：末尾のサイト名を除去、タイトルが本文を含むなら本文の最初の一文。
  - サイドパネルのピンは削除し、設定「サイドパネルを自動で閉じない」へ。ポップアップの注意書き削除。管理画面は右側だけスクロール。
- v1.0.10：
  - EN方式は見出し・項目名も英語に統一（`headLang = bodyLang`）。画面の見出しは表示言語。翻訳テンプレートは廃止（旧回答は読める）。新テンプレート「使うべきか判断する」（pros/risks/alternatives/verdict）。
  - 一時チャット（`aiTemporaryChat` 既定ON）：ChatGPT `?temporary-chat=true`、Claude `/new?incognito`（未確認）、Geminiは通常。`serviceUrl()`。
  - 一覧の表示切替「AI要約/原文」（`listFace`）。最新回答の要点を `scraps.aiExcerpt` に保持（DB v3で既存分を生成）。
  - カード・詳細の翻訳：Chrome内蔵 Translator/LanguageDetector（Chrome 138+、端末内）。カードの訳は `scraps.translation` に保存、詳細の本文訳は表示のみ。使えない環境ではボタンを出さない。
  - サイドパネル：自前の見出しを削除（Chromeが出す）、フォーカスが外れたら自動で閉じる（「開いたままにする」`panelKeepOpen`）。
  - 削除は2回押し（1回目でボタンが「もう一度押すと削除」に変わる、3秒で戻る）。右クリックメニューの作り直しを直列化（duplicate id 修正）。
  - 設定画面をカード化、データはエクスポート/インポートを対のカードに。サイト一覧のみスクロール。テンプレートは見出し構成つきのカード。アイコン刷新。
- v1.0.9：
  - プロンプト言語：既定はEN（指示英語＋回答は表示言語、見出しは表示言語）、AI欄の「EN/日本語」で切替（`aiPromptLang`）。回答はコードブロックで出させ、パーサは囲みを除去・記号なしの正式見出し行も認識。
  - スナップショット：`SiteProfile.snapshot {mode off/ask/auto, selector('@unit'可), when}`。抽出時に範囲へ`data-scrapai-snap`を付け、backgroundが`captureVisibleTab`→OffscreenCanvasで切り抜きWebPを`snapshots`表（DB v2）へ。新規保存・断片追加のときだけ撮る。Xは画像/動画/カード/引用があるとき「たずねる」。
  - 組み込み追加（BUILTIN_VERSION 2、実ページ未確認）：Zenn, Qiita, note, はてなブログ, DEV, Medium, Wikipedia, Stack Overflow系, Reddit, Hacker News, Bluesky, YouTube。
  - 削除は「…」メニューと一括操作「その他」に確認付き（ConfirmDelete）。カテゴリはワンタップ、並び順にドメイン順、サイドパネルはカード表示。
- P3：サイト別プロファイル（X・GitHub・ふたば）、複数断片、文字数上限、ユーザー編集、要素ピッカー、サイト設定画面。

## 未確認（全件、旧HANDOFF.mdから移動）
- v1.3.13：実際のAIが「分類」の2行を守るか、既存の話題を使い回すか（増えすぎないか）。話題の一覧が多いとプロンプトが長くなる（上限80件）。
- v1.3.12：実際のAIサイトでノート（長い資料を入力欄へ入れられるか、[n] の出典を守るか）。ノートの同期・書き出し・読み込みは型が任意項目なので通るはず（実機未確認）。
- v1.3.11：実際のAIサイトでの一括AI（続けてタブを開いたときの送信・取り込み、Gemini API の無料枠で5秒間隔が足りるか）、背景ページが眠ったときの見張り（管理画面を閉じているとき）。
- v1.3.10：実機でのフォルダへの書き出し（フォルダの選択・許可の出し直し、Obsidianでのプロパティ表示）。
- v1.3.9：実際のAIサイトが「作る」レシピで `## 見出し`＋`## 出力` の形で返すか（返さなければ原文のみで保存される）、全文翻訳が長文で途中切れしないか、20000字の資料をWebのAI入力欄へ自動入力できるか。
- v1.3.1：ChatGPTの裏タブ送信の実機確認（効かなければ「手前で開く」が既定で働く）、Gemini APIの失敗理由（ツールチップに出る）、翻訳の失敗理由（Chrome 155での実際の原因）。
- v1.3.0：実際のAIサイトで、裏のタブ（非表示）でも入力・送信・回答検出が動くか（Chromeがタイマーを間引くため遅くなる可能性。回答が出そろう判定は6秒）。Gemini APIの実呼び出し（モデル名・無料枠）。Claudeなどが非表示タブで送信ボタンを有効にしない場合は失敗→手前表示になる。
- v1.2.0：実ページでのアイコン取得（別オリジンのアイコンは `/favicon.ico` に頼る）、右クリックでの自動スナップショット（ヘッドレスは `explicit` のメッセージで代用）、ChatGPTの実画面での回答取り込み（保存ページ由来の見本でテスト）、DB更新時の `versionchange` 動作（実機）。
- サイドパネルの自動クローズは、パネルを一度操作（フォーカス）してからページに戻ったときに働く（ポップアップから開いて一度も触らない場合は閉じない）。Chromeの翻訳機能の実機動作、Claudeの`?incognito`。
- 追加した各サイトのセレクタ、Xでのスナップショット（固定ヘッダーとの重なり、長い投稿の下切れ）、実際のAIがコードブロックで返すか。
- 右クリックメニューのオン（許可ダイアログ）と実際の表示、ショートカットキー割り当て後の保存（ヘッドレスe2eでは確認できない）。
- AIサイト（ChatGPT/Claude/Gemini）への実際の貼り付け操作、実機でのクリップボード動作。
- 実機でのツールバークリックによる activeTab 付与、ポップアップからの sidePanel.open の動作。
- GitHub（リポジトリ/Issue）の既定セレクタ。

