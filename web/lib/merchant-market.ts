import { supabase } from "@/lib/supabase";
import { waitFor, walletSubmit, type PayWallet } from "@/lib/wallet-send";

/* Client side of the merchant market. Order rules live in the database
   (ryvo_merchant_market); USDC moving in or out of the treasury goes through
   /api/treasury, which builds and checks every transfer. */

export type MerchantOffer = { id: string; name: string; currency: string; rate: number; fiatMinor: number; availableMicro: number; completed: number; minutes: number | null };
export type MerchantOrder = {
  id: string; kind: "fund" | "cashout"; user_id: string; merchant_id: string; amount_micro: number; currency: string; rate_minor: number; fiat_minor: number;
  payment_id: string | null; purpose: string; source: "earnings" | "wallet" | null; user_wallet: string | null;
  bank_name: string; account_name: string; account_number: string; status: string; note: string | null;
  created_at: string; expires_at: string; paid_at: string | null; completed_at: string | null;
  merchant?: string; player?: string; competitionId?: string | null; counted?: boolean;
};
export type Payout = { id: string; asset?: "USDC" | "SOL"; exchange_order_id?:string|null; user_id: string; kind: "cashout" | "float" | "bonus" | "refund"; amount_micro: number; wallet: string; phantom_username: string | null; status: string; signature: string | null; created_at: string; paid_at: string | null; name?: string };

export const OPEN = ["awaiting_payment", "paid", "awaiting_deposit", "awaiting_merchant", "fiat_sent", "disputed"];
export const MIN_MICRO = 2_000_000;

export async function market<T>(action: string, payload: Record<string, unknown> = {}) {
  const { data, error } = await supabase().rpc("ryvo_merchant_market", { action, payload });
  if (error) throw Error(error.code === "PGRST202" ? "The merchant market needs the latest database update." : error.code === "42501" ? "Sign in to sell USDC or pay a merchant." : error.message);
  return data as T;
}

async function treasury<T>(body: Record<string, unknown>) {
  const { data } = await supabase().auth.getSession();
  if (!data.session) throw Error("Sign in to continue.");
  const response = await fetch("/api/treasury", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.session.access_token}` },
    body: JSON.stringify(body),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(Error(result.error || "The transfer could not be completed."), { status: response.status });
  return result as T;
}

export type TransferStage = "preparing" | "signing" | "confirming";
const STILL = "Your transfer is still confirming on Solana. It will be recorded automatically — check back in a minute.";

/** Sends USDC from the connected wallet to Ryvo's treasury: merchant float, or a cash-out from the wallet. */
export async function depositToTreasury(input: { kind: "float" | "wallet"; amountMicro: number } | { kind: "cashout"; orderId: string }, wallet: PayWallet, onStage: (s: TransferStage) => void) {
  onStage("preparing");
  const prepared = await treasury<{ deposit: { id: string }; transaction: string; lastValidBlockHeight: number }>({ action: "deposit-prepare", ...input, wallet: wallet.publicKey.toBase58() });
  onStage("signing");
  const result = await walletSubmit(prepared.transaction, wallet);
  onStage("confirming");
  const check = () => treasury<{ status: string }>({ action: "deposit-check", depositId: prepared.deposit.id });
  if ("sent" in result) {
    const found = await waitFor(check, (r) => r.status === "confirmed");
    if (found) return found;
    throw Error(STILL);
  }
  try {
    return await treasury<{ status: string }>({ action: "deposit-submit", depositId: prepared.deposit.id, transaction: result.signed, lastValidBlockHeight: prepared.lastValidBlockHeight });
  } catch (error) {
    if ((error as { status?: number }).status === 400) throw error;
    const found = await waitFor(check, (r) => r.status === "confirmed", 6);
    if (found) return found;
    throw Error(STILL);
  }
}

/** Admin: send a queued payout from the treasury wallet. */
export async function sendPayout(payoutId: string, wallet: PayWallet, onStage: (s: TransferStage) => void) {
  onStage("preparing");
  const prepared = await treasury<{ transaction: string; lastValidBlockHeight: number }>({ action: "payout-prepare", payoutId, wallet: wallet.publicKey.toBase58() });
  onStage("signing");
  const result = await walletSubmit(prepared.transaction, wallet);
  onStage("confirming");
  if ("signed" in result) return treasury<{ status: string }>({ action: "payout-submit", payoutId, transaction: result.signed, lastValidBlockHeight: prepared.lastValidBlockHeight });
  // Phantom sent it: record it once Solana shows the exact transfer from the treasury.
  const found = await waitFor(() => recordPayout(payoutId, result.sent), (r) => r.status === "paid");
  if (found) return found;
  throw Error(`The payout is still confirming. If it doesn’t show as sent soon, record it with signature ${result.sent}.`);
}

/** Admin: record a payout already sent in the Phantom app, by its transaction signature. */
export const recordPayout = (payoutId: string, signature: string) => treasury<{ status: string }>({ action: "payout-record", payoutId, signature });

export const transferLabel = (s: TransferStage | null) =>
  s === "preparing" ? "Preparing…" : s === "signing" ? "Approve in Phantom…" : s === "confirming" ? "Confirming on Solana…" : "";

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
export const usdc = (micro: number) => usd.format(Number(micro) / 1e6);

export const orderStatus = (o: Pick<MerchantOrder, "kind" | "status">, viewer: "player" | "merchant" = "player") => {
  const player: Record<string, string> = {
    awaiting_payment: "Waiting for your transfer", paid: "Merchant is checking", awaiting_deposit: "Send your USDC",
    awaiting_merchant: "Merchant is paying you", fiat_sent: "Check your bank", completed: "Completed", cancelled: "Cancelled",
    expired: "Expired", disputed: "Under appeal", refunded: "Refunded",
  };
  const merchant: Record<string, string> = {
    awaiting_payment: "Player is paying", paid: "Check your bank", awaiting_deposit: "Player is sending USDC",
    awaiting_merchant: "Pay the player", fiat_sent: "Waiting for the player", completed: "Completed", cancelled: "Cancelled",
    expired: "Expired", disputed: "Under appeal", refunded: "Refunded",
  };
  return (viewer === "player" ? player : merchant)[o.status] ?? o.status;
};
