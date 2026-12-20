# AI-Dev-HUB

小規模な作品の開発ハブ。CodexでGPT-6.3 Astraを使う場合も、通常は1モデルで検証まで進める。共通ルールは [AGENTS.md](AGENTS.md) に集約する。大規模な作品は専用リポジトリで始める。

## 構成
- `Extension/` Chrome拡張機能（ScrapAI等）
- `VRChats/avatar/` アバターギミック、`VRChats/world/` ワールド
- `_template/` 新規作品用の雛形（`HANDOFF.md`, `VERIFY.md`, `PROGRESS.md`, `TASK.md`）
- `_archive/` 完成・中止した作品の置き場（通常は読まない）
- `log/` 作業ログ（`YYYY-MM-DD_<モデル名>.md`）。必要に応じて前月分は `log/archive/YYYY-MM.md` にまとめる

## AI Studio用のファイル（作品のコードではない）
AI Studio がブラウザ上で ScrapAI の画面をプレビューするためのもの。AI Studio はリポジトリ直下を起点に起動するため、この場所から動かさない。

| ファイル | 役割 |
|---|---|
| `package.json` / `index.html` / `vite.config.ts` / `vitest.config.ts` / `tsconfig.json` / `metadata.json` | プレビューを起動する一式（ポート3000） |
| `src/`（リポジトリ直下） | プレビュー画面の入口と画面切替バー |
| `Extension/ScrapAI/src/lib/browser-shim.ts` | ブラウザ上でChrome拡張のふりをする代役。拡張のビルドには含まれない |
| `GEMINI.md` | Gemini向けの入口（AGENTS.md を読ませるだけ） |

## 依頼例

Codexではこのリポジトリを作業フォルダとして開く。対象・期待する結果・確認方法を伝える。

> Extension/ScrapAI で検索をクリアすると一覧が戻らない場合がある。再現条件を調べ、修正して回帰テストを追加して。実機でしか確認できない点も教えて。

> VRChats/world/EarWorld の音が途切れる原因を調査だけして。根拠と実機での切り分け手順を示して。

## 作品別の検証

変更に関係する手順を開く。Unity のプロジェクト本体は別管理。実機確認と公開は別に扱う。

- Chrome拡張　[ScrapAI](Extension/ScrapAI/VERIFY.md)
- アバター　[AlyxLiquid](VRChats/avatar/AlyxLiquid/VERIFY.md) · [JustShield](VRChats/avatar/JustShield/VERIFY.md) · [QuadViewStudio](VRChats/avatar/QuadViewStudio/VERIFY.md) · [Sandevistan](VRChats/avatar/Sandevistan/VERIFY.md)
- ワールド　[EarWorld](VRChats/world/EarWorld/VERIFY.md) · [GimmickShowcase](VRChats/world/GimmickShowcase/VERIFY.md)

新規作品では [検証手順の雛形](_template/VERIFY.md) に再現操作と合格条件を記入する。現状は HANDOFF.md にまとめる。履歴は PROGRESS.md、長期作業の合意事項は TASK.md に必要なときだけ残す。
完成して別リポジトリに移した作品や中止した作品は _archive/ 以下に元の階層で保管する。
