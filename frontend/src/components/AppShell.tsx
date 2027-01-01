"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import {
  Activity,
  BarChart3,
  BookOpen,
  FileCode2,
  GitBranch,
  Home,
  KeyRound,
  LayoutGrid,
  Menu,
  X,
} from "lucide-react";
import { BrandMark } from "./BrandMark";
import { useStudio } from "./StudioContext";

const APP_NAV = [
  { href: "/app", label: "Overview", icon: LayoutGrid, exact: true },
  { href: "/app/compiler", label: "Compiler Studio", icon: FileCode2 },
  { href: "/app/workflows", label: "Workflows", icon: GitBranch },
  { href: "/app/runs", label: "Runs & Evidence", icon: Activity },
];

export function AppShell({
  title,
  breadcrumb,
  actions,
  children,
}: {
  title: string;
  breadcrumb?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const [navOpen, setNavOpen] = useState(false);
  const { connection, token, setToken, clearToken, authModalOpen, setAuthModalOpen, apiBase } =
    useStudio();
  const [draftToken, setDraftToken] = useState("");

  const isActive = (href: string, exact?: boolean) =>
    exact ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);

  const openModal = () => {
    setDraftToken(token);
    setAuthModalOpen(true);
  };

  const saveToken = (e: React.FormEvent) => {
    e.preventDefault();
    setToken(draftToken.trim());
    setAuthModalOpen(false);
  };

  const connPill =
    connection === "online"
      ? { cls: "pill-verified", label: "Engine online" }
      : connection === "offline"
        ? { cls: "pill-warning", label: "Engine offline" }
        : { cls: "pill-neutral", label: "Checking engine" };

  return (
    <div className="app-shell">
      <aside className={`app-sidebar ${navOpen ? "open" : ""}`}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0 4px" }}>
          <Link href="/" className="brand" onClick={() => setNavOpen(false)}>
            <BrandMark size={24} />
            <span>WorkCompiler</span>
          </Link>
          <button
            type="button"
            className="btn btn-ghost btn-sm mobile-menu-btn"
            aria-label="Close navigation"
            onClick={() => setNavOpen(false)}
          >
            <X />
          </button>
        </div>

        <nav className="sidebar-nav" aria-label="Workspace navigation">
          {APP_NAV.map((item) => {
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                className="sidebar-link"
                aria-current={isActive(item.href, item.exact) ? "page" : undefined}
                onClick={() => setNavOpen(false)}
              >
                <Icon />
                <span>{item.label}</span>
              </Link>
            );
          })}

          <div className="sidebar-divider" />

          <Link href="/benchmarks" className="sidebar-link" onClick={() => setNavOpen(false)}>
            <BarChart3 />
            <span>Benchmark Lab</span>
          </Link>
          <Link href="/" className="sidebar-link" onClick={() => setNavOpen(false)}>
            <Home />
            <span>Public Website</span>
          </Link>
        </nav>

        <div className="sidebar-footer">
          <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 6 }}>
            <BookOpen style={{ width: 13, height: 13 }} />
            <span style={{ fontWeight: 500, color: "var(--ink-secondary)" }}>Single-operator mode</span>
          </div>
          <p style={{ margin: 0, lineHeight: 1.45, fontSize: 11.5 }}>
            Tokens stay in component memory only. Never persisted to disk or URLs.
          </p>
        </div>
      </aside>

      {navOpen && (
        <div
          aria-hidden="true"
          onClick={() => setNavOpen(false)}
          style={{ position: "fixed", inset: 0, background: "rgba(32,37,34,0.28)", zIndex: 45 }}
        />
      )}

      <div className="app-main">
        <header className="app-topbar">
          <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm mobile-menu-btn"
              aria-label="Open navigation"
              onClick={() => setNavOpen(true)}
            >
              <Menu />
            </button>
            <div style={{ minWidth: 0 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12.5, color: "var(--ink-muted)" }}>
                <span>Studio</span>
                {breadcrumb && (
                  <>
                    <span>/</span>
                    <span style={{ color: "var(--ink)", fontWeight: 500, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                      {breadcrumb}
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
            <span className={`pill ${connPill.cls}`} data-connection={connection} title={`API: ${apiBase}`}>
              <span className="pill-dot" />
              {connPill.label}
            </span>
            <button
              type="button"
              className={`btn btn-sm ${token ? "btn-secondary" : "btn-primary"}`}
              onClick={openModal}
            >
              <KeyRound style={{ width: 14, height: 14 }} />
              <span>{token ? "Operator key set" : "Authorize"}</span>
            </button>
          </div>
        </header>

        <main className="app-content">
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "flex-end",
              justifyContent: "space-between",
              gap: 14,
              marginBottom: 22,
            }}
          >
            <div>
              <h1 className="page-h1">{title}</h1>
            </div>
            {actions && <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>{actions}</div>}
          </div>
          {children}
        </main>
      </div>

      {authModalOpen && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="auth-modal-title">
          <div className="modal-card">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
              <h2 id="auth-modal-title" style={{ margin: 0, fontSize: 17, fontWeight: 600 }}>
                Operator Bearer Token
              </h2>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAuthModalOpen(false)} aria-label="Close">
                <X />
              </button>
            </div>
            <p className="secondary" style={{ margin: "0 0 14px", fontSize: 13 }}>
              WorkCompiler&apos;s coordinator (<span className="code-inline">{apiBase}</span>) uses a single-operator bearer token for compilation, approval, runs, and artifact downloads. The token is held only in React memory for this tab.
            </p>
            <form onSubmit={saveToken} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <label className="field">
                <span className="field-label">Bearer token</span>
                <input
                  type="password"
                  className="input mono"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="Paste WORKC_API_TOKEN"
                  value={draftToken}
                  onChange={(e) => setDraftToken(e.target.value)}
                />
              </label>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8, marginTop: 4 }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={!token}
                  onClick={() => {
                    clearToken();
                    setDraftToken("");
                    setAuthModalOpen(false);
                  }}
                >
                  Clear token
                </button>
                <div style={{ display: "flex", gap: 8 }}>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAuthModalOpen(false)}>
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-primary btn-sm">
                    Use in session
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
