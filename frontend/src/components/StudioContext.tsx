"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { API_BASE, type StudioRunRecord } from "@/lib/studio";

export type EngineConnection = "checking" | "online" | "offline";

interface StudioContextValue {
  apiBase: string;
  connection: EngineConnection;
  token: string;
  setToken: (next: string) => void;
  clearToken: () => void;
  authModalOpen: boolean;
  setAuthModalOpen: (open: boolean) => void;
  sessionRuns: StudioRunRecord[];
  addSessionRun: (record: StudioRunRecord) => void;
  importSessionRuns: (records: StudioRunRecord[]) => void;
  checkHealth: () => Promise<void>;
}

const StudioContext = createContext<StudioContextValue | null>(null);

export function StudioProvider({ children }: { children: React.ReactNode }) {
  const [connection, setConnection] = useState<EngineConnection>("checking");
  // Strictly held in component memory. Never persisted to localStorage, sessionStorage, cookies, or URLs.
  const [token, setTokenState] = useState("");
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [sessionRuns, setSessionRuns] = useState<StudioRunRecord[]>([]);

  const checkHealth = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE}/health`, {
        cache: "no-store",
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) {
        setConnection("offline");
        return;
      }
      const data = await res.json();
      setConnection(data?.status === "ok" ? "online" : "offline");
    } catch {
      setConnection("offline");
    }
  }, []);

  useEffect(() => {
    checkHealth();
    const timer = setInterval(checkHealth, 30000);
    return () => clearInterval(timer);
  }, [checkHealth]);

  const setToken = useCallback((next: string) => setTokenState(next), []);
  const clearToken = useCallback(() => setTokenState(""), []);

  const addSessionRun = useCallback((record: StudioRunRecord) => {
    setSessionRuns((prev) => [record, ...prev.filter((r) => r.run_id !== record.run_id)].slice(0, 100));
  }, []);

  const importSessionRuns = useCallback((records: StudioRunRecord[]) => {
    setSessionRuns((prev) => {
      const map = new Map<string, StudioRunRecord>();
      for (const r of [...records, ...prev]) {
        if (r && typeof r.run_id === "string") map.set(r.run_id, r);
      }
      return Array.from(map.values()).slice(0, 100);
    });
  }, []);

  return (
    <StudioContext.Provider
      value={{
        apiBase: API_BASE,
        connection,
        token,
        setToken,
        clearToken,
        authModalOpen,
        setAuthModalOpen,
        sessionRuns,
        addSessionRun,
        importSessionRuns,
        checkHealth,
      }}
    >
      {children}
    </StudioContext.Provider>
  );
}

export function useStudio() {
  const ctx = useContext(StudioContext);
  if (!ctx) throw new Error("useStudio must be used inside StudioProvider");
  return ctx;
}
