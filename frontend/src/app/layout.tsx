import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import { StudioProvider } from "@/components/StudioContext";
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
  title: "WorkCompiler — The Verification Studio",
  description:
    "Deterministic workflow compiler that converts bounded demonstrations into typed WIR contracts, executes approved operations, independently verifies outputs, and publishes safely.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={`${inter.variable} ${jetbrainsMono.variable}`}>
      <body className="studio-body">
        <StudioProvider>{children}</StudioProvider>
      </body>
    </html>
  );
}
