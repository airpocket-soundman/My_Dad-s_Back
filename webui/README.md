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

1. `firmware/microbit-v2-mnist.hex`をmicro:bit V2へ書き込む。
2. micro:bitをUSBでPCへ接続する。
3. ChromeまたはEdgeでゲーム画面を開く。
4. 「micro:bitを接続」を押し、表示されたmicro:bitを選択する。

シリアル形式は `time_ms,x,y,touch,raw_x,raw_y` のCSV。推論終了時は、モデル入力と結果を `#bitmap`、`#bitmap-row`、`#result` 行で受信する。

## 正解モデル

- 高精度：288–256–128–10の浮動小数点MLP（MNISTテスト正解率97.82%）
- 標準：288–64–10の浮動小数点MLP（MNISTテスト正解率97.33%）

画面下部の「正解モデル」から切り替えられる。モデルはどちらもローカルファイルとして同梱されているため、推論にインターネット接続は不要。

## 本番ビルドを確認する

```powershell
npm run build
npm run start
```
