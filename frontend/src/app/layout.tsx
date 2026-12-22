import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "WorkCompiler Workbench",
  description: "Cross-Application Deterministic Workflow Compiler (PRD v3.1)",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
