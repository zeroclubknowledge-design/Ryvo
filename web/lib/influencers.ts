import { supabase } from "@/lib/supabase";

/* RYVO Influencer 20: apply with your X username, prove the account is yours
   with a post, an admin reviews it, then you activate your link. */

export type InfluencerStatus = "none" | "draft" | "pending" | "approved" | "rejected" | "active" | "removed";
export type InfluencerApplication = {
  xUsername: string; code: string; postUrl: string | null; status: InfluencerStatus; note: string | null;
  submittedAt: string | null; activatedAt: string | null;
};
export type InfluencerState = {
  seats: number; taken: number; open: boolean; revenuePercent: number; months: number;
  username: string | null; mine: InfluencerApplication | null;
};
export type InfluencerCheck = { xUsername: string; status: InfluencerStatus; yours: boolean; seats: number; taken: number; open: boolean };
export type InfluencerReview = InfluencerApplication & {
  userId: string; ryvoUsername: string | null; email: string | null; reviewedAt: string | null;
};
export type InfluencerList = Omit<InfluencerState, "username" | "mine"> & { applications: InfluencerReview[] };

/** What we look for. Reviewed by the RYVO team on the creator's X profile. */
export const CRITERIA: [string, string][] = [
  ["2,000+ followers", "On the X account you apply with."],
  ["100+ likes per post", "On average across your last 20 posts (your own posts, not reposts)."],
  ["10+ real replies per post", "Real conversation from different people, not bots or the same few accounts."],
  ["Active this month", "At least 8 posts in the last 30 days."],
  ["An established account", "Older than 6 months."],
  ["The right audience", "You post about crypto, Solana, Web3, gaming or art."],
  ["A clean record", "No history of promoting scams or rug pulls."],
];

export const X_HANDLE = /^[a-z0-9_]{1,15}$/;
export const cleanHandle = (value: string) => value.trim().replace(/^@/, "").toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 15);

const site = () => {
  if (typeof window === "undefined") return "ryvoplayers.com";
  const host = window.location.host;
  return /localhost|127\.0\.0\.1/.test(host) ? "ryvoplayers.com" : host.replace(/^www\./, "");
};

/** The verification post. The code proves the X account belongs to this RYVO account. */
export function verificationPost(code: string, percent = 20, months = 3) {
  return [
    "I'm applying for the RYVO Influencer 20 🧩",
    "",
    `Only 20 creators will share ${percent}% of RYVO's revenue for ${months} months.`,
    "",
    "RYVO turns art into a race on @solana: collect every piece, complete the board, win USDC 💰",
    "",
    `Verifying my account: RYVO-${code}`,
    site(),
  ].join("\n");
}

export const postOnX = (text: string) => `https://x.com/intent/post?text=${encodeURIComponent(text)}`;

/** The creator's special link. /i/<username> forwards to sign-up with their referral code. */
export const influencerLink = (username: string) =>
  typeof window === "undefined" ? "" : `${window.location.origin}/i/${encodeURIComponent(username)}`;

function friendly(error: { code?: string; message: string }) {
  return Error(error.code === "PGRST202" ? "The Influencer 20 needs the latest database update (202612030022_influencer_20.sql)." : error.message);
}

export async function influencer<T = InfluencerState>(action: string, payload: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase().rpc("ryvo_influencer", { action, payload });
  if (error) throw friendly(error);
  return data as T;
}
