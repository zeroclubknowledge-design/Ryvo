import { supabase } from "@/lib/supabase";
import { waitFor, walletSubmit, type PayWallet } from "@/lib/wallet-send";

export type PayStage = "preparing" | "signing" | "confirming";
export type PayResult = { status: string; competitionId: string; credits?: number; signature?: string };
export type LaunchDraft = {
  title: string; description: string; artist: string; fee: number; capacity: number; winners: number;
  creatorShare: 5 | 10;
  /** Pieces per artwork (10–50); the server multiplies by the number of artworks. */
  total: number; artworkPath: string; coverPath: string;
  /** 1 to 3 uploaded artworks; the first is artworkPath. */
  artworkPaths?: string[];
  /** Free competitions only: optional X tasks players do to join (checked by RYVO for creators). */
  entryTasks?: { kind: "follow" | "like" | "repost" | "reply"; url: string; label?: string }[];
  /** USDC prize pool (micro) sponsored by the creator, or the admin's reward. Required for a creator's free competition. */
  prizeMicro?: number;
  /** RYVO's free competitions: RYVO Credit each player gets on joining (1,000 by default). */
  joinCredits?: number;
};

async function post(body: Record<string, unknown>) {
  const { data } = await supabase().auth.getSession();
  if (!data.session) throw Error("Sign in to continue.");
  const response = await fetch("/api/competitions/pay", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.session.access_token}` },
    body: JSON.stringify(body),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(Error(result.error || "The payment could not be completed."), { status: response.status });
  return result;
}

/**
 * Launch or join with USDC: the server builds the transfer, the wallet signs
 * it, the server sends, confirms and records it. If confirmation is missed
 * the payment is looked up on-chain by its reference before giving up.
 */
export async function payCompetition(
  input: { kind: "launch" | "entry"; competitionId: string; draft?: LaunchDraft; expectedMicro: number },
  wallet: PayWallet,
  onStage: (stage: PayStage) => void,
): Promise<PayResult> {
  onStage("preparing");
  const prepared = await post({ action: "prepare", ...input, wallet: wallet.publicKey.toBase58() });
  onStage("signing");
  const paymentId = prepared.payment.id as string;
  const result = await walletSubmit(prepared.transaction, wallet);
  onStage("confirming");
  const check = () => post({ action: "check", paymentId, signature: "sent" in result ? result.sent : undefined }) as Promise<PayResult>;
  if ("sent" in result) {
    // Phantom sent it: record it once Solana shows the exact transfer.
    const found = await waitFor(check, (r) => r.status !== "pending");
    if (found) return { ...found, signature: result.sent };
    throw Error("Your payment is still confirming on Solana. It will be recorded automatically — check back in a minute.");
  }
  try {
    return await post({ action: "submit", paymentId, transaction: result.signed, lastValidBlockHeight: prepared.lastValidBlockHeight });
  } catch (error) {
    // A 400 means the payment was refused before it was sent; anything else may have landed.
    if ((error as { status?: number }).status === 400) throw error;
    const found = await waitFor(check, (r) => r.status !== "pending", 6);
    if (found) return found;
    throw Error("Your payment is still confirming on Solana. It will be recorded automatically — check back in a minute.");
  }
}

/** Finishes a payment the wallet already sent (e.g. while Ryvo was in the background). */
export const resumeCompetitionPayment = (competitionId?: string, kind: "entry" | "launch" = "launch") =>
  post({ action: "resume", competitionId, kind }) as Promise<{ status: string; competitionId?: string; credits?: number }>;

export const stageLabel = (stage: PayStage | null) =>
  stage === "preparing" ? "Preparing payment…" : stage === "signing" ? "Approve in your wallet…" : stage === "confirming" ? "Confirming on Solana…" : "";

async function competitionCall<T>(action: "launch" | "join-free" | "delete" | "settings", payload: Record<string, unknown>) {
  const { data, error } = await supabase().rpc("ryvo_competition", { action, payload });
  if (error) throw Error(error.code === "PGRST202" ? "This needs the latest Ryvo database update (202612040025_free_competitions_offers.sql)." : error.message);
  return data as T;
}

/** Admins launch without a launch fee: no payment, the competition opens at once. */
export const adminLaunch = (competitionId: string, draft: LaunchDraft) => competitionCall<PayResult>("launch", { competitionId, draft });

/** Join a competition with no entry fee. */
export const joinFree = (competitionId: string) => competitionCall<PayResult>("join-free", { competitionId });

/** Admin only: hide a competition for good, refunding paid entries (and an unwon sponsored prize) to RYVO Wallets. */
export const deleteCompetition = (competitionId: string, refund: boolean, reason: string) =>
  competitionCall<{ status: string; refundedMicro: number; players: number; sponsorRefundMicro: number }>("delete", { competitionId, refund, reason });

/** Admin only: the Universal piece price is (entry credit ÷ pieces) × this multiplier. */
export const setUniversalMultiplier = (universalMultiplier: number) => competitionCall<{ universalMultiplier: number }>("settings", { universalMultiplier });
