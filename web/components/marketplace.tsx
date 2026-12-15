"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";

import { Artwork } from "@/components/collection-art";
import { market } from "@/components/board-market";
import { exchange, type Book } from "@/components/piece-exchange";
import { RyvoSelect } from "@/components/ryvo-select";
import { SectionTabs } from "@/components/section-tabs";
import { fragmentLayout, type Competition } from "@/lib/demo";
import { pieceLabel, piecePlace } from "@/lib/artworks";

/* The competition marketplace: one live view of every listing, every spare you
   can sell, and the price and bid book for each piece. Every trade runs in the
   database (ryvo_board_market and ryvo_piece_exchange); this only presents it. */

type Listing = { id: string; piece: number; price: number; mine: boolean; seller: string; listedAt: string };
type OfferIn = { id: string; piece: number; price: number; note: string | null; expiresAt: string; from: string };
type OfferOut = { id: string; piece: number; price: number; expiresAt: string; to: string };
type MarketState = { live: boolean; credits: number; listings: Listing[]; offersIn: OfferIn[]; offersOut: OfferOut[]; spare: { piece: number; count: number }[] };
type Bid = Book["bids"][number];
type Quote = { piece: number; market: number | null; floor: number | null; asks: number; bestBid: number | null; bids: number; last: number | null };

const tag = (i: number, c?: Competition) => (c ? pieceLabel(c, i, true) : `#${String(i + 1).padStart(2, "0")}`);
const cr = (n: number | null | undefined) => (n == null ? "—" : `${Math.round(Number(n)).toLocaleString()} r/`);
const priceText = (n: number) => (n > 0 ? cr(n) : "Free");
const ago = (iso: string) => {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  return m < 1 ? "just now" : m < 60 ? `${m}m ago` : m < 1440 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`;
};
const timeLeft = (iso: string) => {
  const m = Math.max(0, Math.round((new Date(iso).getTime() - Date.now()) / 60000));
  return m < 60 ? `${m}m` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`;
};
const daysLeft = (iso: string) => Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000));
const handleOk = (h: string) => /^[a-z0-9_.]{2,30}$/.test(h);
const versus = (price: number, ref: number | null) => (ref && ref > 0 ? Math.round(((price - ref) / ref) * 100) : null);

/** The crop of the artwork that a piece shows on the board. */
export function PieceThumb({ competition: c, piece, className = "" }: { competition?: Competition; piece: number; className?: string }) {
  if (!c) return <span className={`mk-thumb is-plain ${className}`}><b>{tag(piece, c)}</b></span>;
  const { theme, slot, per } = piecePlace(c, piece);
  const f = fragmentLayout(per)[slot];
  return (
    <span className={`mk-thumb ${className}`} aria-hidden="true">
      {f && <span className="mk-thumb-crop" style={{ width: `${100 / f.width}%`, height: `${100 / f.height}%`, left: `${(-f.x / f.width) * 100}%`, top: `${(-f.y / f.height) * 100}%` }}><Artwork theme={theme} /></span>}
    </span>
  );
}

function quotesFor(total: number, book: Book | null): Quote[] {
  return Array.from({ length: total }, (_, piece) => {
    const p = book?.prices.find((x) => x.piece === piece);
    const bids = book?.bids.filter((b) => b.piece === piece) ?? [];
    const last = book?.trades.find((t) => t.piece === piece);
    return {
      piece,
      market: p?.marketPrice != null ? Number(p.marketPrice) : null,
      floor: p?.bestAsk != null ? Number(p.bestAsk) : null,
      asks: p?.asks ?? 0,
      bestBid: bids.length ? Math.max(...bids.map((b) => b.price)) : null,
      bids: bids.length,
      last: last ? last.price : null,
    };
  });
}

export function Marketplace({ competition: c, counts, revision, onChanged}: { competition: Competition; counts: number[]; revision: number; onChanged: () => void }) {
  const [tab, setTab] = useState<"buy" | "sell" | "bids">("buy");
  const [state, setState] = useState<MarketState | null>(null);
  const [book, setBook] = useState<Book | null>(null);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [busy, setBusy] = useState("");
  const [tick, setTick] = useState(0);
  const [focus, setFocus] = useState(0);

  useEffect(() => {
    let active = true;
    Promise.allSettled([market<MarketState>("state", { competitionId: c.id }), exchange<Book>("state", { competitionId: c.id })]).then(([m, b]) => {
      if (!active) return;
      if (m.status === "fulfilled") setState(m.value);
      if (b.status === "fulfilled") setBook(b.value);
      const failed = [m, b].find((r) => r.status === "rejected") as PromiseRejectedResult | undefined;
      setError(failed && m.status === "rejected" ? (failed.reason as Error).message : "");
    });
    return () => { active = false; };
  }, [c.id, revision, tick]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  useEffect(() => { const t = setInterval(() => { if (document.visibilityState === "visible") reload(); }, 15000); return () => clearInterval(t); }, [reload]);

  async function act(key: string, run: () => Promise<unknown>, message: string) {
    setBusy(key); setError(""); setDone("");
    try { await run(); setDone(message); onChanged(); reload(); return true; }
    catch (e) { setError(e instanceof Error ? e.message : "That didn’t go through."); reload(); return false; }
    finally { setBusy(""); }
  }

  const quotes = useMemo(() => quotesFor(c.total, book), [c.total, book]);

  if (!state) return error ? <p className="lc-error" role="alert">{error}</p> : <MarketSkeleton />;

  const forSale = state.listings;
  const floor = forSale.length ? Math.min(...forSale.map((l) => l.price)) : null;
  const openBids = book?.bids.length ?? 0;
  const spareTotal = state.spare.reduce((n, s) => n + s.count, 0);
  const ctx: Ctx = { c, state, book, quotes, counts, busy, act, live: state.live, openPiece: (p) => { setFocus(p); setTab("bids"); } };

  return (
    <section className="mk" aria-label="Marketplace">
      <div className="mk-ticker" role="group" aria-label="Market summary">
        <Stat label="For sale" value={forSale.length.toLocaleString()} hint={`${new Set(forSale.map((l) => l.piece)).size} of ${c.total} pieces`} />
        <Stat label="Floor price" value={cr(floor)} hint="Cheapest listing" />
        <Stat label="Open bids" value={openBids.toLocaleString()} hint={book?.trades.length ? `${book.trades.length} recent trades` : "No trades yet"} />
        <Stat label="Your credit" value={cr(state.credits)} hint={book?.held ? `${cr(book.held)} held in bids` : "Available to spend"} accent />
      </div>

      {!state.live && <p className="mk-banner" role="status"><i aria-hidden="true" />Trading opens when every place is filled and closes when the round ends. You can browse prices; orders are paused.</p>}

      <SectionTabs label="Marketplace sections" value={tab} onChange={(t) => { setTab(t); setDone(""); setError(""); }} tabs={[
        { id: "buy", text: "Buy", count: forSale.length + state.offersIn.length },
        { id: "sell", text: "Sell", count: spareTotal },
        { id: "bids", text: "Prices & bids", count: openBids },
      ]} />

      {done && <p className="up-done" role="status">{done}</p>}
      {error && <p className="lc-error" role="alert">{error}</p>}

      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {tab === "buy" && <BuyPanel {...ctx} />}
        {tab === "sell" && <SellPanel {...ctx} />}
        {tab === "bids" && <BidsPanel {...ctx} focus={focus} setFocus={setFocus} />}
      </div>
    </section>
  );
}

type Ctx = {
  c: Competition; state: MarketState; book: Book | null; quotes: Quote[]; counts: number[]; busy: string; live: boolean;
  act: (key: string, run: () => Promise<unknown>, message: string) => Promise<boolean>;
  openPiece: (piece: number) => void;
};

function Stat({ label, value, hint, accent = false }: { label: string; value: string; hint: string; accent?: boolean }) {
  return <div className={`mk-stat${accent ? " is-accent" : ""}`}><span>{label}</span><strong>{value}</strong><small>{hint}</small></div>;
}

function MarketSkeleton() {
  return <div className="mk" aria-busy="true"><p className="visually-hidden" role="status">Loading the marketplace…</p><div className="mk-ticker is-skeleton">{[0, 1, 2, 3].map((i) => <div className="mk-stat" key={i} />)}</div><div className="mk-grid is-skeleton">{[0, 1, 2].map((i) => <div className="mk-card" key={i} />)}</div></div>;
}

function Empty({ title, children }: { title: string; children: ReactNode }) {
  return <div className="mk-empty"><span aria-hidden="true" className="mk-empty-mark" /><b>{title}</b><p>{children}</p></div>;
}

/* ------------------------------------------------------------------ Buy */

function BuyPanel({ c, state, quotes, counts, busy, act, live, openPiece }: Ctx) {
  const [view, setView] = useState<"all" | "missing" | "mine">("all");
  const [sort, setSort] = useState("low");
  const [confirm, setConfirm] = useState<string | null>(null);

  const rows = state.listings
    .filter((l) => (view === "mine" ? l.mine : view === "missing" ? !l.mine && !counts[l.piece] : true))
    .sort((a, b) => sort === "low" ? a.price - b.price : sort === "high" ? b.price - a.price : sort === "new" ? +new Date(b.listedAt) - +new Date(a.listedAt) : a.piece - b.piece || a.price - b.price);
  const missingCount = state.listings.filter((l) => !l.mine && !counts[l.piece]).length;
  const mineCount = state.listings.filter((l) => l.mine).length;

  return (
    <div className="mk-panel">
      {state.offersIn.length > 0 && (
        <section className="mk-section" aria-labelledby="mk-in">
          <header className="mk-section-head"><h3 id="mk-in">Sent to you</h3><span>{state.offersIn.length} waiting</span></header>
          <ul className="mk-rows">
            {state.offersIn.map((o) => (
              <li key={o.id} className="mk-row">
                <PieceThumb competition={c} piece={o.piece} />
                <div className="mk-row-copy"><b>{tag(o.piece, c)} from @{o.from}</b><span>{counts[o.piece] ? `You have ${counts[o.piece]}` : "You’re missing this piece"}{o.note ? ` · “${o.note}”` : ""} · {daysLeft(o.expiresAt)}d left</span></div>
                <strong className="mk-row-price">{priceText(o.price)}</strong>
                <div className="mk-row-actions">
                  {confirm === o.id ? <>
                    <button className="mk-btn is-ghost" disabled={!!busy} onClick={() => setConfirm(null)}>Back</button>
                    <button className="mk-btn is-primary" disabled={!!busy || !live || state.credits < o.price} onClick={() => void act(o.id, () => market("accept-offer", { offerId: o.id, expectedPrice: o.price }), `${tag(o.piece, c)} from @${o.from} is on your board.`).then(() => setConfirm(null))}>{busy === o.id ? "Accepting…" : o.price ? `Pay ${cr(o.price)}` : "Take it"}</button>
                  </> : <>
                    <button className="mk-btn is-ghost" disabled={!!busy || !live} onClick={() => void act(o.id, () => market("decline-offer", { offerId: o.id }), `You declined @${o.from}’s ${tag(o.piece, c)}.`)}>Decline</button>
                    <button className="mk-btn is-primary" disabled={!!busy || !live} onClick={() => setConfirm(o.id)}>Accept</button>
                  </>}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="mk-toolbar">
        <div className="mk-segment" role="group" aria-label="Show listings">
          {([["all", "All", state.listings.length], ["missing", "I’m missing", missingCount], ["mine", "My listings", mineCount]] as const).map(([id, text, n]) => (
            <button key={id} type="button" aria-pressed={view === id} className={view === id ? "is-on" : ""} onClick={() => setView(id)}>{text}<small>{n}</small></button>
          ))}
        </div>
        <RyvoSelect compact label="Sort listings" value={sort} onValueChange={setSort} options={[{ value: "low", label: "Price: low to high" }, { value: "high", label: "Price: high to low" }, { value: "new", label: "Newest first" }, { value: "piece", label: "Piece number" }]} />
      </div>

      {rows.length ? (
        <ul className="mk-grid">
          {rows.map((l) => {
            const q = quotes[l.piece];
            const diff = versus(l.price, q?.market ?? null);
            const have = counts[l.piece] ?? 0;
            const short = state.credits < l.price;
            return (
              <li key={l.id} className={`mk-card${l.mine ? " is-mine" : ""}`}>
                <button type="button" className="mk-card-art" onClick={() => openPiece(l.piece)} aria-label={`See prices and bids for piece ${tag(l.piece, c)}`}>
                  <PieceThumb competition={c} piece={l.piece} className="is-large" />
                  <span className="mk-card-tag">{tag(l.piece, c)}</span>
                  <span className={`mk-badge ${l.mine ? "is-mine" : have ? "is-have" : "is-missing"}`}>{l.mine ? "Your listing" : have ? `You have ${have}` : "Missing"}</span>
                </button>
                <div className="mk-card-body">
                  <div className="mk-card-price"><strong>{cr(l.price)}</strong>{diff !== null && <span className={diff > 0 ? "is-up" : diff < 0 ? "is-down" : ""}>{diff === 0 ? "at market" : `${diff > 0 ? "+" : "−"}${Math.abs(diff)}% vs market`}</span>}</div>
                  <p className="mk-card-meta"><span>{l.mine ? "Listed by you" : `@${l.seller}`}</span><span>{ago(l.listedAt)}</span></p>
                  {l.mine ? (
                    <button className="mk-btn is-ghost is-block" disabled={!!busy || !live} onClick={() => void act(l.id, () => market("cancel", { listingId: l.id }), `${tag(l.piece, c)} is no longer listed.`)}>{busy === l.id ? "Cancelling…" : "Cancel listing"}</button>
                  ) : confirm === l.id ? (
                    <div className="mk-confirm">
                      <button className="mk-btn is-ghost" disabled={!!busy} onClick={() => setConfirm(null)}>Back</button>
                      <button className="mk-btn is-primary" disabled={!!busy} onClick={() => void act(l.id, () => market("buy", { listingId: l.id, expectedPrice: l.price }), `You bought ${tag(l.piece, c)} from @${l.seller}. It’s on your board.`).then(() => setConfirm(null))}>{busy === l.id ? "Buying…" : `Pay ${cr(l.price)}`}</button>
                    </div>
                  ) : (
                    <button className="mk-btn is-primary is-block" disabled={!!busy || !live || short} onClick={() => setConfirm(l.id)}>{short ? `Need ${cr(l.price)}` : "Buy now"}</button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <Empty title={view === "mine" ? "You haven’t listed anything." : view === "missing" ? "Nothing you’re missing is listed." : "The market is quiet."}>
          {view === "mine" ? "List a spare copy from the Sell tab and it appears here for every player." : view === "missing" ? "Place a bid on a piece you need under Prices & bids, and sellers can fill it." : "No player has listed a spare yet. Check back as more pieces are drawn."}
        </Empty>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ Sell */

type Draft = { piece: number; mode: "list" | "send"; price: string; to: string; note: string; review: boolean };

function SellPanel({ c, state, book, quotes, busy, act, live, openPiece }: Ctx) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const mine = state.listings.filter((l) => l.mine);
  const price = Number(draft?.price || 0);
  const to = (draft?.to ?? "").trim().replace(/^@/, "").toLowerCase();
  const ok = !!draft && (draft.mode === "list" ? price >= 100 && price <= 1_000_000 : handleOk(to) && price >= 0 && price <= 1_000_000);
  const bidsFor = (piece: number) => (book?.bids ?? []).filter((b) => b.piece === piece && !b.mine).sort((a, b) => b.price - a.price);

  const start = (piece: number, mode: Draft["mode"]) => {
    const q = quotes[piece];
    const suggested = Math.max(100, Math.round(q?.market ?? q?.floor ?? 500));
    setDraft({ piece, mode, price: mode === "send" ? "0" : String(suggested), to: "", note: "", review: false });
  };

  async function submit() {
    if (!draft || !ok) return;
    const done = draft.mode === "list"
      ? await act("draft", () => market("list", { competitionId: c.id, piece: draft.piece, price }), `${tag(draft.piece, c)} is listed for ${cr(price)}. Every player here can buy it now.`)
      : await act("draft", () => market("offer", { competitionId: c.id, piece: draft.piece, to, price, note: draft.note.trim() }), `${tag(draft.piece, c)} sent to @${to}${price ? ` for ${cr(price)}` : " as a gift"}. They have 7 days to accept.`);
    if (done) setDraft(null);
  }

  const q = draft ? quotes[draft.piece] : null;
  const diff = draft ? versus(price, q?.market ?? null) : null;

  return (
    <div className="mk-panel">
      <section className="mk-section" aria-labelledby="mk-spares">
        <header className="mk-section-head"><h3 id="mk-spares">Your spare pieces</h3><span>The copy on your board always stays yours</span></header>
        {state.spare.length ? (
          <ul className="mk-spares">
            {state.spare.map((s) => {
              const sq = quotes[s.piece];
              const top = bidsFor(s.piece)[0];
              return (
                <li key={s.piece} className={`mk-spare${draft?.piece === s.piece ? " is-on" : ""}`}>
                  <button type="button" className="mk-spare-art" onClick={() => openPiece(s.piece)} aria-label={`See prices and bids for piece ${tag(s.piece, c)}`}>
                    <PieceThumb competition={c} piece={s.piece} className="is-large" />
                    <span className="mk-card-tag">{tag(s.piece, c)}</span>
                    <span className="mk-badge is-count">×{s.count} spare</span>
                  </button>
                  <dl className="mk-spare-stats">
                    <div><dt>Market</dt><dd>{cr(sq?.market)}</dd></div>
                    <div><dt>Floor</dt><dd>{cr(sq?.floor)}</dd></div>
                    <div><dt>Best bid</dt><dd className={top ? "is-bid" : ""}>{cr(top?.price)}</dd></div>
                  </dl>
                  <div className="mk-spare-actions">
                    {top && <button className="mk-btn is-bid is-block" disabled={!!busy || !live} onClick={() => void act(top.id, () => exchange("accept-bid", { competitionId: c.id, bidId: top.id, expectedPrice: top.price }), `Sold ${tag(s.piece, c)} to @${top.buyer} for ${cr(top.price)}.`)}>{busy === top.id ? "Selling…" : `Sell now · ${cr(top.price)}`}</button>}
                    <div className="mk-split">
                      <button className="mk-btn is-primary" disabled={!live} onClick={() => start(s.piece, "list")}>List</button>
                      <button className="mk-btn is-ghost" disabled={!live} onClick={() => start(s.piece, "send")}>Send</button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : <Empty title="No spare copies yet.">When a draw or unlock gives you a piece you already have, it shows up here ready to sell or send.</Empty>}
      </section>

      {draft && (
        <section className="mk-ticket" aria-labelledby="mk-ticket-title">
          <header>
            <PieceThumb competition={c} piece={draft.piece} />
            <div><p className="mk-eyebrow">{draft.mode === "list" ? "New listing" : "Send to a player"}</p><h3 id="mk-ticket-title">Piece {tag(draft.piece, c)}</h3></div>
            <div className="mk-segment is-small" role="group" aria-label="How to trade it">
              {([["list", "Sell here"], ["send", "Send"]] as const).map(([mode, text]) => (
                <button key={mode} type="button" aria-pressed={draft.mode === mode} className={draft.mode === mode ? "is-on" : ""} onClick={() => setDraft({ ...draft, mode, review: false, price: mode === "list" && Number(draft.price) < 100 ? String(Math.max(100, Math.round(q?.market ?? 500))) : draft.price })}>{text}</button>
              ))}
            </div>
          </header>
          <div className="mk-ticket-market">
            <div><span>Market price</span><b>{cr(q?.market)}</b></div>
            <div><span>Floor</span><b>{cr(q?.floor)}</b></div>
            <div><span>Best bid</span><b className="is-bid">{cr(q?.bestBid)}</b></div>
            <div><span>Last sale</span><b>{cr(q?.last)}</b></div>
          </div>
          {draft.mode === "send" && (
            <label className="mk-field">Player’s username
              <span className="mk-input"><i aria-hidden="true">@</i><input type="text" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={31} placeholder="username" value={draft.to} onChange={(e) => setDraft({ ...draft, to: e.target.value, review: false })} aria-invalid={draft.to !== "" && !handleOk(to)} /></span>
              <small>They must have joined this competition and have 7 days to accept.</small>
            </label>
          )}
          <label className="mk-field">{draft.mode === "list" ? "Your price" : "Price · 0 sends it free"}
            <span className="mk-input is-price"><input type="text" inputMode="numeric" value={draft.price} onChange={(e) => setDraft({ ...draft, price: e.target.value.replace(/\D/g, "").slice(0, 7), review: false })} aria-invalid={!ok && draft.price !== ""} /><i aria-hidden="true">r/</i></span>
            <small>{draft.mode === "list" ? (price >= 100 ? `You receive ${cr(price)} when it sells${diff === null ? "." : diff === 0 ? " · at market price." : ` · ${Math.abs(diff)}% ${diff > 0 ? "above" : "below"} market.`}` : "Minimum 100 r/.") : price > 0 ? `You receive ${cr(price)} when they accept.` : "Free: they just accept it."}</small>
          </label>
          {draft.mode === "list" && q && (q.market || q.floor || q.bestBid) ? (
            <div className="mk-quick" role="group" aria-label="Quick prices">
              {[["Match floor", q.floor], ["Market", q.market], ["Best bid", q.bestBid]].filter(([, v]) => v).map(([text, v]) => (
                <button key={text as string} type="button" onClick={() => setDraft({ ...draft, price: String(Math.max(100, Math.round(v as number))), review: false })}>{text as string}<small>{cr(v as number)}</small></button>
              ))}
            </div>
          ) : null}
          {draft.mode === "send" && <label className="mk-field">Note · optional<span className="mk-input"><input type="text" maxLength={120} placeholder="For your board" value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })} /></span></label>}
          {draft.review ? (
            <div className="mk-review" role="alertdialog" aria-labelledby="mk-review-title">
              <b id="mk-review-title">{draft.mode === "list" ? `List ${tag(draft.piece, c)} for ${cr(price)}?` : `Send ${tag(draft.piece, c)} to @${to}${price ? ` for ${cr(price)}` : " for free"}?`}</b>
              <span>The piece stays on your board until {draft.mode === "list" ? "someone buys it" : "they accept"}. You can cancel before then.</span>
              <div className="mk-split">
                <button className="mk-btn is-ghost" disabled={!!busy} onClick={() => setDraft({ ...draft, review: false })}>Back</button>
                <button className="mk-btn is-primary" disabled={!!busy} onClick={() => void submit()}>{busy === "draft" ? "Working…" : "Confirm"}</button>
              </div>
            </div>
          ) : (
            <div className="mk-split">
              <button className="mk-btn is-ghost" onClick={() => setDraft(null)}>Cancel</button>
              <button className="mk-btn is-primary" disabled={!ok} onClick={() => setDraft({ ...draft, review: true })}>{draft.mode === "list" ? "Review listing" : "Review offer"}</button>
            </div>
          )}
        </section>
      )}

      <section className="mk-section" aria-labelledby="mk-active">
        <header className="mk-section-head"><h3 id="mk-active">Your active listings</h3><span>{mine.length + state.offersOut.length} open</span></header>
        {mine.length || state.offersOut.length ? (
          <ul className="mk-rows">
            {mine.map((l) => {
              const d = versus(l.price, quotes[l.piece]?.market ?? null);
              return (
                <li key={l.id} className="mk-row">
                  <PieceThumb competition={c} piece={l.piece} />
                  <div className="mk-row-copy"><b>{tag(l.piece, c)} · for sale</b><span>Listed {ago(l.listedAt)}{d !== null ? ` · ${d === 0 ? "at market" : `${Math.abs(d)}% ${d > 0 ? "above" : "below"} market`}` : ""}</span></div>
                  <strong className="mk-row-price">{cr(l.price)}</strong>
                  <div className="mk-row-actions"><button className="mk-btn is-ghost" disabled={!!busy || !live} onClick={() => void act(l.id, () => market("cancel", { listingId: l.id }), `${tag(l.piece, c)} is no longer listed.`)}>{busy === l.id ? "…" : "Cancel"}</button></div>
                </li>
              );
            })}
            {state.offersOut.map((o) => (
              <li key={o.id} className="mk-row">
                <PieceThumb competition={c} piece={o.piece} />
                <div className="mk-row-copy"><b>{tag(o.piece, c)} · sent to @{o.to}</b><span>{daysLeft(o.expiresAt)} days left to accept</span></div>
                <strong className="mk-row-price">{priceText(o.price)}</strong>
                <div className="mk-row-actions"><button className="mk-btn is-ghost" disabled={!!busy || !live} onClick={() => void act(o.id, () => market("cancel-offer", { offerId: o.id }), `Offer to @${o.to} cancelled.`)}>{busy === o.id ? "…" : "Cancel"}</button></div>
              </li>
            ))}
          </ul>
        ) : <p className="mk-muted">Nothing listed. Pick a spare above to list it for every player here, or send it to one player.</p>}
      </section>
    </div>
  );
}

/* ------------------------------------------------------------------ Prices & bids */

function BidsPanel({ c, state, book, quotes, counts, busy, act, live, focus, setFocus }: Ctx & { focus: number; setFocus: (p: number) => void }) {
  const [sort, setSort] = useState("piece");
  const [price, setPrice] = useState("");
  const [review, setReview] = useState<{ key: string; run: () => Promise<unknown>; text: string; message: string } | null>(null);

  const q = quotes[focus];
  const asks = state.listings.filter((l) => l.piece === focus);
  const bids: Bid[] = (book?.bids ?? []).filter((b) => b.piece === focus);
  const trades = (book?.trades ?? []).filter((t) => t.piece === focus).slice(0, 8);
  const myBids = (book?.bids ?? []).filter((b) => b.mine);
  const canFill = (book?.spare ?? state.spare).some((s) => s.piece === focus && s.count > 0);
  const amount = Number(price);
  const valid = /^\d+$/.test(price) && amount >= 100 && amount <= 1_000_000;

  // Price levels: listings and bids grouped by price, deepest level sets the bar scale.
  const levels = (prices: number[], dir: 1 | -1) => [...prices.reduce((m, p) => m.set(p, (m.get(p) ?? 0) + 1), new Map<number, number>())].sort((a, b) => (a[0] - b[0]) * dir).slice(0, 8);
  const askLevels = levels(asks.map((a) => a.price), 1);
  const bidLevels = levels(bids.map((b) => b.price), -1);
  const depth = Math.max(1, ...askLevels.map((l) => l[1]), ...bidLevels.map((l) => l[1]));

  const rows = [...quotes].sort((a, b) => {
    const v = (x: number | null) => x ?? -1;
    return sort === "market" ? v(b.market) - v(a.market) : sort === "bid" ? v(b.bestBid) - v(a.bestBid) : sort === "active" ? b.asks + b.bids - (a.asks + a.bids) : a.piece - b.piece;
  });

  async function confirm() {
    if (!review) return;
    const ok = await act(review.key, review.run, review.message);
    if (ok) { setReview(null); setPrice(""); }
  }

  return (
    <div className="mk-bids">
      <section className="mk-section mk-table-wrap" aria-labelledby="mk-prices">
        <header className="mk-section-head">
          <h3 id="mk-prices">Every piece</h3>
          <RyvoSelect compact label="Sort pieces" value={sort} onValueChange={setSort} options={[{ value: "piece", label: "Piece number" }, { value: "market", label: "Highest market price" }, { value: "bid", label: "Highest bid" }, { value: "active", label: "Most active" }]} />
        </header>
        <div className="mk-table" role="table" aria-label="Prices for every piece">
          <div className="mk-tr is-head" role="row"><span role="columnheader">Piece</span><span role="columnheader">Market</span><span role="columnheader">Floor</span><span role="columnheader">Best bid</span><span role="columnheader" className="is-wide">Depth</span></div>
          {rows.map((r) => (
            <button key={r.piece} type="button" role="row" className={`mk-tr${r.piece === focus ? " is-on" : ""}`} aria-selected={r.piece === focus} onClick={() => { setFocus(r.piece); setReview(null); }}>
              <span role="cell" className="mk-td-piece"><PieceThumb competition={c} piece={r.piece} /><b>{tag(r.piece, c)}</b>{counts[r.piece] ? <small className="is-have">×{counts[r.piece]}</small> : <small>Missing</small>}</span>
              <span role="cell">{cr(r.market)}</span>
              <span role="cell">{cr(r.floor)}</span>
              <span role="cell" className={r.bestBid ? "is-bid" : ""}>{cr(r.bestBid)}</span>
              <span role="cell" className="is-wide mk-td-depth">{r.asks > 0 && <i className="is-ask" style={{ width: `${Math.min(100, r.asks * 18)}%` }} />}{r.bids > 0 && <i className="is-bid" style={{ width: `${Math.min(100, r.bids * 18)}%` }} />}<small>{r.asks || r.bids ? `${r.asks} ask${r.asks === 1 ? "" : "s"} · ${r.bids} bid${r.bids === 1 ? "" : "s"}` : "No orders"}</small></span>
            </button>
          ))}
        </div>
      </section>

      <section className="mk-detail" aria-labelledby="mk-detail-title">
        <header className="mk-detail-head">
          <PieceThumb competition={c} piece={focus} className="is-hero" />
          <div>
            <p className="mk-eyebrow">{c.title}</p>
            <h3 id="mk-detail-title">Piece {tag(focus, c)}</h3>
            <p className="mk-muted">{counts[focus] ? `You hold ${counts[focus]} ${counts[focus] === 1 ? "copy" : "copies"}` : "Not on your board yet"}</p>
          </div>
        </header>
        <div className="mk-ticket-market">
          <div><span>Market price</span><b>{cr(q?.market)}</b></div>
          <div><span>Floor</span><b>{cr(q?.floor)}</b></div>
          <div><span>Best bid</span><b className="is-bid">{cr(q?.bestBid)}</b></div>
          <div><span>Last sale</span><b>{cr(q?.last)}</b></div>
        </div>

        <div className="mk-book" aria-label="Order book">
          <div className="mk-book-side is-ask">
            <h4>Asks <small>sell orders</small></h4>
            {askLevels.length ? askLevels.map(([p, n]) => <p key={p}><i style={{ width: `${(n / depth) * 100}%` }} /><b>{cr(p)}</b><span>{n}</span></p>) : <p className="is-empty">No asks</p>}
          </div>
          <div className="mk-book-side is-bid">
            <h4>Bids <small>buy orders</small></h4>
            {bidLevels.length ? bidLevels.map(([p, n]) => <p key={p}><i style={{ width: `${(n / depth) * 100}%` }} /><b>{cr(p)}</b><span>{n}</span></p>) : <p className="is-empty">No bids</p>}
          </div>
        </div>

        <div className="mk-ticket is-inline">
          <label className="mk-field">Place a bid
            <span className="mk-input is-price"><input type="text" inputMode="numeric" value={price} onChange={(e) => { setPrice(e.target.value.replace(/\D/g, "").slice(0, 7)); setReview(null); }} placeholder={String(Math.max(100, Math.round(q?.bestBid ?? q?.market ?? 100)))} autoComplete="off" /><i aria-hidden="true">r/</i></span>
            <small>Your credit is held until a seller fills it, you cancel, or it expires (24h or round end). Available {cr(book?.credits ?? state.credits)}.</small>
          </label>
          <button className="mk-btn is-primary is-block" disabled={!live || !valid || amount > (book?.credits ?? state.credits) || !!busy} onClick={() => setReview({ key: "bid", run: () => exchange("bid", { competitionId: c.id, piece: focus, price: amount, requestId: crypto.randomUUID() }), text: `Hold ${cr(amount)} to bid on ${tag(focus, c)}?`, message: "Bid placed. Your credit is held until a seller fills it, you cancel, or it expires." })}>{amount > (book?.credits ?? state.credits) ? "Not enough credit" : "Review bid"}</button>
        </div>

        {bids.some((b) => !b.mine) && (
          <div className="mk-subsection">
            <h4>Sell into a bid</h4>
            <ul className="mk-rows is-compact">
              {bids.filter((b) => !b.mine).sort((a, b) => b.price - a.price).map((b) => (
                <li key={b.id} className="mk-row">
                  <div className="mk-row-copy"><b>@{b.buyer}</b><span>Expires in {timeLeft(b.expiresAt)}</span></div>
                  <strong className="mk-row-price is-bid">{cr(b.price)}</strong>
                  <div className="mk-row-actions"><button className="mk-btn is-bid" disabled={!!busy || !live || !canFill} onClick={() => setReview({ key: b.id, run: () => exchange("accept-bid", { competitionId: c.id, bidId: b.id, expectedPrice: b.price }), text: `Sell one spare ${tag(focus, c)} for ${cr(b.price)}?`, message: "Piece sold. RYVO Credit added to your wallet." })}>{canFill ? "Sell" : "No spare"}</button></div>
                </li>
              ))}
            </ul>
          </div>
        )}

        {review && (
          <div className="mk-review" role="alertdialog" aria-labelledby="mk-bid-review">
            <b id="mk-bid-review">{review.text}</b>
            <div className="mk-split">
              <button className="mk-btn is-ghost" disabled={!!busy} onClick={() => setReview(null)}>Back</button>
              <button className="mk-btn is-primary" disabled={!!busy} onClick={() => void confirm()}>{busy ? "Confirming…" : "Confirm"}</button>
            </div>
          </div>
        )}

        <div className="mk-subsection">
          <h4>Recent sales</h4>
          {trades.length ? <ul className="mk-trades">{trades.map((t, i) => <li key={i}><b>{cr(t.price)}</b><time dateTime={t.at}>{ago(t.at)}</time></li>)}</ul> : <p className="mk-muted">No sales of {tag(focus, c)} yet.</p>}
        </div>
      </section>

      <section className="mk-section mk-mybids" aria-labelledby="mk-mybids">
        <header className="mk-section-head"><h3 id="mk-mybids">Your open bids</h3><span>{book?.held ? `${cr(book.held)} held` : "Nothing held"}</span></header>
        {myBids.length ? (
          <ul className="mk-rows">
            {myBids.map((b) => (
              <li key={b.id} className="mk-row">
                <PieceThumb competition={c} piece={b.piece} />
                <div className="mk-row-copy"><b>{tag(b.piece, c)}</b><span>Expires {new Date(b.expiresAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</span></div>
                <strong className="mk-row-price is-bid">{cr(b.price)}</strong>
                <div className="mk-row-actions"><button className="mk-btn is-ghost" disabled={!!busy} onClick={() => void act(b.id, () => exchange("cancel-bid", { competitionId: c.id, bidId: b.id }), "Bid cancelled. Held credit returned.")}>{busy === b.id ? "…" : "Cancel"}</button></div>
              </li>
            ))}
          </ul>
        ) : <p className="mk-muted">No open bids. Pick a piece above and place one.</p>}
      </section>
    </div>
  );
}
