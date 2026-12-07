import type { User } from "@supabase/supabase-js";
import type { Competition, DemoState } from "@/lib/demo";
import { supabase } from "@/lib/supabase";
import { lockedPrizePool } from "@/lib/prize-pool";

// Never migrate browser-owned balances or progress into a real account.
export function emptyWallet(user?: User | null): DemoState {
  return { version: 2, walletVersion: 1, ownerId: user?.id, balance: 0, cash: 0,
    earnings: 0, universal: 0, boards: {}, ledger: [], purchases: [],
    tokenProgram: { distributed: 0, awards: [] } };
}
export async function loadLiveData(user: User | null, settle = true): Promise<{ state: ReturnType<typeof emptyWallet>; competitions: Competition[]; tokens: number }> {
  const db = supabase();
  // Settle rounds that have just ended, so unfinished boards turn into Universal
  // pieces. It runs alongside the reads (never in front of them); in the rare
  // case it settled something, the data is read once more. Harmless before the
  // migration exists.
  const settled = user && settle
    ? Promise.all([db.rpc("ryvo_board_settle_due"),db.rpc("ryvo_release_piece_bids")]).then(results => results.reduce((n,r) => n+Number(r.data ?? 0),0), () => 0)
    : Promise.resolve(0);
  const [catalog, wallet, ledger, boards, entries, programme, players] = await Promise.all([
    db.from("competitions").select("definition,creator_id").eq("published", true),
    user ? db.from("wallets").select("credits,earnings,universal,tokens,member_number").eq("user_id", user.id).maybeSingle() : Promise.resolve({ data: null, error: null }),
    user ? db.from("wallet_entries").select("id,label,amount,currency,date").eq("user_id", user.id).order("date", { ascending: false }).limit(100) : Promise.resolve({ data: [], error: null }),
    user ? db.from("player_boards").select("competition_id,pieces").eq("user_id", user.id) : Promise.resolve({ data: [], error: null }),
    user ? db.from("competition_entries").select("competition_id").eq("user_id", user.id) : Promise.resolve({ data: [], error: null }),
    db.from("token_program").select("distributed").eq("id", 1).maybeSingle(),
    // Total platform players drives the population referral programme. A failed
    // count must never block the wallet; an unavailable count stays unknown.
    db.rpc("ryvo_current_economics"),
  ]);
  if (await settled > 0) return loadLiveData(user, false);
  if ([catalog, wallet, ledger, boards, entries, programme].some(result => result.error)) {
    throw new Error("We couldn’t load the latest game data. Please try again shortly.");
  }
  const state = emptyWallet(user);
  state.memberNumber = wallet.data?.member_number ? Number(wallet.data.member_number) : undefined;
  state.balance = Number(wallet.data?.credits ?? 0);
  state.earnings = Number(wallet.data?.earnings ?? 0);
  state.universal = Number(wallet.data?.universal ?? 0);
  state.ledger = ledger.data ?? [];
  // A board row is storage, not proof of payment. Only confirmed entries unlock boards:
  // an entry row exists only after a confirmed payment or a free join.
  const visibleIds = new Set((catalog.data ?? []).map(row => row.definition.id));
  const pieces = new Map((boards.data ?? []).map(row => [row.competition_id, row.pieces]));
  state.boards = Object.fromEntries((entries.data ?? []).filter(row => visibleIds.has(row.competition_id)).map(row => [row.competition_id, pieces.get(row.competition_id) ?? []]));
  state.tokenProgram = { distributed: Number(programme.data?.distributed ?? 0), awards: [] };
  state.platformPlayers = players.data ? Number(players.data.users) : undefined;
  return { state, competitions: (catalog.data ?? []).map(row => {
    const c={...row.definition,creatorId:row.creator_id} as Competition & {economyVersion?:number;fundedWinnerMicro?:number;sponsorMicro?:number;economics?:{winners:number}};
    // The prize pool: entry money already paid in, what the open places would add, plus any prize the admin or creator sponsored.
    if(c.status==='open'&&players.data&&c.economyVersion===2){const share=players.data.phaseTiming==='launch'&&c.economics?c.economics.winners:Number(players.data.winners);return {...c,prize:Math.floor(Number(c.fundedWinnerMicro??0)/10000)+Math.max(0,c.capacity-c.joined)*c.fee*share/100+Math.floor(Number(c.sponsorMicro??0)/10000)};}
    // Once the round starts, the pool is what was paid in plus the sponsored prize.
    return c.economyVersion===2?{...c,prize:lockedPrizePool(c)}:c;
  }), tokens: Number(wallet.data?.tokens ?? 0) };
}
