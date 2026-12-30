"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import type { User } from "@supabase/supabase-js";

import { BackIconLink, BackLink } from "@/components/back-button";
import { Artwork, Icon } from "@/components/collection-art";
import { CollectionTopBar } from "@/components/collection-view-switch";
import { CollectionOpening } from "@/components/collection-opening";
import { WalletPage } from "@/components/wallet-page";
import { PlayerCommunity, PlayerNotificationBell, FollowingUpdates, GameNoticesFeed } from "@/components/player-community";
import { BoardGallery, AnimatedGameTitle } from "@/components/board-gallery";
import { CompetitionEditAction } from "@/components/competition-edit-action";
import { LiveBoard } from "@/components/live-board";
import { P2PMarket } from "@/components/p2p-market";
import { JoinCompetition } from "@/components/join-competition";
import { LiveCreate } from "@/components/live-create";
import { ProPage, ProPopup } from "@/components/ryvo-pro";
import { InfluencerPage } from "@/components/influencer-program";
import { TasksPage } from "@/components/ryvo-tasks";
import { ShareCompetition } from "@/components/share-competition";
import { TelegramGroup } from "@/components/telegram-group";
import { applyRememberedReferral } from "@/lib/referral";
import { LiquidGlass } from "@/components/premium/liquid-glass";
import { EditProfile } from "@/components/edit-profile";
import { NavigationFeedback } from "@/components/navigation-feedback";
import { PlayerAvatar, PlayerProfile } from "@/components/player-profile";
import { ReferralsPage } from "@/components/referrals-page";
import { RyvoSelect } from "@/components/ryvo-select";
import { SectionTabs } from "@/components/section-tabs";
import { exploreGroups, type ExploreTab } from "@/lib/explore-groups";
import { TokenWalletCard } from "@/components/token-experience";

import { credit, entryLabel, money, type Competition, type DemoState } from "@/lib/demo";
import {
  clearSnapshot,
  getServerSnapshot,
  patchSnapshotUser,
  readSnapshot,
  subscribeSnapshot,
  writeSnapshot,
  readStoredCatalog,
} from "@/lib/live-cache";
import { loadLiveData } from "@/lib/live-data";
import { artworkCount, artworkThemes, pieceCopies, piecesPerArtwork } from "@/lib/artworks";
import dynamic from "next/dynamic";
import { completedBoards, levelFor, levelProgress } from "@/lib/levels";
import { supabase } from "@/lib/supabase";

const ArtworkDeck = dynamic(() => import("@/components/motion/artwork-deck"), { ssr: false, loading: () => <div className="art-deck-wait" aria-hidden="true" /> });

type View =
  | "explore"
  | "boards"
  | "wallet"
  | "referrals"
  | "p2p"
  | "notifications"
  | "players"
  | "profile"
  | "create"
  | "edit-profile"
  | "pro"
  | "influencers"
  | "tasks";

type Live = {
  userId: string | null;
  state: DemoState;
  catalog: Competition[];
  tokens: number;
};

const navigation = [
  ["explore", "Explore"],
  ["boards", "My Board"],
  ["create", "Create"],
  ["referrals", "Invite"],
  ["profile", "Profile"],
] as const;

const pathFor = (view: View) =>
  view === "p2p" ? "/wallet" : view === "edit-profile" ? "/profile/edit" : `/${view}`;

export function LiveRyvoApp({
  initialView = "explore",
  collectionId,
  boardView = false,
  marketView = false,
  playerId,
}: {
  initialView?: View;
  collectionId?: string;
  boardView?: boolean;
  marketView?: boolean;
  playerId?: string;
}) {
  const router = useRouter();
  // Last known account, read through an external store so navigating between
  // routes never empties the balance while the refresh is in flight.
  const cached = useSyncExternalStore(subscribeSnapshot, readSnapshot, getServerSnapshot);
  const owner = useRef<string | null | undefined>(undefined);
  const [account, setAccount] = useState<User | null | undefined>(undefined);
  const [live, setLive] = useState<Live | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [filter, setFilter] = useState("All collections");
  const [exploreTab, setExploreTab] = useState<ExploreTab>("trending");

  useEffect(() => {
    let active = true;

    const read = async () => {
      setError("");
      try {
        const db = supabase();
        // The session stored in this browser answers instantly; the database
        // still checks it on every read, so nothing is trusted that shouldn't be.
        const { data, error: authError } = await db.auth.getSession();
        if (authError) throw authError;
        const current = data.session?.user ?? null;
        if (!active) return;
        owner.current = current?.id ?? null;
        setAccount(current);
        const result = await loadLiveData(current);
        if (!active) return;
        const next: Live = {
          userId: current?.id ?? null,
          state: result.state,
          catalog: result.competitions,
          tokens: result.tokens,
        };
        setLive(next);
        writeSnapshot({ ...next, user: current });
      } catch {
        if (active) setError("We couldn’t load the latest game data. Please try again shortly.");
      }
    };

    void read();
    const refreshVisible = () => { if (document.visibilityState === "visible") void read(); };
    window.addEventListener("focus", refreshVisible);
    const boardTimer = ["boards","wallet","referrals","tasks"].includes(initialView) ? setInterval(refreshVisible, 30000) : undefined;
    window.addEventListener("ryvo-wallet-change",refreshVisible);
    let unsubscribe: (() => void) | undefined;
    try {
      const { data } = supabase().auth.onAuthStateChange((event, session) => {
        if (!active) return;
        setAccount(session?.user ?? null);
        if (event === "SIGNED_OUT") {
          owner.current = null;
          setLive(null);
          clearSnapshot();
        } else if (event === "SIGNED_IN" && owner.current !== (session?.user.id ?? null)) {
          owner.current = session?.user.id ?? null;
          setRetry(value => value + 1);
        }
      });
      unsubscribe = () => data.subscription.unsubscribe();
    } catch {}
    return () => {
      active = false;
      unsubscribe?.();
      window.removeEventListener("focus", refreshVisible);
      window.removeEventListener("ryvo-wallet-change",refreshVisible);
      if (boardTimer) clearInterval(boardTimer);
    };
  }, [retry, initialView]);

  // An invite link remembered before sign-up is applied once the player is signed in.
  const signedInId = account?.id;
  const signedInName = String(account?.user_metadata?.username ?? "");
  useEffect(() => {
    if (!signedInId) return;
    void applyRememberedReferral(signedInId, signedInName, async (code) => {
      const {error}=await supabase().rpc("ryvo_apply_referral",{code});
      if(error)throw error;
    });
  }, [signedInId, signedInName]);

  const currentId = account !== undefined ? (account?.id ?? null) : (cached?.userId ?? null);
  const data: Live | null =
    live && live.userId === currentId
      ? live
      : cached && cached.userId === currentId
        ? { userId: cached.userId, state: cached.state, catalog: cached.catalog, tokens: cached.tokens }
        : null;
  const user = account !== undefined ? account : (cached?.user ?? null);

  const state = data?.state ?? null;
  const remembered = useSyncExternalStore(subscribeSnapshot, readStoredCatalog, () => null);
  const catalog = data?.catalog ?? remembered ?? [];
  const catalogLoading = !data && !remembered && !error;
  const tokens = data?.tokens ?? 0;
  const price = state ? state.balance.toLocaleString() : "—";

  const completed = state ? completedBoards(state, catalog) : 0;
  const level = levelFor(completed);
  const players = state?.platformPlayers ?? 0;

  const detail = catalog.find(c => c.id === collectionId);
  const filtered = catalog.filter(c => filter === "All collections" || filter === (c.category === "Abstract Art" ? "Abstract" : c.category));
  const groups = exploreGroups(filtered);
  const shown = groups[exploreTab];
  const boards = state ? catalog.filter(c => Object.hasOwn(state.boards,c.id)).length : 0;
  const ledger = state?.ledger ?? [];

  const acceptUser = (next: User) => {
    setAccount(next);
    patchSnapshotUser(next);
  };

  const logout = async () => {
    setError("");
    try {
      const { error: signOutError } = await supabase().auth.signOut();
      if (signOutError) throw signOutError;
      router.push("/signin");
    } catch {
      setError("Unable to sign out. Please try again.");
    }
  };

  const accountLink = (
    <Link className="primary" href={`/signup?next=${pathFor(initialView)}`}>
      Create your account <Icon name="arrow" />
    </Link>
  );

  const paymentNote = (
    <p className="live-service-note">
      Pay for challenges with USDC or by bank transfer to an approved merchant, and cash out the same way on P2P.
      Swaps are not available yet.
    </p>
  );

  const active = initialView === "edit-profile" || initialView === "players" ? "profile" : initialView;

  return (
    <div className="app-shell">
      <a className="skip-to-game" href="#ryvo-content">
        Skip to game
      </a>
      <LiquidGlass as="nav" className="floating-taskbar" aria-label="App navigation" bezel={14} refraction={28}>
        {navigation.map(([key, label]) => (
          <Link
            key={key}
            href={pathFor(key)}
            aria-label={label}
            aria-current={active === key ? "page" : undefined}
            className={active === key ? "active" : ""}
            onClick={e=>{const icon=e.currentTarget.querySelector("svg,img");if(icon&&!window.matchMedia("(prefers-reduced-motion: reduce)").matches)icon.animate([{transform:"translateY(0) rotate(0)"},{transform:"translateY(-6px) rotate(-12deg)",offset:.35},{transform:"translateY(1px) rotate(8deg)",offset:.7},{transform:"translateY(0) rotate(0)"}],{duration:420,easing:"ease-out"})}}
          >
            {key === "create" ? (
              <Image className="taskbar-ryvo-logo" src="/ryvo-logo.png" alt="" width={28} height={28} />
            ) : (
              <Icon name={key} />
            )}
            <span className="taskbar-label">{label}</span>
            <NavigationFeedback active={active === key} />
          </Link>
        ))}
      </LiquidGlass>
      <div className="workspace">
        <header className="topbar">
          <Link href="/" className="app-brand">
            <Image src="/ryvo-logo.png" alt="" width={38} height={38} />
            <b>Ryvo</b>
          </Link>
          <div className="breadcrumb">
            Your next round awaits
          </div>
          <div className="top-actions">
            <Link className="balance-pill" href="/wallet">
              <span className="currency-symbol"><span className="credit-symbol-ink">r/</span></span>
              {price}
            </Link>
            <PlayerNotificationBell userId={user?.id??null}/>
            <Link href="/profile" className="avatar" aria-label="Open your profile">
              <PlayerAvatar user={user} />
            </Link>
          </div>
        </header>
        {initialView !== "pro" && <ProPopup user={user} />}
        <main id="ryvo-content" tabIndex={-1}>
          {collectionId && <CollectionOpening key={collectionId} board={boardView} />}

          {error && (
            <div className="live-status" role="alert">
              <p>{error}</p>
              <button className="secondary" onClick={() => setRetry(value => value + 1)}>
                Try again
              </button>
            </div>
          )}

          {collectionId ? (
            !data ? (
              <div className="live-loading" role="status">
                Getting your game ready…
              </div>
            ) : (
              boardView && detail ? (
                <LiveBoard key={`${detail.id}:${user?.id ?? "guest"}`} competition={detail} user={user} marketView={marketView} registered={Boolean(state?.boards[detail.id])} onChanged={() => setRetry(value => value + 1)} />
              ) : <>
                {detail ? <CollectionTopBar id={detail.id} view="collectible" backHref="/explore" backLabel="Back to explore" /> : <BackLink href="/explore" ariaLabel="Back to explore" />}
                {detail ? (
                  <section className="live-collection">
                    <div className={`live-collection-art${artworkCount(detail) > 1 ? " is-deck" : ""}`}>
                      {artworkCount(detail) > 1 ? <ArtworkDeck themes={artworkThemes(detail)} /> : <Artwork theme={detail.theme} />}
                    </div>
                    <div className="competition-title-row"><h1><AnimatedGameTitle text={detail.title}/></h1><CompetitionEditAction competition={detail} userId={user?.id} onSaved={() => setRetry(value => value + 1)}/></div>
                    <p>{detail.description}</p>
                    <div className="live-facts">
                      <span>
                        Registration<b>{entryLabel(detail.fee)}</b>
                      </span>
                      <span>
                        Players<b>{detail.joined} / {detail.capacity}</b>
                      </span>
                      <span>
                        Prize pool<b>{money(detail.prize)}</b>
                      </span>
                    </div>
                    <p>
                      {artworkCount(detail) > 1 ? `${artworkCount(detail)} artworks · ${piecesPerArtwork(detail)} pieces each · finish any one to win` : `${detail.total} pieces`} · {detail.winners} winner slots · {pieceCopies(detail.capacity).toLocaleString()} copies of each piece
                    </p>
                    <JoinCompetition
                      competition={detail}
                      user={user}
                      joined={state ? Boolean(state.boards[detail.id]) : user && !error ? undefined : false}
                      onJoined={() => setRetry(value => value + 1)}
                    />
                    <TelegramGroup competitionId={detail.id} userId={user?.id} joined={!!state?.boards[detail.id]} ended={detail.status === "ended"} />
                    <ShareCompetition competition={detail} user={user} />
                  </section>
                ) : (
                  <Empty
                    title="This competition is unavailable."
                    text="Explore the latest challenges to find your next game."
                    href="/explore"
                    label="Explore challenges"
                  />
                )}
              </>
            )
          ) : (
            <>
              {initialView === "explore" && (
                <>
                  <div className="play-home-heading explore-heading">
                    <h1><AnimatedGameTitle text="Let’s play."/></h1>
                    <RyvoSelect
                      label="Filter challenges"
                      value={filter}
                      onValueChange={setFilter}
                      options={["All collections", "3D Art", "Abstract", "Digital Art"].map(value => ({
                        value,
                        label: value === "Abstract" ? "Abstract Art" : value,
                      }))}
                    />
                  </div>
                  <SectionTabs<ExploreTab>
                    label="Competitions"
                    value={exploreTab}
                    onChange={setExploreTab}
                    tabs={[
                      { id: "trending", text: "Trending", count: groups.trending.length },
                      { id: "new", text: "New", count: groups.new.length },
                      { id: "past", text: "Past", count: groups.past.length },
                    ]}
                  />
                  <p className="explore-tab-note">
                    {exploreTab === "trending" ? "Live rounds filling up fastest." : exploreTab === "new" ? "Freshly launched challenges, newest first." : "Finished rounds and their final prize pools."}
                  </p>
                  {catalogLoading ? (
                    <div className="collection-grid" aria-busy="true">
                      <p className="visually-hidden" role="status">Loading challenges…</p>
                      {[0, 1].map(i => (
                        <div className="live-game-card is-skeleton" key={i} aria-hidden="true">
                          <div />
                          <h2><span /></h2>
                          <p><span /></p>
                          <b><span /></b>
                          <span className="pill-link" />
                        </div>
                      ))}
                    </div>
                  ) : shown.length ? (
                    <div className="collection-grid" role="tabpanel" id={`panel-${exploreTab}`} aria-labelledby={`tab-${exploreTab}`}>
                      {shown.map((competition, index) => (
                        <Link className="live-game-card" href={`/collection/${competition.id}`} key={competition.id}>
                          <div>
                            <Artwork theme={competition.theme} priority={index < 2} />
                          </div>
                          <h2>{competition.title}</h2>
                          <p>
                            {competition.joined} / {competition.capacity} players · {artworkCount(competition) > 1 ? `${artworkCount(competition)} artworks` : `${competition.total} pieces`}
                          </p>
                          <b>{money(competition.prize)}<small> prize pool</small></b>
                          <span className="pill-link">
                            View challenge <Icon name="arrow" />
                          </span>
                        </Link>
                      ))}
                    </div>
                  ) : (
                    <Empty
                      title={error ? "Challenges are taking a moment." : exploreTab === "past" ? "No finished rounds yet." : "The next race starts here."}
                      text={
                        error
                          ? "Try again to load the latest competitions."
                          : exploreTab === "past"
                            ? "Competitions show up here once their round ends."
                            : "New competitions will appear here when creators launch them."
                      }
                    />
                  )}
                </>
              )}

              {initialView === "boards" && (
                <>
                  <h1 className="player-page-title"><AnimatedGameTitle text="Boards"/></h1>
                  {boards ? (
                    <BoardGallery boards={state?.boards ?? {}} catalog={catalog} userId={user?.id} onSaved={() => setRetry(value => value + 1)}/>
                  ) : (
                    <Empty
                      title="Your first board is waiting."
                      text="Join a competition to begin collecting."
                      href="/explore"
                      label="Explore challenges"
                    />
                  )}
                </>
              )}

              {(initialView === "wallet" || initialView === "p2p") && (
                <>
                  {initialView === "p2p" ? (
                    <header className="p2p-head">
                      <BackIconLink href="/wallet" ariaLabel="Back to wallet" />
                      <div>
                        <h1><AnimatedGameTitle text="P2P"/></h1>
                        <p>Buy and sell with approved merchants</p>
                      </div>
                    </header>
                  ) : (
                    <div className="page-heading">
                      <div>
                        <h1><AnimatedGameTitle text="Your wallet."/></h1>
                        <p className="subheading">Your RYVO Wallet, RYVO Credit and Phantom balance.</p>
                      </div>
                    </div>
                  )}
                  {initialView === "p2p" ? (
                    <>
                      <P2PMarket />
                    </>
                  ) : (
                    <>
                      <WalletPage
                        creditBalance={price}
                        activity={ledger}
                        signedIn={Boolean(user)}
                        tokenCard={state && !error ? <TokenWalletCard state={state} earned={tokens} /> : null}
                      />
                    </>
                  )}
                  {paymentNote}
                  {!user && accountLink}
                </>
              )}

              {initialView === "notifications" && (
                <section className="player-notifications">
                  <header className="notification-page-heading">
                  <div className="play-home-heading">
                    <h1><AnimatedGameTitle text="Notifications."/></h1>
                  </div>
                  <p className="subheading notification-intro">Your game, collection and wallet updates.</p>
                  </header>
                  <GameNoticesFeed userId={user?.id??null}/>
                  <FollowingUpdates userId={user?.id??null}/>
                  {ledger.length ? (
                    <section className="ops-panel">
                      {ledger.map(entry => (
                        <article className="ops-order-row" key={entry.id}>
                          <Icon name="wallet" />
                          <div>
                            <b>{entry.label}</b>
                            <small>{new Date(entry.date).toLocaleDateString("en-NG")}</small>
                          </div>
                          <strong>
                            {entry.amount > 0 ? "+" : ""}
                            {entry.currency === "RYVO" ? credit(entry.amount) : money(entry.amount)}
                          </strong>
                        </article>
                      ))}
                    </section>
                  ) : (
                    <Empty title="No wallet updates yet." text="Your wallet activity will appear here." />
                  )}
                </section>
              )}

              {initialView === "players" && <PlayerCommunity key={user?.id??'guest'} userId={user?.id??null} playerId={playerId}/>}

              {initialView === "profile" && (
                <PlayerProfile
                  user={user}
                  loading={!data}
                  boards={boards}
                  completed={completed}
                  level={level}
                  progress={levelProgress(completed, level)}
                  tokens={tokens}
                  onUser={acceptUser}
                  onLogout={logout}
                />
              )}

              {initialView === "edit-profile" && (
                <EditProfile user={user} loading={!data} onUser={acceptUser} />
              )}

              {initialView === "create" && (
                <>
                  <div className="play-home-heading">
                    <h1><AnimatedGameTitle text="Launch."/></h1>
                  </div>
                  <p className="subheading create-subheading">Upload your artwork. Set the rules. Open registration today.</p>
                  <LiveCreate
                    user={user}
                    artist={String(user?.user_metadata.name || user?.user_metadata.username || "Ryvo creator")}
                    onLaunched={() => setRetry(value => value + 1)}
                  />
                </>
              )}

              {initialView === "referrals" && (
                <ReferralsPage username={user?.user_metadata.username ?? ""} players={players} ready={account !== undefined || Boolean(cached)} />
              )}

              {initialView === "pro" && <ProPage key={user?.id ?? "guest"} user={user} />}
              {initialView === "influencers" && <InfluencerPage key={user?.id ?? "guest"} user={user} />}
              {initialView === "tasks" && <TasksPage key={user?.id ?? "guest"} user={user} />}
            </>
          )}
        </main>
      </div>
    </div>
  );
}

function Empty({ title, text, href, label }: { title: string; text: string; href?: string; label?: string }) {
  return (
    <section className="empty-state live-empty">
      <Icon name="boards" size={30} />
      <h2>{title}</h2>
      <p>{text}</p>
      {href && (
        <Link className="primary" href={href}>
          {label}
          <Icon name="arrow" size={18} />
        </Link>
      )}
    </section>
  );
}
