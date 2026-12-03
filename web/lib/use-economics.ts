"use client";
import { useEffect, useState, useSyncExternalStore } from "react";
import { supabase } from "@/lib/supabase";
import type { CurrentEconomics } from "@/lib/economics";

/* The current phase, shared by every screen and remembered between visits, so
   pages show the real rate straight away instead of a preview that then
   changes. Refreshed every 30 seconds while visible. */
const KEY = "ryvo-economics-v1";
let cache: CurrentEconomics | null | undefined;
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
function read() {
  if (cache === undefined) {
    try { cache = JSON.parse(localStorage.getItem(KEY) || "null") as CurrentEconomics | null; } catch { cache = null; }
  }
  return cache;
}
function write(next: CurrentEconomics) {
  cache = next;
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* storage blocked */ }
  for (const fn of listeners) fn();
}

export function useEconomics() {
  const current = useSyncExternalStore(subscribe, read, () => null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    const load = () => {
      void supabase().rpc("ryvo_current_economics").then(({ data, error }) => {
        if (!active) return;
        if (error) setError("Current phase unavailable. Refresh before making a payment.");
        else { write(data as CurrentEconomics); setError(""); }
      });
    };
    load();
    const timer = setInterval(() => { if (document.visibilityState === "visible") load(); }, 30000);
    return () => { active = false; clearInterval(timer); };
  }, []);
  return { current, error };
}
