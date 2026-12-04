"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { RyvoSelect } from "@/components/ryvo-select";
import { supabase } from "@/lib/supabase";
import { UniversalPiece3D } from "@/components/universal-piece-3d";

/* Universal pieces: turn 10 into 1 RYVO Token, sell to players in a
   competition's marketplace for RYVO Credit, or send one straight to a player
   by username at your price (they accept and pay, or decline). They never become USDC. Unfinished boards become
   Universal pieces when their round ends (2 board pieces make 1).
   Every change runs in the database function ryvo_universal. */

type Piece = { id: string; source: string; expiresAt: string; listingId: string | null; offerId?: string | null };
type Offer = { id: string; price: number; note: string | null; expiresAt: string; createdAt: string; from?: string; to?: string; pieceId?: string };
type FromBoard = { competitionId: string; title: string; uniquePieces: number; universal: number };
type UniversalState = { pieces: Piece[]; tokenBatch?: number; tokenMicro: number; credits?: number; competitions: { id: string; title: string }[]; fromBoards?: FromBoard[]; offersIn?: Offer[]; offersOut?: Offer[]; boardPieces?: { competitionId: string; title: string; count: number }[] };
type Listing = { id: string; price: number; mine: boolean; listedAt: string };

async function call<T>(action: string, payload: Record<string, unknown> = {}) {
  const { data, error } = await supabase().rpc("ryvo_universal", { action, payload });
  if (error) throw Error(error.code === "PGRST202" ? "Universal piece swaps need the latest database update." : error.message);
  return data as T;
}

const tokens = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 4 });
const daysLeft = (iso: string) => Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000));

type Pending = { kind: "token" } | { kind: "list"; competitionId: string; price: number } | { kind: "offer"; to: string; price: number; note: string } | null;
const handleOk = (h: string) => /^[a-z0-9_.]{2,30}$/.test(h);

export function UniversalPieces({ signedIn, onChanged }: { signedIn: boolean; onChanged?: () => void }) {
  const [state, setState] = useState<UniversalState | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Pending>(null);
  const [listing, setListing] = useState(false);
  const [sending, setSending] = useState(false);
  const [toText, setToText] = useState("");
  const [noteText, setNoteText] = useState("");
  const [answering, setAnswering] = useState<string | null>(null);
  const [competitionId, setCompetitionId] = useState("");
  const [priceText, setPriceText] = useState("1000");
  const [done, setDone] = useState("");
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

  const free = state?.pieces.filter((p) => !p.listingId && !p.offerId) ?? [];
  const listed = state?.pieces.filter((p) => p.listingId) ?? [];
  const offersIn = state?.offersIn ?? [];
  const offersOut = state?.offersOut ?? [];
  const to = toText.trim().replace(/^@/, "").toLowerCase();
  const next = free[0];
  const competition = competitionId || state?.competitions[0]?.id || "";
  const price = Number(priceText) || 0;
  const batch = state?.tokenBatch ?? 10;
  const canToken = free.length >= batch;

  async function run() {
    if (!pending || !state || (pending.kind !== "token" && !next)) return;
    setBusy(true); setError(""); setDone("");
    try {
      if (pending.kind === "token") {
        await call<{ tokenMicro: number }>("to-token", {});
        setDone(`${batch} Universal pieces became 1 RYVO Token.`);
      } else if (pending.kind === "offer") {
        await call("offer", { id: next!.id, to: pending.to, price: pending.price, note: pending.note });
        setDone(`Sent to @${pending.to}. They have 7 days to accept and pay ${pending.price.toLocaleString()} r/.`);
        setSending(false); setToText(""); setNoteText("");
      } else {
        await call("list", { id: next!.id, competitionId: pending.competitionId, price: pending.price });
        setDone("Listed. Players in that competition can buy it now."); setListing(false);
      }
      setPending(null); setRevision((v) => v + 1); onChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "That didn't go through.");
      setPending(null); setRevision((v) => v + 1);
    } finally { setBusy(false); }
  }

  async function answer(offer: Offer, accept: boolean) {
    setBusy(true); setError(""); setDone("");
    try {
      if (accept) {
        await call("accept-offer", { offerId: offer.id, expectedPrice: offer.price });
        setDone(`You bought a Universal piece from @${offer.from} for ${offer.price.toLocaleString()} r/.`);
      } else {
        await call("decline-offer", { offerId: offer.id });
        setDone(`You declined @${offer.from}’s offer.`);
      }
      setAnswering(null); setRevision((v) => v + 1); onChanged?.();
    } catch (e) { setError(e instanceof Error ? e.message : "That didn't go through."); setAnswering(null); setRevision((v) => v + 1); }
    finally { setBusy(false); }
  }

  async function cancelOffer(offerId: string) {
    setBusy(true); setError("");
    try { await call("cancel-offer", { offerId }); setRevision((v) => v + 1); } catch (e) { setError(e instanceof Error ? e.message : "Couldn't cancel."); } finally { setBusy(false); }
  }

  async function cancel(listingId: string) {
    setBusy(true); setError("");
    try { await call("cancel", { listingId }); setRevision((v) => v + 1); } catch (e) { setError(e instanceof Error ? e.message : "Couldn't cancel."); } finally { setBusy(false); }
  }

  return (
    <section className="wl-section up" aria-labelledby="up-title">
      <div className="wl-section-head">
        <h2 id="up-title">Universal pieces</h2>
        <p>A Universal piece fills any slot. Keep it, or swap it below.</p>
      </div>

      {offersIn.length > 0 && (
        <div className="up-card up-offers-in" aria-labelledby="up-in-title">
          <b id="up-in-title" className="up-offers-title">Offered to you</b>
          <ul className="up-offer-list">
            {offersIn.map((o) => (
              <li key={o.id}>
                <UniversalPiece3D size={34} />
                <div className="up-offer-copy"><b>@{o.from} · {o.price.toLocaleString()} r/</b>
                  <span>{o.note ? `“${o.note}” · ` : ""}Open for {daysLeft(o.expiresAt)} more day{daysLeft(o.expiresAt) === 1 ? "" : "s"}</span></div>
                {answering === o.id ? (
                  <span className="up-buy-confirm">
                    <button className="lc-ghost" disabled={busy} onClick={() => setAnswering(null)}>Back</button>
                    <button className="primary" disabled={busy || (state?.credits ?? 0) < o.price} onClick={() => void answer(o, true)}>{busy ? "Paying…" : (state?.credits ?? 0) < o.price ? `You have ${(state?.credits ?? 0).toLocaleString()} r/` : `Pay ${o.price.toLocaleString()} r/`}</button>
                  </span>
                ) : (
                  <span className="up-buy-confirm">
                    <button className="lc-ghost" disabled={busy} onClick={() => void answer(o, false)}>Decline</button>
                    <button className="wl-chip" disabled={busy} onClick={() => setAnswering(o.id)}>Accept</button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {!state ? (
        <div className="up-card"><p className="up-muted">{error || "Loading your pieces…"}</p></div>
      ) : state.pieces.length === 0 && !state.boardPieces?.length ? (
        <div className="up-card up-empty"><UniversalPiece3D size={56} /><p className="up-muted">You have no Universal pieces right now. You get one when you join, more from referrals, and 1 for every 2 pieces on a board you don’t finish.</p></div>
      ) : (
        <div className="up-card">
          <div className="up-count">
            <UniversalPiece3D size={56} />
            <div><b>{free.length} available{listed.length ? ` · ${listed.length} listed` : ""}{offersOut.length ? ` · ${offersOut.length} offered` : ""}</b>
              <span>{next ? `Next expires in ${daysLeft(next.expiresAt)} day${daysLeft(next.expiresAt) === 1 ? "" : "s"}` : listed.length || offersOut.length ? "All your pieces are listed or offered" : "Sealed pieces open on their own board"}</span></div>
          </div>

          {next && !pending && !listing && !sending && (
            <div className="up-actions">
              <button className="up-action" disabled={busy || !canToken} onClick={() => setPending({ kind: "token" })}>
                <b>Turn {batch} into 1 RYVO Token</b><span>{canToken ? `You have ${free.length} — enough for ${Math.floor(free.length / batch)}` : `You have ${free.length} of ${batch}`}</span>
              </button>
              <button className="up-action" disabled={busy || state.competitions.length === 0} onClick={() => setListing(true)}>
                <b>List in a competition</b><span>{state.competitions.length ? "Sell to players for RYVO Credit" : "Join a competition to list"}</span>
              </button>
              <button className="up-action" disabled={busy} onClick={() => { setSending(true); setDone(""); }}>
                <b>Send to a player</b><span>Pick who gets it and set your price</span>
              </button>
            </div>
          )}

          {listing && next && !pending && (
            <div className="up-form">
              <label className="lc-field">Competition
                <RyvoSelect label="Competition" value={competition} onValueChange={setCompetitionId} options={state.competitions.map((c) => ({ value: c.id, label: c.title }))} />
              </label>
              <label className="lc-field">Price in RYVO Credit
                <input type="text" inputMode="numeric" value={priceText} onChange={(e) => setPriceText(e.target.value.replace(/\D/g, "").slice(0, 7))} aria-invalid={price < 100 || price > 1_000_000} />
                <small>{price >= 100 ? `You receive ${price.toLocaleString()} r/ in RYVO Credit when it sells.` : "Minimum 100 r/."}</small>
              </label>
              <div className="up-confirm-actions">
                <button className="lc-ghost" onClick={() => setListing(false)}>Back</button>
                <button className="primary" disabled={price < 100 || price > 1_000_000 || !competition} onClick={() => setPending({ kind: "list", competitionId: competition, price })}>Review listing</button>
              </div>
            </div>
          )}

          {sending && next && !pending && (
            <div className="up-form">
              <label className="lc-field">Player’s username
                <span className="lc-money-input"><i aria-hidden="true">@</i><input type="text" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={31} placeholder="username" value={toText} onChange={(e) => setToText(e.target.value)} aria-invalid={toText !== "" && !handleOk(to)} /></span>
                <small>They get 7 days to accept. The piece stays yours until they pay.</small>
              </label>
              <label className="lc-field">Your price in RYVO Credit
                <input type="text" inputMode="numeric" value={priceText} onChange={(e) => setPriceText(e.target.value.replace(/\D/g, "").slice(0, 7))} aria-invalid={price < 100 || price > 1_000_000} />
                <small>{price >= 100 ? `You receive ${price.toLocaleString()} r/ when they accept.` : "Minimum 100 r/."}</small>
              </label>
              <label className="lc-field">Note · optional
                <input type="text" maxLength={120} placeholder="For your board" value={noteText} onChange={(e) => setNoteText(e.target.value)} />
              </label>
              <div className="up-confirm-actions">
                <button className="lc-ghost" onClick={() => setSending(false)}>Back</button>
                <button className="primary" disabled={!handleOk(to) || price < 100 || price > 1_000_000} onClick={() => setPending({ kind: "offer", to, price, note: noteText.trim() })}>Review offer</button>
              </div>
            </div>
          )}

          {pending && (pending.kind === "token" || next) && (
            <div className="up-confirm" role="alertdialog" aria-labelledby="up-confirm-title">
              <b id="up-confirm-title">
                {pending.kind === "token" ? `Turn ${batch} Universal pieces into 1 RYVO Token?`
                  : pending.kind === "offer" ? `Offer 1 Universal piece to @${pending.to} for ${pending.price.toLocaleString()} r/?`
                  : `List 1 Universal piece for ${pending.price.toLocaleString()} r/?`}
              </b>
              <span>{pending.kind === "list" ? "You can cancel the listing until it sells." : pending.kind === "offer" ? "Only they can buy it. You can cancel until they accept." : "This can’t be undone."}</span>
              <div className="up-confirm-actions">
                <button className="lc-ghost" disabled={busy} onClick={() => setPending(null)}>Cancel</button>
                <button className="primary" disabled={busy} onClick={() => void run()}>{busy ? "Working…" : "Confirm"}</button>
              </div>
            </div>
          )}

          {listed.length > 0 && (
            <ul className="up-listed">
              {listed.map((p) => (
                <li key={p.id}><span>Listed piece · expires in {daysLeft(p.expiresAt)} days</span>
                  <button className="wl-chip" disabled={busy} onClick={() => void cancel(p.listingId!)}>Cancel listing</button></li>
              ))}
            </ul>
          )}
          {offersOut.length > 0 && (
            <ul className="up-listed">
              {offersOut.map((o) => (
                <li key={o.id}><span>Offered to @{o.to} · {o.price.toLocaleString()} r/ · {daysLeft(o.expiresAt)} days left</span>
                  <button className="wl-chip" disabled={busy} onClick={() => void cancelOffer(o.id)}>Cancel offer</button></li>
              ))}
            </ul>
          )}
          {state.boardPieces?.map((b) => (
            <p key={b.competitionId} className="up-muted">{b.count} sealed {b.count === 1 ? "piece" : "pieces"} for {b.title} · <Link href={`/board/${b.competitionId}`}>unlock on that board</Link></p>
          ))}
          {state.fromBoards?.filter((b) => b.universal > 0).map((b) => (
            <p key={b.competitionId} className="up-muted">{b.title} ended before your board was complete: your {b.uniquePieces} pieces became {b.universal} Universal {b.universal === 1 ? "piece" : "pieces"}.</p>
          ))}
          {state.tokenMicro > 0 && <p className="up-muted">You hold {tokens(state.tokenMicro / 1e6)} RYVO tokens from conversions.</p>}
          {done && <p className="up-done" role="status">{done}</p>}
          {error && <p className="lc-error" role="alert">{error}</p>}
        </div>
      )}
    </section>
  );
}

/** Universal pieces listed in one competition; joined players can buy with RYVO Credit. */
export function UniversalMarket({ competitionId, onBought }: { competitionId: string; onBought?: () => void }) {
  const [rows, setRows] = useState<Listing[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [confirming, setConfirming] = useState<string | null>(null);

  const load = useCallback(() => call<Listing[]>("market", { competitionId }).then(setRows).catch((e: Error) => setError(e.message)), [competitionId]);
  useEffect(() => {
    let active = true;
    call<Listing[]>("market", { competitionId }).then((r) => { if (active) setRows(r); }).catch((e: Error) => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [competitionId]);

  async function buy(id: string) {
    setBusy(id); setError("");
    try { await call("buy", { listingId: id }); setConfirming(null); await load(); onBought?.(); }
    catch (e) { setError(e instanceof Error ? e.message : "That piece couldn't be bought."); await load(); }
    finally { setBusy(""); }
  }

  if (!rows?.length && !error) return null;
  return (
    <section className="up-market" aria-labelledby="up-market-title">
      <h2 id="up-market-title">Universal pieces for sale</h2>
      <p className="up-muted">Each one fills any slot on your board.</p>
      <ul>
        {rows?.map((r) => (
          <li key={r.id}>
            <UniversalPiece3D size={34} />
            <b>{r.price.toLocaleString()} r/</b>
            {r.mine ? <span className="up-mine">Your listing</span> : confirming === r.id ? (
              <span className="up-buy-confirm">
                <button className="lc-ghost" disabled={!!busy} onClick={() => setConfirming(null)}>Cancel</button>
                <button className="primary" disabled={!!busy} onClick={() => void buy(r.id)}>{busy === r.id ? "Buying…" : "Confirm"}</button>
              </span>
            ) : (
              <button className="wl-chip" disabled={!!busy} onClick={() => setConfirming(r.id)}>Buy</button>
            )}
          </li>
        ))}
      </ul>
      {error && <p className="lc-error" role="alert">{error}</p>}
    </section>
  );
}
