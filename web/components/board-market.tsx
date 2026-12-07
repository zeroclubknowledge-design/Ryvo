"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import { SectionTabs } from "@/components/section-tabs";

import { supabase } from "@/lib/supabase";
import { exchange, type Book } from "@/components/piece-exchange";

/* Trading unlocked pieces on one board. During the live round a player can sell
   a spare copy (any copy beyond the one on their board) to anyone here, or send
   it to one player by username at a price or free. Every rule runs in the
   database function ryvo_board_market. */

type Listing = { id: string; piece: number; price: number; mine: boolean; seller: string; listedAt: string };
type OfferIn = { id: string; piece: number; price: number; note: string | null; expiresAt: string; from: string };
type OfferOut = { id: string; piece: number; price: number; expiresAt: string; to: string };
type MarketState = { live: boolean; credits: number; listings: Listing[]; offersIn: OfferIn[]; offersOut: OfferOut[]; spare: { piece: number; count: number }[] };
export type InboxOffer = OfferIn & { competitionId: string; title: string };

export async function market<T>(action: string, payload: Record<string, unknown> = {}) {
  const { data, error } = await supabase().rpc("ryvo_board_market", { action, payload });
  if (error) throw Error(error.code === "PGRST202" ? "Trading pieces needs the latest database update (202612040027_auto_tasks_piece_trading.sql)." : error.message);
  return data as T;
}

const label = (i: number) => `#${String(i + 1).padStart(2, "0")}`;
const credit = (n: number) => `${Number(n).toLocaleString()} r/`;
const priceText = (n: number) => (n > 0 ? credit(n) : "Free");
const daysLeft = (iso: string) => Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000));
const handleOk = (h: string) => /^[a-z0-9_.]{2,30}$/.test(h);

type Draft = { piece: number; mode: "list" | "send"; price: string; to: string; note: string; review: boolean };

export function BoardMarket({ competitionId, counts, revision, onChanged, exchange }: { competitionId: string; counts: number[]; revision: number; onChanged: () => void; exchange?: ReactNode }) {
  const [tab, setTab] = useState<"buy" | "sell" | "bids">("buy");
  const [state, setState] = useState<MarketState | null>(null);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [busy, setBusy] = useState("");
  const [confirm, setConfirm] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [onlyMissing, setOnlyMissing] = useState(true);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let active = true;
    market<MarketState>("state", { competitionId })
      .then((s) => { if (active) setState(s); })
      .catch((e: Error) => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [competitionId, revision, tick]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  useEffect(()=>{const timer=setInterval(()=>{if(document.visibilityState==="visible")reload()},15000);return()=>clearInterval(timer)},[reload]);

  async function act(key: string, action: string, payload: Record<string, unknown>, message: string) {
    setBusy(key); setError(""); setDone("");
    try { await market(action, payload); setDone(message); setConfirm(null); onChanged(); reload(); return true; }
    catch (e) { setError(e instanceof Error ? e.message : "That didn’t go through."); setConfirm(null); reload(); return false; }
    finally { setBusy(""); }
  }

  if (!state) return error ? <><p className="lc-error" role="alert">{error}</p>{exchange}</> : null;
  if (!state.live) return <>{exchange}</>;

  const others = state.listings.filter((l) => !l.mine);
  const shown = onlyMissing ? others.filter((l) => !counts[l.piece]) : others;
  const mine = state.listings.filter((l) => l.mine);
  const price = Number(draft?.price || 0);
  const to = (draft?.to ?? "").trim().replace(/^@/, "").toLowerCase();
  const draftOk = !!draft && (draft.mode === "list" ? price >= 100 && price <= 1_000_000 : handleOk(to) && price >= 0 && price <= 1_000_000);

  async function submitDraft() {
    if (!draft || !draftOk) return;
    const ok = draft.mode === "list"
      ? await act("draft", "list", { competitionId, piece: draft.piece, price }, `${label(draft.piece)} is listed for ${credit(price)}. Players here can buy it now.`)
      : await act("draft", "offer", { competitionId, piece: draft.piece, to, price, note: draft.note.trim() }, `${label(draft.piece)} sent to @${to}${price ? ` for ${credit(price)}` : " as a gift"}. They have up to 7 days to accept.`);
    if (ok) setDraft(null);
  }

  return (
    <section className="board-community live-market" aria-label="Marketplace">
      <SectionTabs label="Marketplace sections" value={tab} onChange={(t) => { setTab(t); setDone(""); setError(""); }} tabs={[
        { id: "buy", text: "Buy", count: shown.length + state.offersIn.length },
        { id: "sell", text: "Sell", count: state.spare.reduce((n, x) => n + x.count, 0) },
        ...(exchange ? [{ id: "bids" as const, text: "Prices & bids" }] : []),
      ]} />
      <p className="market-tab-intro">{tab === "buy" ? "Pieces other players here are selling. Buy one and it goes straight onto your board."
        : tab === "sell" ? "Sell or send your spare copies. The copy on your board always stays yours. Tip: tap an x2 piece on your board to sell it fast."
        : "See the market price for any piece, place a bid, or sell a spare into someone’s bid."}</p>

      {tab === "bids" && exchange}

      {tab === "buy" && state.offersIn.length > 0 && (
        <div className="lm-block" aria-labelledby="lm-in-title">
          <h3 id="lm-in-title">Sent to you</h3>
          <ul className="lm-list">
            {state.offersIn.map((o) => (
              <li key={o.id}>
                <span className="lm-piece">{label(o.piece)}</span>
                <div className="lm-copy"><b>@{o.from} · {priceText(o.price)}</b><span>{counts[o.piece] ? "You already have this piece" : "You’re missing this piece"}{o.note ? ` · “${o.note}”` : ""} · {daysLeft(o.expiresAt)} days left</span></div>
                {confirm === o.id ? (
                  <span className="up-buy-confirm">
                    <button className="lc-ghost" disabled={!!busy} onClick={() => setConfirm(null)}>Back</button>
                    <button className="primary" disabled={!!busy || state.credits < o.price} onClick={() => void act(o.id, "accept-offer", { offerId: o.id, expectedPrice: o.price }, `${label(o.piece)} from @${o.from} is on your board.`)}>
                      {busy === o.id ? "Accepting…" : state.credits < o.price ? `You have ${credit(state.credits)}` : o.price ? `Pay ${credit(o.price)}` : "Take it"}</button>
                  </span>
                ) : (
                  <span className="up-buy-confirm">
                    <button className="lc-ghost" disabled={!!busy} onClick={() => void act(o.id, "decline-offer", { offerId: o.id }, `You declined @${o.from}’s ${label(o.piece)}.`)}>Decline</button>
                    <button className="wl-chip" disabled={!!busy} onClick={() => setConfirm(o.id)}>Accept</button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {tab === "buy" && <div className="lm-block" aria-labelledby="lm-buy-title">
        <div className="lm-block-head">
          <h3 id="lm-buy-title">For sale here · {others.length}</h3>
          <label className="tk-switch"><input type="checkbox" checked={onlyMissing} onChange={(e) => setOnlyMissing(e.target.checked)} /> Only pieces I’m missing</label>
        </div>
        {shown.length ? (
          <ul className="lm-list">
            {shown.map((l) => (
              <li key={l.id}>
                <span className="lm-piece">{label(l.piece)}</span>
                <div className="lm-copy"><b>{credit(l.price)}</b><span>@{l.seller} · {counts[l.piece] ? `you have ${counts[l.piece]}` : "you’re missing it"}</span></div>
                {confirm === l.id ? (
                  <span className="up-buy-confirm">
                    <button className="lc-ghost" disabled={!!busy} onClick={() => setConfirm(null)}>Cancel</button>
                    <button className="primary" disabled={!!busy} onClick={() => void act(l.id, "buy", { listingId: l.id, expectedPrice: l.price }, `You bought ${label(l.piece)} from @${l.seller}. It’s on your board.`)}>{busy === l.id ? "Buying…" : `Pay ${credit(l.price)}`}</button>
                  </span>
                ) : (
                  <button className="wl-chip" disabled={!!busy || state.credits < l.price} onClick={() => setConfirm(l.id)}>{state.credits < l.price ? `Need ${credit(l.price)}` : "Buy"}</button>
                )}
              </li>
            ))}
          </ul>
        ) : <p className="up-muted">{others.length ? "Nothing you’re missing is for sale right now." : "Nobody here has listed a spare yet. Check back as players open more pieces."}</p>}
      </div>}

      {tab === "sell" && <div className="lm-block" aria-labelledby="lm-sell-title">
        <h3 id="lm-sell-title">Your spare pieces</h3>
        {state.spare.length ? (
          <div className="lm-spares" role="group" aria-label="Choose a spare piece">
            {state.spare.map((s) => (
              <button key={s.piece} type="button" className={`ops-chip${draft?.piece === s.piece ? " is-on" : ""}`} aria-pressed={draft?.piece === s.piece}
                onClick={() => { setDone(""); setError(""); setDraft(draft?.piece === s.piece ? null : { piece: s.piece, mode: draft?.mode ?? "list", price: draft?.price || "500", to: "", note: "", review: false }); }}>
                {label(s.piece)}<small> ×{s.count}</small>
              </button>
            ))}
          </div>
        ) : <p className="up-muted">You have no spare copies yet. When a draw or unlock gives you a piece you already have, you can sell it or send it here.</p>}

        {draft && (
          <div className="up-form lm-form">
            <div className="ops-chip-row" role="group" aria-label="How to trade it">
              {([["list", "Sell here"], ["send", "Send to a player"]] as const).map(([mode, text]) => (
                <button key={mode} type="button" className={`ops-chip${draft.mode === mode ? " is-on" : ""}`} aria-pressed={draft.mode === mode} onClick={() => setDraft({ ...draft, mode, review: false, price: mode === "list" && Number(draft.price) < 100 ? "500" : draft.price })}>{text}</button>
              ))}
            </div>
            {draft.mode === "send" && (
              <label className="lc-field">Player’s username
                <span className="lc-money-input"><i aria-hidden="true">@</i><input type="text" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={31} placeholder="username" value={draft.to} onChange={(e) => setDraft({ ...draft, to: e.target.value, review: false })} aria-invalid={draft.to !== "" && !handleOk(to)} /></span>
                <small>They must have joined this competition. They get up to 7 days to accept.</small>
              </label>
            )}
            <label className="lc-field">{draft.mode === "list" ? "Price in RYVO Credit" : "Price in RYVO Credit · 0 to send it free"}
              <input type="text" inputMode="numeric" value={draft.price} onChange={(e) => setDraft({ ...draft, price: e.target.value.replace(/\D/g, "").slice(0, 7), review: false })} aria-invalid={!draftOk && draft.price !== ""} />
              <small>{draft.mode === "list" ? (price >= 100 ? `You receive ${credit(price)} when it sells.` : "Minimum 100 r/.") : price > 0 ? `You receive ${credit(price)} when they accept.` : "Free: they just accept it."}</small>
            </label>
            {draft.mode === "send" && <label className="lc-field">Note · optional<input type="text" maxLength={120} placeholder="For your board" value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })} /></label>}
            {draft.review ? (
              <div className="up-confirm" role="alertdialog" aria-labelledby="lm-confirm-title">
                <b id="lm-confirm-title">{draft.mode === "list" ? `List ${label(draft.piece)} for ${credit(price)}?` : `Send ${label(draft.piece)} to @${to}${price ? ` for ${credit(price)}` : " for free"}?`}</b>
                <span>The piece stays on your board until {draft.mode === "list" ? "someone buys it" : "they accept"}. You can cancel before then.</span>
                <div className="up-confirm-actions">
                  <button className="lc-ghost" disabled={!!busy} onClick={() => setDraft({ ...draft, review: false })}>Back</button>
                  <button className="primary" disabled={!!busy} onClick={() => void submitDraft()}>{busy === "draft" ? "Working…" : "Confirm"}</button>
                </div>
              </div>
            ) : (
              <div className="up-confirm-actions">
                <button className="lc-ghost" onClick={() => setDraft(null)}>Cancel</button>
                <button className="primary" disabled={!draftOk} onClick={() => setDraft({ ...draft, review: true })}>{draft.mode === "list" ? "Review listing" : "Review offer"}</button>
              </div>
            )}
          </div>
        )}

        {(mine.length > 0 || state.offersOut.length > 0) && (
          <ul className="up-listed">
            {mine.map((l) => <li key={l.id}><span>{label(l.piece)} listed · {credit(l.price)}</span><button className="wl-chip" disabled={!!busy} onClick={() => void act(l.id, "cancel", { listingId: l.id }, `${label(l.piece)} is no longer listed.`)}>Cancel listing</button></li>)}
            {state.offersOut.map((o) => <li key={o.id}><span>{label(o.piece)} sent to @{o.to} · {priceText(o.price)} · {daysLeft(o.expiresAt)} days left</span><button className="wl-chip" disabled={!!busy} onClick={() => void act(o.id, "cancel-offer", { offerId: o.id }, `Offer to @${o.to} cancelled.`)}>Cancel offer</button></li>)}
          </ul>
        )}
      </div>}
      {done && <p className="up-done" role="status">{done}</p>}
      {error && <p className="lc-error" role="alert">{error}</p>}
    </section>
  );
}

/** Pieces other players have sent you, on every board — for the wallet. */
export function PieceInbox({ onChanged }: { onChanged?: () => void }) {
  const [rows, setRows] = useState<InboxOffer[] | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let active = true;
    market<InboxOffer[]>("inbox").then((r) => { if (active) setRows(r); }).catch(() => { if (active) setRows([]); });
    return () => { active = false; };
  }, [tick]);
  async function answer(o: InboxOffer, accept: boolean) {
    setBusy(o.id); setError("");
    try { await market(accept ? "accept-offer" : "decline-offer", { offerId: o.id, expectedPrice: o.price }); onChanged?.(); }
    catch (e) { setError(e instanceof Error ? e.message : "That didn’t go through."); }
    finally { setBusy(""); setTick((t) => t + 1); }
  }
  if (!rows?.length) return null;
  return (
    <div className="up-card up-offers-in" aria-labelledby="pi-title">
      <b id="pi-title" className="up-offers-title">Pieces sent to you</b>
      <ul className="lm-list">
        {rows.map((o) => (
          <li key={o.id}>
            <span className="lm-piece">{label(o.piece)}</span>
            <div className="lm-copy"><b>@{o.from} · {priceText(o.price)}</b><span><Link href={`/board/${o.competitionId}`}>{o.title}</Link>{o.note ? ` · “${o.note}”` : ""} · {daysLeft(o.expiresAt)} days left</span></div>
            <span className="up-buy-confirm">
              <button className="lc-ghost" disabled={!!busy} onClick={() => void answer(o, false)}>Decline</button>
              <button className="wl-chip" disabled={!!busy} onClick={() => void answer(o, true)}>{busy === o.id ? "…" : o.price ? `Pay ${credit(o.price)}` : "Accept"}</button>
            </span>
          </li>
        ))}
      </ul>
      {error && <p className="lc-error" role="alert">{error}</p>}
    </div>
  );
}

/**
 * Tapping a duplicate (x2, x3…) on the board opens this sheet: list spare copies
 * for other players here to buy. The copy on the board always stays.
 */
export function ListSpareSheet({ competitionId, piece, owned, drawPrice, onClose, onChanged }: { competitionId: string; piece: number; owned: number; drawPrice: number; onClose: () => void; onChanged: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [state, setState] = useState<MarketState | null>(null);
  const [loadError, setLoadError] = useState("");
  const [priceInput, setPrice] = useState("");
  const [copies, setCopies] = useState(1);
  const [review, setReview] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [tick, setTick] = useState(0);
  const [quote, setQuote] = useState<Book["prices"][number] | null | undefined>(undefined);

  useEffect(() => { const d = ref.current; d?.showModal(); return () => d?.close(); }, []);
  // RYVO's market price for this piece: the average of every active listing here.
  useEffect(() => {
    let active = true;
    exchange<Book>("state", { competitionId })
      .then((b) => { if (active) setQuote(b.prices.find((p) => p.piece === piece) ?? null); })
      .catch(() => { if (active) setQuote(null); });
    return () => { active = false; };
  }, [competitionId, piece, tick]);
  useEffect(() => {
    let active = true;
    market<MarketState>("state", { competitionId })
      .then((s) => { if (active) setState(s); })
      .catch((e: Error) => { if (active) setLoadError(e.message); });
    return () => { active = false; };
  }, [competitionId, tick]);

  const spare = state?.spare.find((s) => s.piece === piece)?.count ?? 0;
  const mine = state?.listings.filter((l) => l.mine && l.piece === piece) ?? [];
  const others = state?.listings.filter((l) => !l.mine && l.piece === piece) ?? [];
  const lowest = others.length ? Math.min(...others.map((l) => l.price)) : null;
  const marketPrice = quote?.marketPrice != null ? Number(quote.marketPrice) : null;
  const reference = Math.round(marketPrice ?? drawPrice);
  const price = Number(priceInput);
  const versus = price >= 100 && reference > 0 ? Math.round(((price - reference) / reference) * 100) : null;
  const count = Math.min(Math.max(1, copies), Math.max(1, spare));
  const ok = spare > 0 && price >= 100 && price <= 1_000_000;

  async function list() {
    setBusy("list"); setError(""); setDone("");
    let listed = 0;
    try {
      for (; listed < count; listed++) await market("list", { competitionId, piece, price });
      setDone(`${label(piece)} is listed for ${credit(price)}${listed > 1 ? ` · ${listed} copies` : ""}. Players here can buy it now.`);
    } catch (e) {
      setError(listed ? `${listed} of ${count} listed. ${e instanceof Error ? e.message : ""}` : e instanceof Error ? e.message : "That didn’t go through.");
    } finally { setBusy(""); setReview(false); setCopies(1); setTick((t) => t + 1); onChanged(); }
  }
  async function cancel(id: string) {
    setBusy(id); setError(""); setDone("");
    try { await market("cancel", { listingId: id }); setDone(`One ${label(piece)} is no longer listed.`); }
    catch (e) { setError(e instanceof Error ? e.message : "That didn’t go through."); }
    finally { setBusy(""); setTick((t) => t + 1); onChanged(); }
  }

  return (
    <dialog ref={ref} className="wl-sheet ce-sheet" aria-labelledby="ls-title" onClose={(e) => { if (!e.currentTarget.open) onClose(); }} onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}>
      <div className="wl-sheet-body ce-body">
        <h2 id="ls-title">Sell piece {label(piece)}</h2>
        <p className="ce-intro">You have {owned} copies. One stays on your board; {owned - 1 === 1 ? "the other is a spare" : `the other ${owned - 1} are spares`} you can sell to players in this competition.</p>
        {!state ? <p className="ce-muted" role="status">{loadError || "Loading the marketplace…"}</p>
          : !state.live ? <p className="ce-warn">Trading opens when the round goes live, once every place is filled. Your spares will be ready to list then.</p>
          : (
            <>
              <div className="ls-market" aria-live="polite">
                <span>RYVO market price</span>
                <strong>{quote === undefined ? "…" : credit(reference)}</strong>
                <small>{quote === undefined ? "Checking the market…"
                  : marketPrice != null ? `Average of ${quote!.asks} active ${quote!.asks === 1 ? "listing" : "listings"} for ${label(piece)} here${lowest !== null ? ` · lowest ${credit(lowest)}` : ""}`
                  : `No one has listed ${label(piece)} yet, so this is what a draw costs here.`}</small>
              </div>
              <div className="ce-locked ls-counts">
                <span><small>Spare to list</small>{spare}</span>
                <span><small>You listed</small>{mine.length}</span>
              </div>
              {spare > 0 ? (
                <>
                  <label className="lc-field">Your price per copy
                    <span className="lc-money-input"><input type="text" inputMode="numeric" autoComplete="off" placeholder={`e.g. ${Math.max(100, reference).toLocaleString()}`} value={priceInput} onChange={(e) => { setPrice(e.target.value.replace(/\D/g, "").slice(0, 7)); setReview(false); }} aria-invalid={priceInput !== "" && !ok} /><small>r/</small></span>
                    <small>{priceInput === "" ? "Set your own price, from 100 to 1,000,000 r/." : price < 100 ? "Minimum 100 r/." : `You receive ${credit(price)} for each copy that sells${versus === null || versus === 0 ? " · same as the market price" : ` · ${Math.abs(versus)}% ${versus > 0 ? "above" : "below"} the market price`}.`}</small>
                  </label>
                  {spare > 1 && (
                    <div className="lc-field"><span>Copies to list</span>
                      <div className="ops-chip-row" role="group" aria-label="Copies to list">
                        {Array.from({ length: Math.min(spare, 10) }, (_, i) => i + 1).map((n) => (
                          <button key={n} type="button" className={`ops-chip${count === n ? " is-on" : ""}`} aria-pressed={count === n} onClick={() => { setCopies(n); setReview(false); }}>{n}</button>
                        ))}
                      </div>
                    </div>
                  )}
                  {review ? (
                    <div className="up-confirm" role="alertdialog" aria-labelledby="ls-confirm">
                      <b id="ls-confirm">List {count > 1 ? `${count} copies of ` : ""}{label(piece)} for {credit(price)}{count > 1 ? " each" : ""}?</b>
                      <span>They stay on your board until someone buys them. You can cancel before then.</span>
                      <div className="up-confirm-actions">
                        <button className="lc-ghost" disabled={!!busy} onClick={() => setReview(false)}>Back</button>
                        <button className="primary" disabled={!!busy} onClick={() => void list()}>{busy === "list" ? "Listing…" : "Confirm"}</button>
                      </div>
                    </div>
                  ) : (
                    <button className="wl-sheet-primary" disabled={!ok || !!busy} onClick={() => setReview(true)}>Review listing</button>
                  )}
                </>
              ) : <p className="ce-muted">Every spare {label(piece)} is already listed or offered to a player.</p>}
              {mine.length > 0 && (
                <ul className="up-listed">
                  {mine.map((l) => <li key={l.id}><span>Listed · {credit(l.price)}</span><button className="wl-chip" disabled={!!busy} onClick={() => void cancel(l.id)}>{busy === l.id ? "…" : "Cancel"}</button></li>)}
                </ul>
              )}
            </>
          )}
        {done && <p className="up-done" role="status">{done}</p>}
        {error && <p className="lc-error" role="alert">{error}</p>}
        <Link className="wl-sheet-secondary" href={`/marketplace/${competitionId}`}>Send to a player or see bids</Link>
        <form method="dialog"><button className="wl-sheet-secondary">Close</button></form>
      </div>
    </dialog>
  );
}
