# My Dad’s Back

お父さんの背中に見立てた自作タッチセンサーへ指で文字を書き、組み込み機器で認識する体験型ゲームの試作プロジェクト。

現在は本番センサーの前段階として、16列×18行の小型タッチパネルとmicro:bit V2を使い、MNIST数字認識を実証する。

## MNIST実験

学習・評価・ファームウェア用データ生成を一度に実行する。

```powershell
python -m pip install -r requirements.txt
python scripts/train_mnist_16x18.py
```

生成物は次のとおり。

- `artifacts/mnist_16x18.npz`: 16×18へ変換したMNIST（60,000学習、10,000テスト）
- `artifacts/model_float32.npz`: PC評価用の浮動小数点モデル
- `artifacts/model_int8.npz`: micro:bit向け8ビット量子化モデル
- `artifacts/EVALUATION.md`: PC性能評価の要約
- `firmware/model_data.h`: C++へ直接組み込める量子化済み重み
- `firmware/mnist_inference.cpp`: ランタイム不要の整数推論実装
- `firmware/makecode/`: MakeCodeで読み込めるmicro:bit V2用プロジェクト
- `firmware/microbit-v2-mnist.hex`: micro:bit V2へドラッグ＆ドロップできる動作確認用HEX
- `firmware/touch-panel-test/`: タッチ座標を115200 baudでPCへ送る試験ファームウェア
- `firmware/microbit-v2-touch-panel-test.hex`: タッチパネル試験用の書き込み済みHEX
- `artifacts/model_binary_thin_int8.npz`: 二値・1ピクセル幅入力用の量子化モデル
- `firmware/touch-panel-test-binary/`: 二値・1ピクセル幅入力用の比較ファームウェア
- `firmware/microbit-v2-touch-panel-test-binary.hex`: 二値・1ピクセル幅入力用の書き込み済みHEX
- `webui/public/models/mnist-binary-thin-high-accuracy.bin`: PCアプリ用の二値・1ピクセル幅高精度モデル
- `webui/`: 16×18タッチ状況をWeb Serialでリアルタイム表示する試験画面

## 入力形式

モデル入力は18行×16列、行優先順の288バイト。現行版は中心255・上下左右150のグレースケール太線、二値版は背景0・筆跡255だけの1ピクセル幅として推論する。

## ファームウェアの切り替え

| バリアント | 学習済みモデル | MakeCodeプロジェクト | 書き込み用HEX |
|---|---|---|---|
| 現行グレースケール太線 | `artifacts/model_int8.npz` | `firmware/touch-panel-test/` | `firmware/microbit-v2-touch-panel-test.hex` |
| 二値・1ピクセル幅 | `artifacts/model_binary_thin_int8.npz` | `firmware/touch-panel-test-binary/` | `firmware/microbit-v2-touch-panel-test-binary.hex` |

使用したいHEXをmicro:bit V2の`MICROBIT`ドライブへコピーするだけで、両バリアントを入れ替えられる。ソースから再ビルドする場合も、出力先を分離したビルドスクリプトで選択できる。

```powershell
# 二値版だけをビルド
.\scripts\build_firmware_variants.ps1 -Variant binary

# 現行版だけをビルド
.\scripts\build_firmware_variants.ps1 -Variant grayscale

# 両方をビルド
.\scripts\build_firmware_variants.ps1 -Variant all
```

## micro:bit V2での確認

`firmware/microbit-v2-mnist.hex`をmicro:bit V2のドライブへコピーする。内蔵したMNISTテスト画像を量子化モデルで分類し、成功するとLEDへハートを表示する。このHEXはモデル単体の自己診断用であり、タッチセンサーの端子割り当てが決まった後に座標取得処理を接続する。

MakeCodeプロジェクトを再ビルドする場合は次を実行する。

```powershell
cd firmware/makecode
npx pxt target microbit
npx pxt install
$env:PXT_COMPILE_SWITCHES='csv---mbcodal'
npx pxt build
```

## 二値・1ピクセル幅モデル

現行のMNISTグレースケール太線モデルとは別に、タッチパネルの1点座標入力へ合わせた比較モデルを用意している。元の28×28 MNISTを閾値64で二値化し、Zhang–Suen法で1ピクセル幅へ細線化してから、実機と同じ最大12×14の領域へ中央配置する。モデル入力は0または255だけである。

```powershell
python scripts/train_mnist_binary_thin_16x18.py
cd firmware/touch-panel-test-binary
npm install
npx pxt target microbit
npx pxt install
$env:PXT_COMPILE_SWITCHES='csv---mbcodal'
npx pxt build
```

生成済みの`firmware/microbit-v2-touch-panel-test-binary.hex`をmicro:bit V2へコピーすれば試せる。専用ファームは点間を1ピクセル幅で直線補間するが、現行版のような上下左右への濃度150の太線化は行わない。評価結果は`artifacts/EVALUATION_BINARY_THIN.md`を参照する。

二値細線データへ現行ファームと同じ太字化を適用し、現行モデルを評価する比較実験は次で再現できる。

```powershell
python scripts/evaluate_current_model_on_thickened_binary.py
```

太字化済みデータは`artifacts/mnist_binary_thin_thickened_16x18.npz`、評価は`artifacts/EVALUATION_CURRENT_ON_THICKENED_BINARY.md`へ保存される。

## 評価上の注意

現在の97%台という結果は、公式MNIST画像を16×18へ縮小したテストデータに対する値である。実物のタッチパネルでは、接点欠落、線幅、筆順、座標揺れなどの分布がMNISTと異なるため、同じ正解率は保証されない。実機データを集めた後、MNISTとの混合学習または実機データによる再学習を行う。

## データ出典

MNIST database of handwritten digits (Yann LeCun, Corinna Cortes, Christopher J.C. Burges)。スクリプトは公開MD5と照合し、PyTorchが公開しているMNISTミラーから元のIDXファイルを取得する。
