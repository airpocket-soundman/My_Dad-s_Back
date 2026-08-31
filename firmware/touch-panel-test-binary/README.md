# micro:bit V2 二値・1ピクセル線タッチパネルファームウェア

`touch-panel-test`のグレースケール太線版を残したまま、モデル入力を0/255の二値かつ1ピクセル幅にした比較用ファームウェア。

配線、座標キャリブレーション、シリアル出力形式は既存版と同じ。点間はBresenham法で1ピクセル幅の直線補間を行い、上下左右への濃度150の太線化は行わない。

学習データはMNISTを閾値64で二値化し、Zhang–Suen法で細線化した後、実機ファームと同じ最大12×14の領域へ縦横比を維持して中央配置している。

```powershell
python scripts/train_mnist_binary_thin_16x18.py
cd firmware/touch-panel-test-binary
npx pxt target microbit
npx pxt install
$env:PXT_COMPILE_SWITCHES='csv---mbcodal'
npx pxt build
```
