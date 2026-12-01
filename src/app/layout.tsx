import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "SiteForge — Real-Time Website Code Extractor & ZIP Packager",
  description:
    "Extract full HTML, CSS, JavaScript, ES modules, fonts, and assets from any website (or uploaded initial HTML) in real time with live streaming telemetry and offline-ready ZIP packaging.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-[#070b14] text-slate-100 antialiased selection:bg-cyan-500/30 selection:text-cyan-100">
        {children}
      </body>
    </html>
  );
}
