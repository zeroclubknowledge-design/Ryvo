"use client";
import { useEffect, useSyncExternalStore } from "react";
import { supabase } from "@/lib/supabase";
import type { RyvyColors, RyvyLook, RyvyShape } from "@/components/ryvy-avatar";

/* Players' RYVY avatars and PRO badges, read through ryvo_avatar('get').
   Requests from one render are batched into a single call and cached. */

export type PlayerLook = { id: string; pro: boolean; variant: number | null; colors: Partial<RyvyColors> | null; shape: RyvyShape };
const cache = new Map<string, PlayerLook | null>();
const listeners = new Set<() => void>();
let queue = new Set<string>(), timer: ReturnType<typeof setTimeout> | null = null, version = 0;
const emit = () => { version++; listeners.forEach((l) => l()); };
const UUID = /^[0-9a-f-]{36}$/i;

function flush() {
  timer = null;
  const ids = [...queue]; queue = new Set();
  if (!ids.length) return;
  void Promise.resolve(supabase().rpc("ryvo_avatar", { action: "get", payload: { ids } })).then(({ data, error }) => {
    // Before the database update, players simply keep their photos.
    const rows = error ? [] : (data as PlayerLook[]);
    ids.forEach((id) => cache.set(id, rows.find((r) => r.id === id) ?? null));
    emit();
  }).catch(() => { ids.forEach((id) => cache.set(id, null)); emit(); });
}

function request(id: string) {
  if (!UUID.test(id) || cache.has(id) || queue.has(id)) return;
  queue.add(id);
  if (!timer) timer = setTimeout(flush, 30);
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

/** A player's RYVY look and PRO badge; undefined while loading, null when they have neither. */
export function usePlayerLook(id: string | null | undefined) {
  useSyncExternalStore(subscribe, () => version, () => 0);
  useEffect(() => { if (id) request(id); }, [id]);
  return id ? cache.get(id) : null;
}

export function lookOf(p: PlayerLook | null | undefined): RyvyLook | null {
  return p && p.variant ? { variant: p.variant, colors: p.colors, shape: p.shape } : null;
}

export async function saveRyvy(userId: string, look: RyvyLook) {
  const { data, error } = await supabase().rpc("ryvo_avatar", { action: "set", payload: { variant: look.variant, colors: look.colors ?? null, shape: look.shape ?? "circle" } });
  if (error) throw Error(error.code === "PGRST202" ? "RYVY avatars need the latest Ryvo database update." : error.message);
  const saved = data as { variant: number; colors: Partial<RyvyColors> | null; shape: RyvyShape; pro: boolean };
  cache.set(userId, { id: userId, ...saved });
  emit();
}

export async function clearRyvy(userId: string) {
  const { error } = await supabase().rpc("ryvo_avatar", { action: "clear", payload: {} });
  if (error) throw Error(error.message);
  const prev = cache.get(userId);
  cache.set(userId, prev ? { ...prev, variant: null, colors: null, shape: "circle" } : null);
  emit();
}

/** After paying for PRO: forget the cached look so the badge appears. */
export function refreshLook(userId: string) { cache.delete(userId); emit(); request(userId); }
