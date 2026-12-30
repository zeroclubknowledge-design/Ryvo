"use client";

import { freeDrawsOf } from "@/lib/free-draws";
import type { User } from "@supabase/supabase-js";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import { CompetitionEditAction } from "@/components/competition-edit-action";
import { AnimatedGameTitle } from "@/components/board-gallery";
import { ListSpareSheet } from "@/components/board-market";
import { Marketplace } from "@/components/marketplace";
import { Artwork, Icon } from "@/components/collection-art";
import { CollectionTopBar } from "@/components/collection-view-switch";
import { JoinCompetition } from "@/components/join-competition";
import { ShareCompetition } from "@/components/share-competition";
import { TelegramGroup } from "@/components/telegram-group";
import { fragmentLayout, money, type Competition } from "@/lib/demo";
import { artworkCount, artworkThemes, pieceCopies, pieceLabel, piecesPerArtwork, progressByArtwork, supplyOf } from "@/lib/artworks";
import { supabase } from "@/lib/supabase";
import { UniversalPiece3D } from "@/components/universal-piece-3d";
import { SectionTabs } from "@/components/section-tabs";
import { rippleFrom } from "@/components/motion/board-ripple";
import { CountTo } from "@/components/motion/count-to";
import { DrawnPiece } from "@/components/motion/drawn-piece";
import { artworkImage } from "@/lib/motion";
import { ownedAvatarPath, PROFILE_PHOTO_BUCKET } from "@/lib/profile-media";
import { PlayerFace, ProBadge, useHasRyvy } from "@/components/player-face";

const WinMoment = dynamic(() => import("@/components/motion/win-moment"), { ssr: false });

const LEADERBOARD_SIZE = 5;

/** A leaderboard player's photo (or initials), linking to their profile. */
function LeaderAvatar({ leader }: { leader: Leader }) {
  const [failed, setFailed] = useState(false);
  const ryvy = useHasRyvy(leader.id);
  const src = leader.id && ownedAvatarPath(leader.id, leader.avatar_path)
    ? supabase().storage.from(PROFILE_PHOTO_BUCKET).getPublicUrl(leader.avatar_path).data.publicUrl : null;
  const face = src && !failed
    // eslint-disable-next-line @next/next/no-img-element
    ? <img src={src} alt="" width={36} height={36} loading="lazy" onError={() => setFailed(true)} />
    : <span aria-hidden>{leader.name.slice(0, 2).toUpperCase()}</span>;
  const shown = <PlayerFace id={leader.id} size={36}>{face}</PlayerFace>;
  if (!leader.id) return <span className="live-leader-avatar">{face}</span>;
  return <Link className={`live-leader-avatar ${ryvy ? "has-ryvy" : ""}`} href={leader.you ? "/profile" : `/players/${leader.id}`} aria-label={leader.you ? "Open your profile" : `Open ${leader.name}’s profile`}>{shown}</Link>;
}

type TokenReward = { tokens: number | null; rate: number | null; winnerNo: number | null; distributed: number; cap: number };
/** RYVO tokens this win earned (pre-launch distribution, see migration 43). */
function WinnerTokens({ competitionId }: { competitionId: string }) {
  const [reward, setReward] = useState<TokenReward | null>(null);
  useEffect(() => {
    let active = true;
    let tries = 0;
    const load = () => void Promise.resolve(supabase().rpc("ryvo_token_reward", { cid: competitionId })).then(({ data, error }) => {
      if (!active || error) return;
      const r = data as TokenReward;
      if (r.tokens == null && tries++ < 3) { setTimeout(load, 2500); return; }
      setReward(r);
    }).catch(() => {});
    load();
    return () => { active = false; };
  }, [competitionId]);
  if (!reward || reward.tokens == null) return null;
  return <Link className="board-token-reward" href="/wallet" title={`Winner #${reward.winnerNo} · ${reward.rate?.toLocaleString()} RYVO per board you win`}>
    +{reward.tokens.toLocaleString()} RYVO</Link>;
}

/* The live game board. Every rule runs in the database (ryvo_board): who can
   draw, the price, the random copy, Universal pieces and finishing order. */

type Leader = { id?: string; avatar_path?: string | null; name: string; you: boolean; unique_pieces: number; best?: number; place: number | null; winner: boolean | null; artwork?: number | null };
type BoardState = {
  joined: boolean; live: boolean; ended: boolean; status: string; endsAt: string | null;
  pieces: number[]; draws: number; price: number; credits: number; remaining: number; universal: number;
  /** Copies of each piece (half the players) and every copy in the game. */
  copies?: number; supply?: number;
  free?: boolean; freeDraws?: number; freeDrawsLeft?: number;
  /** RYVO Credit price of a sealed Universal piece here (null when entry is free) and how many you hold. */
  universalPrice?: number | null; sealed?: number;
  finish: { place: number; winner: boolean; completedAt: string; artwork?: number | null } | null; leaders: Leader[];
  settlement?: { uniquePieces: number; universal: number; sparePieces?: number; winner?: boolean } | null;
};

async function play<T>(action: string, payload: Record<string, unknown>) {
  const { data, error } = await supabase().rpc("ryvo_board", { action, payload });
  if (error) {
    if (error.code === "PGRST202") throw Error("The board needs the latest Ryvo database update.");
    if (error.code === "42501") throw Error("Sign in to open your board.");
    throw Error(error.message);
  }
  return data as T;
}

const label = (i: number) => String(i + 1).padStart(2, "0");
const credit = (n: number) => `${Number(n).toLocaleString()} r/`;
const daysLeft = (endsAt: string | null) => (endsAt ? Math.max(0, Math.ceil((new Date(endsAt).getTime() - Date.now()) / 86_400_000)) : null);

export function LiveBoard({ competition: c, user, registered, onChanged, marketView=false }: { competition: Competition; user: User | null; registered: boolean; marketView?:boolean; onChanged: () => void }) {
  const [state, setState] = useState<BoardState | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"" | "draw" | "buy" | "unlock">("");
  const [confirmBuy, setConfirmBuy] = useState(false);
  const [note, setNote] = useState("");
  const [selected, setSelected] = useState<number | null>(null);
  const [selling, setSelling] = useState<number | null>(null);
  const [reveal, setReveal] = useState<number | null>(null);
  const [revision, setRevision] = useState(0);
  const [tab, setTab] = useState<"board" | "universal" | "leaders">("board");
  const [art, setArt] = useState(0);
  const refresh = useCallback(() => setRevision((v) => v + 1), []);
  const grid = useRef<HTMLDivElement>(null);
  const [gridAspect, setGridAspect] = useState(1);
  // True once the board has loaded unfinished, so only a win that happens now plays the moment.
  const playing = useRef(false);
  const [won, setWon] = useState(false);

  useEffect(() => {
    if (!user) return;
    let active = true;
    play<BoardState>("state", { competitionId: c.id })
      .then((s) => {
        if (!active) return;
        if (playing.current && s.finish?.winner) setWon(true);
        playing.current = s.joined && !s.finish;
        setState(s); setError("");
      })
      .catch((e: Error) => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [user, c.id, revision]);

  // The piece that just landed sends a small wave through the board.
  useEffect(() => {
    const el = grid.current;
    if (reveal === null || !el) return;
    const frame = requestAnimationFrame(() => { setGridAspect(el.clientWidth / Math.max(1, el.clientHeight)); void rippleFrom(el, reveal % piecesPerArtwork(c)).catch(() => {}); });
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per drawn piece; the piece count never changes during a round.
  }, [reveal]);

  // While waiting for places to fill, check now and then so the board opens by itself.
  useEffect(() => {
    if (!state || state.live || state.ended || !state.joined) return;
    const t = setInterval(() => { if (document.visibilityState === "visible") refresh(); }, 20000);
    return () => clearInterval(t);
  }, [state, refresh]);

  // 1 to 3 artworks, each with `per` pieces. Completing any one of them wins.
  const per = piecesPerArtwork(c), arts = artworkCount(c), themes = artworkThemes(c);
  const shownArt = Math.min(art, arts - 1), offset = shownArt * per;
  const fragments = fragmentLayout(per);
  const counts = Array<number>(c.total).fill(0);
  for (const p of state?.pieces ?? []) if (p >= 0 && p < c.total) counts[p]++;
  const byArt = progressByArtwork(c, counts);
  const best = Math.max(0, ...byArt);
  const unique = byArt[shownArt] ?? 0;
  const extras = counts.slice(offset, offset + per).reduce((sum, n) => sum + Math.max(0, n - 1), 0);
  const percent = Math.round((best / per) * 100);
  const supply = state?.supply ?? supplyOf(c);
  const lock = !state ? "Loading your board" : state.ended ? "This round has ended"
    : !state.live ? "Draws open when every place is filled" : state.remaining < 1 ? "Every piece has been drawn" : "";
  const short = state && state.credits < state.price;
  const days = daysLeft(state?.endsAt ?? null);

  async function draw() {
    setBusy("draw"); setError(""); setReveal(null);
    try {
      const r = await play<{ piece: number }>("draw", { competitionId: c.id, requestId: crypto.randomUUID() });
      setReveal(r.piece); setSelected(r.piece); setArt(Math.floor(r.piece / per)); refresh(); onChanged();
    } catch (e) { setError(e instanceof Error ? e.message : "The draw didn’t go through. Nothing was charged."); }
    finally { setBusy(""); }
  }
  // RYVO Credit → a sealed piece. Which piece it is gets decided only when it's unlocked.
  async function buySealed() {
    if (!state?.universalPrice) return;
    setBusy("buy"); setError(""); setNote(""); setReveal(null);
    try {
      await play("buy-universal", { competitionId: c.id, requestId: crypto.randomUUID(), expectedPrice: state.universalPrice });
      setConfirmBuy(false); setNote(state.live ? "Universal piece bought. Unlock it to see what you got." : "Universal piece bought. You can unlock it when the round goes live."); refresh(); onChanged();
    } catch (e) { setError(e instanceof Error ? e.message : "That didn’t go through. Nothing was charged."); setConfirmBuy(false); }
    finally { setBusy(""); }
  }
  async function unlock() {
    setBusy("unlock"); setError(""); setNote(""); setReveal(null);
    try {
      const r = await play<{ piece?: number; status?: string; credits?: number }>("unlock", { competitionId: c.id, requestId: crypto.randomUUID() });
      if (r.status === "refunded") setNote(`Every piece here has been drawn, so ${credit(r.credits ?? 0)} went back to your RYVO Credit.`);
      else if (typeof r.piece === "number") { setReveal(r.piece); setSelected(r.piece); setArt(Math.floor(r.piece / per)); }
      refresh(); onChanged();
    } catch (e) { setError(e instanceof Error ? e.message : "That didn’t go through."); }
    finally { setBusy(""); }
  }

  // Not registered yet (or signed out): registering and paying comes first.
  const inGame = state ? state.joined : registered;
  if (!user || !inGame) {
    return (
      <div className="dedicated-board-page live-board">
        <CollectionTopBar id={c.id} view={marketView?"marketplace":"board"} backHref="/boards" backLabel="Back to My Board"/>
        <header className="board-page-title">
          <div><h1><AnimatedGameTitle text={c.title}/><span>.</span></h1><p>{c.fee ? <>Register to get your board and {credit(c.fee * 10)} to collect its {c.total} pieces{arts > 1 ? ` across ${arts} artworks` : ""}.</> : <>Join free to get your board. Your first {freeDrawsOf(c)} draws are free.</>}</p></div>
        <CompetitionEditAction competition={c} userId={user?.id} onSaved={onChanged}/></header>
        <div className="live-board-join">
          <div className="live-board-join-art"><Artwork theme={c.theme} /><span><Icon name="boards" /> {arts > 1 ? `${arts} artworks · ${per} pieces each` : `${c.total} pieces`} · {c.winners.toLocaleString()} winner slots</span></div>
          <JoinCompetition competition={c} user={user} joined={false} onJoined={() => { refresh(); onChanged(); }} />
        </div>
        <TelegramGroup competitionId={c.id} userId={user?.id} ended={c.status === "ended"} />
        <div className="board-back-to-info"><Icon name="help" /><span>Looking for the story or rules?</span><Link className="pill-link" href={`/collection/${c.id}`}>View collectible <Icon name="arrow" /></Link></div>
      </div>
    );
  }

  if(marketView)return <div className="dedicated-board-page live-board"><CollectionTopBar id={c.id} view="marketplace" backHref={`/board/${c.id}`} backLabel="Back to My Board"/><header className="board-page-title"><div><h1>Marketplace</h1><p>{c.title} · trade pieces with players in this competition.</p></div></header><Marketplace competition={c} counts={counts} revision={revision} onChanged={()=>{refresh();onChanged()}}/></div>;

  // Universal pieces you can open here: the ones bought for this board, then any others you hold.
  const unlockable = (state?.sealed ?? 0) + (state?.universal ?? 0);
  const showUniversal = !!state && !state.ended && ((state.universalPrice != null && !state.finish) || unlockable > 0);
  // The top 5 (or every winner slot, if more), plus you if you're further back.
  const leaders = (() => {
    const all = state?.leaders ?? [];
    const top = all.slice(0, Math.max(LEADERBOARD_SIZE, c.winners));
    const you = all.findIndex((l) => l.you);
    return you >= top.length ? [...top.map((l, i) => ({ l, rank: i + 1 })), { l: all[you], rank: you + 1 }] : top.map((l, i) => ({ l, rank: i + 1 }));
  })();
  const tabs = [
    { id: "board" as const, text: "Board" },
    ...(showUniversal ? [{ id: "universal" as const, text: "Universal", count: unlockable }] : []),
    ...(leaders.length ? [{ id: "leaders" as const, text: "Leaderboard" }] : []),
  ];
  const view = tabs.some((t) => t.id === tab) ? tab : "board";

  return (
    <div className="dedicated-board-page live-board">
      <CollectionTopBar id={c.id} view="board" backHref="/boards" backLabel="Back to my boards" />
      <div className="collection-page-heading"><div className="collection-series"><span className="live-dot" /> YOUR GAME BOARD</div></div>
      <header className="board-page-title">
        <div><h1><AnimatedGameTitle text={c.title}/><span>.</span></h1><p>{arts > 1 ? `Complete any one of the ${arts} artworks.` : "Collect every piece."} Be among the first {c.winners.toLocaleString()} to finish to win.</p></div>
        <span className={`board-lifecycle ${state?.status ?? c.status}`}><i />{state?.ended ? "Round ended" : state?.live ? "Competition live" : "Registration open"}</span>
      <CompetitionEditAction competition={c} userId={user?.id} onSaved={onChanged}/></header>

      {state && !state.live && !state.ended && (
        <div className="round-waiting-note"><Icon name="time" /><p>{inGame
          ? `You’re in. Draws open when all ${c.capacity.toLocaleString()} places fill — ${c.joined.toLocaleString()} / ${c.capacity.toLocaleString()} so far. ${c.fee ? `Your ${credit(c.fee * 10)} stays in your wallet until then, and` : "Your free draws wait for you, and"} the one-month clock starts when the round goes live.`
          : `Registration is open: ${c.joined.toLocaleString()} / ${c.capacity.toLocaleString()} places filled.`}</p></div>
      )}
      <TelegramGroup competitionId={c.id} userId={user.id} joined ended={state ? state.ended : c.status === "ended"} />
      {state && !state.live && !state.ended && <ShareCompetition competition={c} user={user} waiting />}
      {state?.ended && !state.finish && state.joined && (
        <div className="board-complete-note live-settled-note" role="status"><UniversalPiece3D size={30} /><span>{!state.settlement
          ? "This round has ended. Your board is turning into Universal pieces."
          : state.settlement.universal > 0
            ? `This round has ended. Your ${state.settlement.uniquePieces} pieces became ${state.settlement.universal} Universal ${state.settlement.universal === 1 ? "piece" : "pieces"} — every 2 pieces make 1.${state.settlement.uniquePieces % 2 ? " The odd piece left over doesn’t count." : ""} Use them on your next board, or turn 10 into 1 RYVO Token in your wallet.`
            : `This round has ended. It takes 2 pieces to make 1 Universal piece, so your ${state.settlement.uniquePieces === 1 ? "1 piece" : "board"} didn’t make one this time.`}</span>
          {state.settlement && state.settlement.universal > 0 && <Link className="pill-link" href="/wallet">Open wallet</Link>}</div>
      )}
      {state?.finish && (
        <div className="board-complete-note" role="status"><Icon name={state.finish.winner ? "trophy" : "check"} /><span>{state.finish.winner
          ? `${arts > 1 && state.finish.artwork != null ? `Artwork ${state.finish.artwork + 1} complete` : "Board complete"} — you finished #${state.finish.place} and took a winner slot.`
          : `Board complete — you finished #${state.finish.place}. The winner slots were already taken.`}</span>
          {state.finish.winner && <><WinnerTokens competitionId={c.id} /><button type="button" className="pill-link" onClick={() => setWon(true)}><Icon name="replay" size={16} /> Replay</button></>}</div>
      )}
      {state?.ended && state.finish && state.settlement && (
        <div className="board-complete-note live-settled-note" role="status"><UniversalPiece3D size={30} /><span className="live-settled-text">{(() => {
            const st = state.settlement, n = st.universal, pieces = n === 1 ? "Universal piece" : "Universal pieces";
            if (st.winner) return n > 0 ? <><b>+{n} {pieces}</b><small>From {st.sparePieces ?? 0} spares · board kept</small></> : <><b>Board kept complete</b><small>Too few spares for a Universal piece.</small></>;
            return n > 0 ? <><b>+{n} {pieces}</b><small>From {st.uniquePieces} board pieces</small></> : <><b>No Universal piece this time</b><small>It takes 2 pieces to make 1.</small></>;
          })()}</span>
          {state.settlement.universal > 0 && <Link className="pill-link" href="/wallet">Open wallet</Link>}</div>
      )}

      {tabs.length > 1 && <SectionTabs label="Board sections" tabs={tabs} value={view} onChange={setTab} />}

      {view === "board" && <div role="tabpanel" id="panel-board" aria-labelledby="tab-board" className="board-tab-panel">
      <div className="board-workspace">
        <section className="board-canvas-panel" aria-label="Your board">
          <div className="board-canvas-heading"><div><Icon name="boards" /><h2>{arts > 1 ? `Artwork ${shownArt + 1}` : "Your board"}</h2><span>{per} pieces</span></div></div>
          {arts > 1 && <div className="board-art-switch" role="group" aria-label="Choose an artwork">
            {themes.map((theme, a) => (
              <button key={theme} type="button" className={a === shownArt ? "is-on" : ""} aria-pressed={a === shownArt} onClick={() => { setArt(a); setSelected(null); }}>
                <span className="board-art-thumb"><Artwork theme={theme} /></span>
                <span><b>Artwork {a + 1}</b><small>{byArt[a]} / {per}</small></span>
              </button>
            ))}
          </div>}
          <div ref={grid} className="piece-grid board-canvas-grid" style={{ display: "block", position: "relative" }}>
            <Artwork key={themes[shownArt]} theme={themes[shownArt] ?? c.theme} />
            {fragments.map((f, local) => {
              const index = offset + local;
              const has = counts[index] > 0;
              return (
                <button key={index} style={{ position: "absolute", left: `${f.x * 100}%`, top: `${f.y * 100}%`, width: `calc(${f.width * 100}% - 4px)`, height: `calc(${f.height * 100}% - 4px)` }}
                  className={`${has ? "owned" : "missing"} ${selected === index ? "piece-selected" : ""} ${reveal === index ? "piece-revealed" : ""}`}
                  aria-label={`Piece ${local + 1}${arts > 1 ? ` of artwork ${shownArt + 1}` : ""}, ${has ? `${counts[index]} owned` : "missing"}${counts[index] > 1 ? ". Tap to sell a spare" : ""}`} aria-pressed={selected === index}
                  onClick={() => { if (counts[index] > 1 && registered) setSelling(index); else setSelected(selected === index ? null : index); }}>
                  <span className="board-cell-number">{label(local)}</span>
                  <span className="board-cell-symbol">{has ? <Icon name="check" /> : "+"}</span>
                  <span className="board-cell-state">{has ? (counts[index] > 1 ? `x${counts[index]}` : "Owned") : "Missing"}</span>
                </button>
              );
            })}
          </div>
          <div className="board-canvas-footer"><div><span>{unique} collected</span><span>{extras} extra {extras === 1 ? "copy" : "copies"}</span><span>{per - unique} missing</span></div></div>
          {extras > 0 && <p className="board-sell-hint"><Icon name="marketplace" size={16} /><span>Tap an x2+ piece to sell spare copies.</span></p>}
        </section>

        <aside className="board-action-column">
          <section className="board-progress-card">
            <div className="board-progress-main">
              <div className="board-progress-ring" style={{ background: `conic-gradient(var(--ryvo-green) ${percent}%, #2a2c2a 0)` }}><span><CountTo value={percent} /><small>%</small></span></div>
              <div><strong>{best}<small> / {per}</small></strong><p>{arts > 1 ? "on your closest artwork" : "pieces collected"}</p></div>
            </div>
            <div className="board-mini-stats">
              <div><Icon name="trophy" /><b>{Math.max(0, c.winners - (c.remaining ?? c.winners))}<small> / {c.winners}</small></b><span>Winner slots filled</span></div>
              <div><Icon name="time" /><b>{state?.ended ? "Ended" : state?.live && days !== null ? <>{days}<small> days</small></> : "Not started"}</b><span>{state?.live ? "Left in the round" : "One-month round"}</span></div>
            </div>
            <div className="board-wallet-line"><Icon name="wallet" /><span>RYVO Credit</span><strong>{state ? <CountTo value={state.credits} format={credit} /> : "…"}</strong></div>
          </section>
        </aside>
      </div>

      <section className="universal-reveal-card live-draw-card" aria-live="polite">
        <div className={`universal-reveal-symbol${reveal !== null ? " is-piece" : ""}${busy === "draw" ? " is-opening" : ""}`}>{reveal !== null
          ? <DrawnPiece key={reveal} theme={themes[Math.floor(reveal / per)] ?? c.theme} fragment={fragments[reveal % per]} aspect={gridAspect} />
          : <Icon name="spark" size={40} />}</div>
        <div>
          <h2>{reveal !== null ? `You got piece ${pieceLabel(c, reveal)}.` : "Open a piece. Find your next move."}</h2>
          <p>{reveal !== null
            ? counts[reveal] > 1 ? "It’s a duplicate. Sell it or send it to a player in the Marketplace." : "A new piece for your board."
            : "Each draw takes a random copy from what’s left in this competition. You may get a duplicate."}</p>
          {state && <span className="universal-reveal-count">{state.remaining.toLocaleString()} / {supply.toLocaleString()} copies left · {state.universal} Universal {state.universal === 1 ? "piece" : "pieces"}</span>}
          <details className="board-howto"><summary>How draws work</summary><p className="piece-inventory-note">{c.fee ? <>{c.total} draws cost {credit(c.fee * 10)} in total — the credit a {money(c.fee)} entry gives you.</> : <>This competition is free: your first {state?.freeDraws ?? freeDrawsOf(c)} draws cost nothing{state?.free ? ` (${state.freeDrawsLeft ?? 0} left)` : ""}, then 100 r/ a draw.</>} Each piece has {(state?.copies ?? pieceCopies(c.capacity)).toLocaleString()} {(state?.copies ?? pieceCopies(c.capacity)) === 1 ? "copy" : "copies"}, enough for half the players{arts > 1 ? `, and completing any one of the ${arts} artworks wins` : ""}. A complete board isn’t guaranteed. If you don’t finish, every 2 pieces on your board become 1 Universal piece when the round ends.</p></details>
        </div>
        <div className="piece-draw-actions">
          <button className="primary" disabled={!!lock || !!busy || !!short} onClick={() => void draw()}>
            {busy === "draw" ? "Opening…" : lock || (short ? `You need ${credit(state!.price)}` : state!.price === 0 ? "Open a free piece" : `Open a piece · ${credit(state!.price)}`)}{!lock && !busy && !short && <Icon name="arrow" />}
          </button>
        </div>
        {error && <p className="error" role="alert">{error}</p>}
      </section>
      </div>}

      {view === "universal" && state && showUniversal && (
        <section className="universal-reveal-card live-sealed-card" role="tabpanel" id="panel-universal" aria-live="polite" aria-labelledby="live-sealed-title">
          <div className="universal-reveal-symbol"><UniversalPiece3D size={40} /></div>
          <div>
            <h2 id="live-sealed-title">{state.universalPrice != null ? "Unlock a piece with RYVO Credit." : "Unlock your Universal pieces."}</h2>
            <p>{state.universalPrice != null && <>Each Universal piece here costs {credit(state.universalPrice)}, set by this competition’s entry fee. </>}A Universal piece opens as a random copy from what’s left: a piece you’re missing or a duplicate, and no one can tell which until it opens. Or wait for other players here to sell their duplicates in the marketplace.</p>
            <span className="universal-reveal-count">{unlockable} Universal {unlockable === 1 ? "piece" : "pieces"} to unlock{state.sealed ? ` · ${state.sealed} bought for this board` : ""} · {credit(state.credits)} RYVO Credit</span>
          </div>
          <div className="piece-draw-actions">
            {state.universalPrice == null || state.finish ? null : confirmBuy ? (
              <span className="up-buy-confirm">
                <button className="lc-ghost" disabled={!!busy} onClick={() => setConfirmBuy(false)}>Cancel</button>
                <button className="primary" disabled={!!busy} onClick={() => void buySealed()}>{busy === "buy" ? "Buying…" : `Pay ${credit(state.universalPrice)}`}</button>
              </span>
            ) : (
              <button className="secondary" disabled={!!busy || state.credits < state.universalPrice} onClick={() => { setConfirmBuy(true); setNote(""); }}>
                {state.credits < state.universalPrice ? `You need ${credit(state.universalPrice)}` : `Buy a Universal piece · ${credit(state.universalPrice)}`}
              </button>
            )}
            {unlockable > 0 && (
              <button className="primary" disabled={!!busy || !state.live} onClick={() => void unlock()}>
                {busy === "unlock" ? "Unlocking…" : state.live ? `Unlock a Universal piece (${unlockable})` : "Unlocks open when the round goes live"}{!busy && state.live && <Icon name="arrow" />}
              </button>
            )}
          </div>
          {note && <p className="up-done" role="status">{note}</p>}
        </section>
      )}

      {view === "leaders" && (
        <section className="board-community live-leaders" role="tabpanel" id="panel-leaders" aria-labelledby="live-leaders-title">
          <div className="board-market-heading"><div><h2 id="live-leaders-title">Closest to winning<span>.</span></h2><p>The first {c.winners.toLocaleString()} to finish take the {c.winners === 1 ? "winner slot" : `${c.winners.toLocaleString()} winner slots`}. These are the players nearest to it.</p></div></div>
          <ol className="live-leader-list">
            {leaders.map(({ l, rank }, i) => (
              <li key={`${l.id ?? l.name}-${i}`} className={`${l.you ? "is-you" : ""}${i > 0 && rank > leaders[i - 1].rank + 1 ? " is-behind" : ""}`}>
                <span className="live-leader-rank">{l.place ? `#${l.place}` : rank}</span>
                <span className="live-leader-player"><LeaderAvatar leader={l} />{l.id ? <Link className="live-leader-name" href={l.you ? "/profile" : `/players/${l.id}`}>{l.you ? "You" : l.name}</Link> : <b>{l.you ? "You" : l.name}</b>}<ProBadge id={l.id} /></span>
                <span>{l.place ? (l.winner ? "Winner" : "Finished") : `${arts > 1 ? l.best ?? l.unique_pieces : l.unique_pieces} / ${per}`}</span>
              </li>
            ))}
          </ol>
        </section>
      )}
      {won && state?.finish && <WinMoment image={artworkImage(themes[state.finish.artwork ?? 0] ?? c.theme)} title={c.title} place={state.finish.place} onClose={() => setWon(false)} />}
      {selling !== null && <ListSpareSheet key={selling} competitionId={c.id} piece={selling} pieceName={pieceLabel(c, selling)} owned={counts[selling]} drawPrice={c.fee ? Math.round((c.fee * 10) / c.total) : 100} onClose={() => setSelling(null)} onChanged={refresh} />}
    </div>
  );
}
