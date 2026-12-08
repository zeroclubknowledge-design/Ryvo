import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

export type GameNotice = { id: string; kind: "round" | "prize" | "wallet" | "p2p" | "admin"; title: string; body: string; href: string | null; createdAt: string; readAt: string | null };
export type GameNotices = { unread: number; items: GameNotice[] };

const EMPTY: GameNotices = { unread: 0, items: [] };
export const NOTICES_CHANGED = "ryvo-notices-change";

/** Game, wallet, P2P and admin notifications (ryvo_notices). Empty until the database has migration 37. */
export async function notices(action: "list" | "read", payload: Record<string, unknown> = {}): Promise<GameNotices> {
  const { data, error } = await supabase().rpc("ryvo_notices", { action, payload });
  if (error) {
    if (error.code === "PGRST202" || error.code === "42883") return EMPTY;
    throw Error(error.code === "42501" ? "Sign in to see your notifications." : error.message);
  }
  return (data as GameNotices) ?? EMPTY;
}

/** Live notices for the signed-in player: refreshed every 15 s while visible and whenever they change. */
export function useNotices(userId: string | null) {
  const [state, setState] = useState<{ owner: string; data: GameNotices } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!userId) return;
    let active = true;
    const load = () => { void notices("list").then(data => { if (active) { setState({ owner: userId, data }); setError(""); } }).catch(e => { if (active) setError(e instanceof Error ? e.message : "Notifications are unavailable."); }); };
    load();
    const timer = setInterval(() => { if (document.visibilityState === "visible") load(); }, 15000);
    window.addEventListener(NOTICES_CHANGED, load);
    window.addEventListener("focus", load);
    return () => { active = false; clearInterval(timer); window.removeEventListener(NOTICES_CHANGED, load); window.removeEventListener("focus", load); };
  }, [userId]);
  return { data: state?.owner === userId ? state.data : null, error };
}
