# GimmickShowcase の検証

[Unity共通の準備と後片付け](../../VERIFY.md) を適用する。

## Play・ClientSim
- Showcase_Blockout.unity を使う。生成物を変更した場合は作業コピーで Tools/Gimmick Showcase の Rebuild EVERYTHING を実行し、展示の参照切れ・文字欠け・面のちらつきを確認する。
- スポーン後、UdonのStartを待って札束をUSEする。3回・6回で段階的に崩れ、9回で消え、約10秒後に再度使えること。
- Consoleの IsNetworkingSupported 警告・エラーは発生時点と件数を記録し、既知の1件と新規分を分ける。

## 実機
展示・試着を順に往復して操作不能にならないこと。札束の復活と上記の現象を再確認する。照明変更時は承認済みのBake結果で暗部の視認性を確認する。
