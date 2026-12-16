import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { TopBar } from "@/components/TopBar";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"], weight: ["400", "500", "600", "700"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"], weight: ["400", "500"] });

export const metadata: Metadata = {
  title: "Anchorline Capital: US news-driven pilot",
  description:
    "Live record of Anchorline Capital's autonomous, news-driven paper-trading pilot: every trade, its reason and source, and the portfolio against the S&P 500.",
};

export const viewport: Viewport = { themeColor: "#f2f4f7", colorScheme: "light" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable}`}>
      <body>
        <a className="skip" href="#main">
          Skip to content
        </a>
        <TopBar />
        {children}
      </body>
    </html>
  );
}
