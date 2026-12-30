import { supabase } from "@/lib/supabase";

/** A competition's Telegram group (migration 48). `url` is only sent to its players, its creator and admins. */
export type TelegramGroupInfo = { hasGroup: boolean; canManage: boolean; url: string | null };

async function call(action: "get" | "set", payload: Record<string, unknown>) {
  const { data, error } = await supabase().rpc("ryvo_group", { action, payload });
  if (error) throw Error(error.code === "PGRST202" ? "Telegram groups need the latest RYVO database update (202612300048_round_start_telegram.sql)." : error.message);
  return data as TelegramGroupInfo;
}

export const telegramGroup = (competitionId: string) => call("get", { competitionId });
/** An empty link removes the group. */
export const setTelegramGroup = (competitionId: string, url: string) => call("set", { competitionId, url });
