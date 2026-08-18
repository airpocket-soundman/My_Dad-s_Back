# Touch Panel Monitor

micro:bit V2から115200 baudで送られる16×18タッチパネルの状態をWeb Serial APIでリアルタイム表示する。

CSVの `1234,7,10,1,482,591`、またはJSON Linesの `{"t":1234,"x":7,"y":10,"touch":1,"rawX":482,"rawY":591}` を自動判定する。項目は時刻、X座標、Y座標、接触状態、XのADC生値、YのADC生値。

Web Serialは安全なコンテキストでのみ使用できるため、デスクトップ版ChromeまたはEdgeでlocalhostかHTTPSから開く。
