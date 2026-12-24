"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getRamadanAdminDataAction } from "@/app/actions/ramadan";
import type { RamadanAdminData } from "@/lib/ramadan";

const REFRESH_INTERVAL_MS = 30_000;

type AdminActionResult =
  | { success: true; data: RamadanAdminData }
  | { success: false; error: string; sessionExpired: boolean };

export interface RamadanAdminState {
  data: RamadanAdminData | null;
  loadError: string;
  sessionExpired: boolean;
  busy: boolean;
  /** Runs an action and returns its error message, empty when it succeeded. */
  run: (action: () => Promise<AdminActionResult>) => Promise<string>;
}

/** Requests and reserved periods, refreshed every 30 seconds while the page is visible. */
export function useRamadanAdmin(enabled: boolean): RamadanAdminState {
  const [data, setData] = useState<RamadanAdminData | null>(null);
  const [loadError, setLoadError] = useState("");
  const [sessionExpired, setSessionExpired] = useState(false);
  const [busy, setBusy] = useState(false);
  // An automatic refresh started before a change must not put the old data back on screen.
  const changeCount = useRef(0);

  const execute = useCallback(async (action: () => Promise<AdminActionResult>, isCurrent: () => boolean = () => true) => {
    try {
      const result = await action();
      if (!isCurrent()) return "";
      if (result.success) {
        setData(result.data);
        setSessionExpired(false);
        setLoadError("");
        return "";
      }
      setSessionExpired(result.sessionExpired);
      return result.error;
    } catch (error) {
      console.error("Ramadan administration error:", error);
      return "Connexion au serveur impossible. Rechargez la page et réessayez.";
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const load = async () => {
      const startedAt = changeCount.current;
      setLoadError(await execute(getRamadanAdminDataAction, () => startedAt === changeCount.current));
    };
    void load();
    const interval = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, REFRESH_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [enabled, execute]);

  const run = useCallback(async (action: () => Promise<AdminActionResult>) => {
    changeCount.current += 1;
    setBusy(true);
    const error = await execute(action);
    // Often refused because someone else changed the request: show its current state.
    if (error) await execute(getRamadanAdminDataAction);
    changeCount.current += 1;
    setBusy(false);
    return error;
  }, [execute]);

  return { data, loadError, sessionExpired, busy, run };
}
