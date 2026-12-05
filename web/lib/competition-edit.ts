import { useEffect, useState } from "react";

import { supabase } from "@/lib/supabase";

/** Entry fees creators can pick (cents), the edit fee in RYVO Credit and free PRO edits. Set by the admin. */
export type CompetitionRules = {
  feeOptions: number[]; editFeeCredits: number; proFreeEdits: number;
  /** Free entry is always allowed; creators sponsor the prize (at least this much USDC per winner slot). */
  freeEntry?: boolean; minPrizePerWinnerMicro?: number; freeExtraDrawCredits?: number;
  /** Typed entry fees allowed (cents), the Universal piece price multiplier and the starting credit in RYVO's free competitions. */
  customFeeMin?: number; customFeeMax?: number; universalMultiplier?: number; joinCredits?: number;
  /** The signed-in account is an admin: launches are free and need no payment. */
  admin?: boolean;
};
export const DEFAULT_RULES: CompetitionRules = { feeOptions: [200, 500, 1000, 2000], editFeeCredits: 500, proFreeEdits: 3, freeEntry: true, minPrizePerWinnerMicro: 1_000_000, freeExtraDrawCredits: 100, customFeeMin: 100, customFeeMax: 100_000, universalMultiplier: 2, joinCredits: 1000, admin: false };

/** Before anyone joins every field can change. After that only the title, story and (until the draws start) artwork. */
export type EditFields = { title: string; description: string; fee?: number; capacity?: number; winners?: number; artworkPath?: string; coverPath?: string };
export type EditQuote = {
  allowed: boolean; reason: string | null; pro: boolean; freeLeft: number; proFreeEdits: number;
  creditFee: number; credits: number; walletMicro: number;
  oldLaunchMicro: number; newLaunchMicro: number; deltaMicro: number; prize: number; changed: boolean; feeOptions: number[];
  official?: boolean; sponsorMicro?: number;
  /** Players have joined: the entry fee, players and winner slots can't change. */
  locked?: boolean;
  /** The draws have started: the artwork can't change either. */
  artLocked?: boolean;
  status?: "saved";
};

function friendly(error: { code?: string; message: string }) {
  return Error(error.code === "PGRST202" ? "Competition edits need the latest database update (202612030021_competition_edits.sql)." : error.message);
}

export async function competitionRules(): Promise<CompetitionRules> {
  const { data, error } = await supabase().rpc("ryvo_competition_rules");
  if (error) throw friendly(error);
  return data as CompetitionRules;
}

/** quote: what an edit would cost and whether it's allowed. apply: save it. settings: admin only. */
export async function competitionEdit<T = EditQuote>(action: "quote" | "apply" | "settings", payload: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase().rpc("ryvo_competition_edit", { action, payload });
  if (error) throw friendly(error);
  return data as T;
}

/** The admin's rules, falling back to the defaults until the database update is applied. */
export function useCompetitionRules(refreshKey?: string) {
  const [rules, setRules] = useState<CompetitionRules>(DEFAULT_RULES);
  useEffect(() => {
    let active = true;
    competitionRules().then((r) => { if (active && r?.feeOptions?.length) setRules({ ...DEFAULT_RULES, ...r }); }).catch(() => {});
    return () => { active = false; };
  }, [refreshKey]);
  return rules;
}
