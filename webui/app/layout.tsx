import type { Metadata } from "next";
import { Kosugi_Maru, Geist_Mono } from "next/font/google";
import { SerialProvider } from "./serial-context";
import "./globals.css";

const gameFont = Kosugi_Maru({
  variable: "--font-game",
  weight: "400",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "My Dad’s Back｜背中に書いた数字を当てよう",
  description: "micro:bitとタッチパネルで遊ぶ、親子の数字当てゲーム",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ja">
      <body
        className={`${gameFont.variable} ${geistMono.variable}`}
      >
        <SerialProvider>{children}</SerialProvider>
      </body>
    </html>
  );
}
