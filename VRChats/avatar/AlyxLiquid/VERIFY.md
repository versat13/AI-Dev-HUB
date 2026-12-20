# AlyxLiquid の検証

[Unity共通の準備と後片付け](../../VERIFY.md) を適用する。

## Play・負荷比較
- 開発用 AlyxLiquid_Bench.unity で変更前後の runTag を分ける。空き容量を確認し、同じ描画設定で shake / tiltstop / flick / swirl を再生する。
- AlyxDebug/bench/ の各出力で一覧画像と角度CSVを比較する。振り子の反転、液面の飛び、静止後の揺れ残りを確認し、同じ動作のフレーム時間も記録する。
- AlyxLiquid Test の左手の瓶で残量0.6、瓶0.8倍を基準にアバター倍率を0.5・1・2倍に変更。液体が瓶に追従し、ガラス越しに消えないこと。PhysBone変更時はPlayを再開する。

## VR実機
同じ倍率で手首を傾けて止める。左右の目で液面がずれず、静止時に水平へ戻ること。
