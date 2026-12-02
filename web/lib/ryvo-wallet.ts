import { supabase } from "@/lib/supabase";

/** The RYVO Wallet: USDC held by Ryvo for the player. Every change runs in ryvo_wallet(). */
export type RyvoWalletState = {
  availableMicro: number; reservedMicro: number; credits: number; handle: string | null;
  withdrawals: { id: string; amountMicro: number; wallet: string; status: "queued" | "paid"; at: string; signature: string | null }[];
  activity: { id: string; amountMicro: number; kind: string; reference: string; at: string }[];
};

export async function ryvoWallet<T>(action: string, payload: Record<string, unknown> = {}) {
  const { data, error } = await supabase().rpc("ryvo_wallet", { action, payload });
  if (error) {
    if (error.code === "PGRST202") throw Error("The RYVO Wallet needs the latest Ryvo database update.");
    throw Error(error.message);
  }
  return data as T;
}

/** "12.5" → 12_500_000 micro-USDC, or NaN when it isn't a cent-exact amount. */
export function toMicro(text: string) {
  if (!/^\d{1,9}(\.\d{0,2})?$/.test(text.trim())) return NaN;
  return Math.round(Number(text) * 100) * 10_000;
}
export const usdcText = (micro: number) => (micro / 1e6).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const cleanAmount = (text: string) => text.replace(/[^0-9.]/g, "").replace(/(\..*)\./g, "$1").replace(/(\.\d{2})\d+$/, "$1");
