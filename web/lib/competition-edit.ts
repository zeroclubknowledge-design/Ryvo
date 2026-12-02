import { useEffect, useState } from "react";

import { supabase } from "@/lib/supabase";

/** Entry fees creators can pick (cents), the edit fee in RYVO Credit and free PRO edits. Set by the admin. */
export type CompetitionRules = { feeOptions: number[]; editFeeCredits: number; proFreeEdits: number };
export const DEFAULT_RULES: CompetitionRules = { feeOptions: [200, 500, 1000, 2000], editFeeCredits: 2000, proFreeEdits: 3 };

export type EditFields = { title: string; description: string; fee: number; capacity: number; winners: number };
export type EditQuote = {
  allowed: boolean; reason: string | null; pro: boolean; freeLeft: number; proFreeEdits: number;
  creditFee: number; credits: number; walletMicro: number;
  oldLaunchMicro: number; newLaunchMicro: number; deltaMicro: number; prize: number; changed: boolean; feeOptions: number[];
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
export function useCompetitionRules() {
  const [rules, setRules] = useState<CompetitionRules>(DEFAULT_RULES);
  useEffect(() => {
    let active = true;
    competitionRules().then((r) => { if (active && r?.feeOptions?.length) setRules(r); }).catch(() => {});
    return () => { active = false; };
  }, []);
  return rules;
}
