# My Dad’s Back ゲーム画面

micro:bit V2と16×18タッチパネルを使う数字当てゲーム。PC側のChromeまたはEdgeで動作し、USB接続したmicro:bitから115200 baudのデータをWeb Serialで受信する。

## Windowsで起動する

必要なもの：

- Node.js 22.13以降
- デスクトップ版Google ChromeまたはMicrosoft Edge
- データ通信対応USBケーブル

初回も2回目以降も、`start-local.cmd`をダブルクリックする。初回のみ必要なパッケージを自動インストールし、準備後に `http://localhost:3000/` を開く。

画面を閉じるときは、起動時に表示された黒いウィンドウで `Ctrl+C` を押す。

## コマンドで起動する

```powershell
cd D:\github\airpocket-soundman\My_Dad-s_Back\webui
npm install
npm run dev
```

ブラウザーで `http://localhost:3000/` を開く。localhostはWeb Serialが許可される安全な接続として扱われるため、公開サイトと同様にmicro:bitへ接続できる。

## micro:bitを接続する

1. 通常版は`firmware/microbit-v2-touch-panel-test.hex`、二値・1ピクセル版は`firmware/microbit-v2-touch-panel-test-binary.hex`をmicro:bit V2へ書き込む。
2. micro:bitをUSBでPCへ接続する。
3. ChromeまたはEdgeでゲーム画面を開く。
4. 「micro:bitを接続」を押し、表示されたmicro:bitを選択する。

シリアル形式は `time_ms,x,y,touch,raw_x,raw_y` のCSV。推論終了時は、モデル入力を `#bitmap`、`#bitmap-row` で受信し、続けて `#prob,time_ms,p0,p1,...,p9` で0〜9の確率（合計100の整数）、互換用の `#result,time_ms,digit` を受信する。画面は確率1位と2位の差から自信度を判断し、迷っているときは2番手の数字もセリフに含める。

## 正解モデル

- 高精度：288–256–128–10の浮動小数点MLP（MNISTテスト正解率97.82%）
- 標準：288–64–10の浮動小数点MLP（MNISTテスト正解率97.33%）
- 二値・1px：288–256–128–10の浮動小数点MLP（二値細線MNISTテスト正解率94.54%）

画面下部の「正解モデル」から切り替えられる。現行ファームでは高精度または標準、二値・1ピクセル版ファームでは二値・1pxを選択する。モデルはすべてローカルファイルとして同梱されているため、推論にインターネット接続は不要。

二値PCモデルを再学習する場合は、リポジトリルートで次を実行する。

```powershell
python scripts/train_mnist_binary_pc_high_accuracy.py
```

## 本番ビルドを確認する

```powershell
npm run build
npm run start
```
