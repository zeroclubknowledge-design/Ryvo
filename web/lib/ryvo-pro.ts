import { supabase } from "@/lib/supabase";
import { waitFor, walletSubmit, type PayWallet } from "@/lib/wallet-send";

export type ProSeats = { seats: number; taken: number; left: number; priceMicro: number; days: number; monthlyCredits: number; joinTokens: number; revenuePercent: number };
export type ProMember = { seat: number; handle: string | null; wallet: string; startsAt: string; endsAt: string; active: boolean; creditMonths: number; revenueMicro: number };
export type ProTransfer = { id: string; out: boolean; handle: string; amountMicro: number; note: string | null; signature: string; at: string };
export type ProState = { seats: number; left: number; priceMicro: number; member: ProMember | null; transfers: ProTransfer[] };
export type ProStage = "preparing" | "signing" | "confirming";

export async function pro<T>(action: string, payload: Record<string, unknown> = {}) {
  const { data, error } = await supabase().rpc("ryvo_pro", { action, payload });
  if (error) throw Error(error.code === "PGRST202" ? "RYVO PRO needs the latest Ryvo database update." : error.message);
  return data as T;
}

async function post<T>(body: Record<string, unknown>) {
  const { data } = await supabase().auth.getSession();
  if (!data.session) throw Error("Sign in to continue.");
  const response = await fetch("/api/pro", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.session.access_token}` },
    body: JSON.stringify(body),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(Error(result.error || "The payment could not be completed."), { status: response.status });
  return result as T;
}

const STILL = "Your payment is still confirming on Solana. It will be recorded automatically — check back in a minute.";

/** Hands one server-built transfer to the wallet, then records it once Solana shows it. */
async function run<T extends { status: string }>(
  prepared: { transaction: string; lastValidBlockHeight: number },
  wallet: PayWallet, onStage: (s: ProStage) => void,
  check: (signature?: string) => Promise<T>, submit: (signed: string) => Promise<T>, done: (r: T) => boolean,
) {
  onStage("signing");
  const result = await walletSubmit(prepared.transaction, wallet);
  onStage("confirming");
  if ("sent" in result) {
    const found = await waitFor(() => check(result.sent), done);
    if (found) return found;
    throw Error(STILL);
  }
  try { return await submit(result.signed); }
  catch (error) {
    if ((error as { status?: number }).status === 400) throw error;
    const found = await waitFor(() => check(), done, 6);
    if (found) return found;
    throw Error(STILL);
  }
}

/** Pays $10 USDC to Ryvo for a PRO seat and claims the username. */
export async function joinPro(handle: string, expectedMicro: number, wallet: PayWallet, onStage: (s: ProStage) => void) {
  onStage("preparing");
  const prepared = await post<{ payment: { id: string }; transaction: string; lastValidBlockHeight: number }>({ action: "join-prepare", handle, expectedMicro, wallet: wallet.publicKey.toBase58() });
  const paymentId = prepared.payment.id;
  return run<{ status: string; seat?: number; handle?: string | null }>(prepared, wallet, onStage,
    (signature) => post({ action: "join-check", paymentId, signature }),
    (signed) => post({ action: "join-submit", paymentId, transaction: signed, lastValidBlockHeight: prepared.lastValidBlockHeight }),
    (r) => r.status !== "pending");
}

/** Sends USDC from this wallet straight to a RYVO PRO member's wallet. */
export async function sendToUsername(input: { handle: string; amountMicro: number; note?: string }, wallet: PayWallet, onStage: (s: ProStage) => void) {
  onStage("preparing");
  const prepared = await post<{ transfer: { id: string; handle: string }; transaction: string; lastValidBlockHeight: number }>({ action: "send-prepare", ...input, wallet: wallet.publicKey.toBase58() });
  const transferId = prepared.transfer.id;
  return run<{ status: string; signature?: string }>(prepared, wallet, onStage,
    (signature) => post({ action: "send-check", transferId, signature }),
    (signed) => post({ action: "send-submit", transferId, transaction: signed, lastValidBlockHeight: prepared.lastValidBlockHeight }),
    (r) => r.status === "sent");
}

export const proStageLabel = (s: ProStage | null) =>
  s === "preparing" ? "Preparing…" : s === "signing" ? "Approve in your wallet…" : s === "confirming" ? "Confirming on Solana…" : "";
export const usdc = (micro: number) => (micro / 1e6).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Pays for PRO from the RYVO Wallet (no Phantom needed). */
export async function activatePro(input: { handle: string; expectedMicro: number; wallet?: string }) {
  const { data, error } = await supabase().rpc("ryvo_pro_activate", { payload: { handle: input.handle, expectedMicro: String(input.expectedMicro), wallet: input.wallet ?? "" } });
  if (error) throw Error(error.code === "PGRST202" ? "RYVO PRO activation needs the latest Ryvo database update." : error.message);
  return data as { status: string; seat?: number; handle?: string | null };
}
