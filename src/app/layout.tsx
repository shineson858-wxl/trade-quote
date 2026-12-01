import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = { title: "报价系统 · Báo giá", description: "价格库、报价与毛利管控" };
export const viewport: Viewport = { width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh">
      <body>{children}</body>
    </html>
  );
}
