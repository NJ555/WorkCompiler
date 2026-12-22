import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-jetbrains-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "WorkCompiler — Deterministic Workflow Workbench",
  description:
    "Cross-Application Deterministic Workflow Compiler (PRD v3.1). Demonstrate once. Compile to WIR. Verify every output.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={`${inter.variable} ${jetbrainsMono.variable}`}>
      <body className="min-h-screen bg-[#07090F] font-sans text-[#F1F5F9] antialiased selection:bg-[#7C9CFF]/30 selection:text-[#F1F5F9]">
        {children}
      </body>
    </html>
  );
}
