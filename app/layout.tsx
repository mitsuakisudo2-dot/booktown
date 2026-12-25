import type { Metadata, Viewport } from "next";
import "./globals.css";

// どの画面も開くたびに作る。毎回の合言葉（nonce）をスクリプトに付けるため（proxy.ts）。
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: { default: "BookTown", template: "%s｜BookTown" },
  description: "本を通じて、人と出会う街。",
  // 作っている間は、探す仕組みに載せない
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f8f3eb" },
    { media: "(prefers-color-scheme: dark)", color: "#1a1613" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ja">
      <body>{children}</body>
    </html>
  );
}
