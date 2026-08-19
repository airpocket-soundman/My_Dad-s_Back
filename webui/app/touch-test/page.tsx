import type { Metadata } from "next";
import { TouchCoordinateDisplay } from "./touch-coordinate-display";
import "./touch-test.css";

export const metadata: Metadata = {
  title: "タッチ座標テスト | My Dad’s Back",
  description: "16×18タッチパネルの座標とADC値だけを確認するテスト画面",
};

export default function TouchTestPage() {
  return <TouchCoordinateDisplay />;
}
