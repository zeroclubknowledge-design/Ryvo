"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { PieceInbox } from "@/components/board-market";
import { RyvoSelect } from "@/components/ryvo-select";
import { supabase } from "@/lib/supabase";
import { UniversalPiece3D } from "@/components/universal-piece-3d";

/* Universal pieces in the wallet. The only exchange is RYVO Credit → Universal
   piece, priced by the competition's entry fee. A Universal piece can't be sold
   or sent: it opens on a board you've joined as a random copy from what's left.
   The piece that comes out can then go on your board, be sold in that board's
   marketplace or be sent to a player there. Pieces also come free (joining,
   referrals, unfinished boards), and 10 free ones make 1 RYVO Token.
   Changes run in ryvo_universal and ryvo_board. */

type Piece = { id: string; source: string; expiresAt: string };
type Joined = { id: string; title: string; price: number | null; status: string; sealed: number };
type FromBoard = { competitionId: string; title: string; uniquePieces: number; universal: number };
type UniversalState = { pieces: Piece[]; tokenBatch?: number; tokenMicro: number; credits?: number; competitions: Joined[]; fromBoards?: FromBoard[]; boardPieces?: { competitionId: string; title: string; count: number }[] };

async function call<T>(action: string, payload: Record<string, unknown> = {}) {
  const { data, error } = await supabase().rpc("ryvo_universal", { action, payload });
  if (error) throw Error(error.code === "PGRST202" ? "Universal pieces need the latest database update." : error.message);
  return data as T;
}
async function buyFor(competitionId: string, expectedPrice: number) {
  const { error } = await supabase().rpc("ryvo_board", { action: "buy-universal", payload: { competitionId, expectedPrice, requestId: crypto.randomUUID() } });
  if (error) throw Error(error.message);
}

const tokens = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 4 });
const credit = (n: number) => `${n.toLocaleString()} r/`;
const daysLeft = (iso: string) => Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000));

export function UniversalPieces({ signedIn, onChanged }: { signedIn: boolean; onChanged?: () => void }) {
  const [state, setState] = useState<UniversalState | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<"buy" | "token" | null>(null);
  const [competitionId, setCompetitionId] = useState("");
  const [done, setDone] = useState<{ text: string; boardId?: string } | null>(null);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (!signedIn) return;
    let active = true;
    call<UniversalState>("state")
      .then((s) => { if (active) { setState(s); setError(""); } })
      .catch((e: Error) => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [signedIn, revision]);

  if (!signedIn) return null;

  const free = state?.pieces ?? [];
  const bound = state?.boardPieces?.reduce((n, b) => n + b.count, 0) ?? 0;
  const paid = state?.competitions.filter((c) => c.price != null) ?? [];
  const pick = paid.find((c) => c.id === competitionId) ?? paid[0];
  const credits = state?.credits ?? 0;
  const batch = state?.tokenBatch ?? 10;
  const next = free[0];

  async function run() {
    if (!pending || !state) return;
    setBusy(true); setError(""); setDone(null);
    try {
      if (pending === "buy" && pick?.price != null) {
        await buyFor(pick.id, pick.price);
        setDone({ text: `You bought a Universal piece for ${pick.title}. ${pick.status === "active" ? "Unlock it on that board to see which piece you got." : "You can unlock it on that board when the round goes live."}`, boardId: pick.id });
      } else if (pending === "token") {
        await call("to-token", {});
        setDone({ text: `${batch} Universal pieces became 1 RYVO Token.` });
      }
      setPending(null); setRevision((v) => v + 1); onChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "That didn't go through. Nothing was charged.");
      setPending(null); setRevision((v) => v + 1);
    } finally { setBusy(false); }
  }

  return (
    <section className="wl-section up" aria-labelledby="up-title">
      <div className="wl-section-head">
        <h2 id="up-title">Universal pieces</h2>
        <p>Turn RYVO Credit into Universal pieces. Each one opens as a random piece on a board you’ve joined.</p>
      </div>

      <PieceInbox onChanged={() => { setRevision((v) => v + 1); onChanged?.(); }} />

      {!state ? (
        <div className="up-card"><p className="up-muted">{error || "Loading your pieces…"}</p></div>
      ) : (
        <div className="up-card">
          <div className="up-count">
            <UniversalPiece3D size={56} />
            <div><b>{free.length + bound} {free.length + bound === 1 ? "piece" : "pieces"} to unlock</b>
              <span>{next ? `Next expires in ${daysLeft(next.expiresAt)} day${daysLeft(next.expiresAt) === 1 ? "" : "s"}` : bound ? "Bought for a board: unlock them there" : "None yet: buy one below"}</span></div>
          </div>

          {!pending && (
            paid.length ? (
              <div className="up-form">
                {paid.length > 1 && (
                  <label className="lc-field">Competition
                    <RyvoSelect label="Competition" value={pick?.id ?? ""} onValueChange={setCompetitionId} options={paid.map((c) => ({ value: c.id, label: c.title }))} />
                  </label>
                )}
                <div className="up-price-line">
                  <div><b>{credit(pick!.price!)}</b><span>{paid.length === 1 ? `For ${pick!.title} · ` : ""}set by its entry fee · you have {credit(credits)}</span></div>
                  <button className="primary" disabled={busy || credits < pick!.price!} onClick={() => { setPending("buy"); setDone(null); }}>
                    {credits < pick!.price! ? `You need ${credit(pick!.price!)}` : "Buy with RYVO Credit"}</button>
                </div>
                <small className="up-muted">It can only be unlocked on that competition’s board. Universal pieces can’t be sold or sent: unlock one first, then sell or send the piece you get from the board.</small>
              </div>
            ) : (
              <p className="up-muted">Join a paid competition to buy Universal pieces with RYVO Credit. <Link href="/explore">Find a competition</Link></p>
            )
          )}

          {pending && (
            <div className="up-confirm" role="alertdialog" aria-labelledby="up-confirm-title">
              <b id="up-confirm-title">{pending === "buy" ? `Pay ${credit(pick?.price ?? 0)} for a Universal piece for ${pick?.title}?` : `Turn ${batch} Universal pieces into 1 RYVO Token?`}</b>
              <span>{pending === "buy" ? "It opens as a random piece from what’s left on that board, new or a duplicate. If nothing is left when you unlock, the credit comes back." : "This can’t be undone."}</span>
              <div className="up-confirm-actions">
                <button className="lc-ghost" disabled={busy} onClick={() => setPending(null)}>Cancel</button>
                <button className="primary" disabled={busy} onClick={() => void run()}>{busy ? "Working…" : "Confirm"}</button>
              </div>
            </div>
          )}

          {state.boardPieces?.map((b) => (
            <p key={b.competitionId} className="up-muted">{b.count} bought for {b.title} · <Link href={`/board/${b.competitionId}`}>unlock on that board</Link></p>
          ))}
          {free.length > 0 && <p className="up-muted">{free.length} free {free.length === 1 ? "piece" : "pieces"} from joining, referrals or past boards: unlock on any board you’ve joined.{free.length >= batch && !pending ? <> Or <button className="up-inline-link" disabled={busy} onClick={() => setPending("token")}>turn {batch} into 1 RYVO Token</button>.</> : ""}</p>}
          {state.fromBoards?.filter((b) => b.universal > 0).map((b) => (
            <p key={b.competitionId} className="up-muted">{b.title} ended before your board was complete: your {b.uniquePieces} pieces became {b.universal} Universal {b.universal === 1 ? "piece" : "pieces"}.</p>
          ))}
          {state.tokenMicro > 0 && <p className="up-muted">You hold {tokens(state.tokenMicro / 1e6)} RYVO tokens from conversions.</p>}
          {done && <p className="up-done" role="status">{done.text}{done.boardId && <> <Link href={`/board/${done.boardId}`}>Open the board</Link></>}</p>}
          {error && <p className="lc-error" role="alert">{error}</p>}
        </div>
      )}
    </section>
  );
}
