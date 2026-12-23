"use client";

import { freeDrawsOf } from "@/lib/free-draws";
import { useWallet } from "@solana/wallet-adapter-react";
import type { User } from "@supabase/supabase-js";
import Link from "next/link";
import { useEffect, useState } from "react";

import { BackButton } from "@/components/back-button";
import { Icon } from "@/components/collection-art";
import { JoinedTick } from "@/components/motion/joined-tick";
import { MerchantPay, PayMethodTabs, type PayMethod } from "@/components/merchant-pay";
import { RyvoWalletPay } from "@/components/ryvo-wallet-pay";
import { WalletConnectOptions } from "@/components/wallet-page";
import { joinFree, payCompetition, resumeCompetitionPayment, stageLabel, type PayStage } from "@/lib/competition-pay";
import { money, type Competition } from "@/lib/demo";
import { shortAddress } from "@/lib/solana-config";
import { EntryTasksJoin, XMark } from "@/components/entry-tasks";

/** joined is undefined while a signed-in player's entries are still loading. */
type Props = { competition: Competition; user: User | null; joined: boolean | undefined; onJoined: () => void };

export function JoinCompetition(props: Props) {
  return (
<JoinPanel key={`${props.competition.id}:${props.user?.id ?? "guest"}`} {...props} />
  );
}

function JoinPanel({ competition: c, user, joined, onJoined }: Props) {
  const {publicKey,signTransaction,sendTransaction, connected}=useWallet();
  const [stage, setStage] = useState<PayStage | null>(null);
  const [error, setError] = useState("");
  const [result, setResult] = useState<"joined" | "refund" | null>(null);
  const [checkout, setCheckout] = useState(false);
  const [method, setMethod] = useState<PayMethod>("ryvo");
  // An entry the wallet already sent is finished as soon as the page opens again.
  useEffect(() => {
    if (!user || joined !== false) return;
    let active = true;
    resumeCompetitionPayment(c.id, "entry")
      .then((r) => { if (!active) return; if (r.status === "paid") { setResult("joined"); onJoined(); } else if (r.status === "refund_due") setResult("refund"); })
      .catch(() => {});
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once per competition and account.
  }, [user?.id, c.id, joined]);
  const placesLeft = Math.max(0, c.capacity - c.joined);
  const credits = c.fee * 10;
  const free = c.fee === 0;
  const [joining, setJoining] = useState(false);
  const [xHandle, setXHandle] = useState("");
  const hasTasks = free && !!c.entryTasks?.length;

  async function registerFree() {
    setError(""); setJoining(true);
    try {
      const r = await joinFree(c.id);
      if (r.status === "paid") { setResult("joined"); onJoined(); }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Registration didn’t go through. Try again.");
    } finally {
      setJoining(false);
    }
  }

  async function join() {
    if (!publicKey || !signTransaction) return;
    setError("");
    try {
      const paid = await payCompetition({ kind: "entry", competitionId: c.id, expectedMicro: c.fee * 10000 }, { publicKey, signTransaction, sendTransaction }, setStage);
      if (paid.status === "paid") { setResult("joined"); onJoined(); }
      else if (paid.status === "refund_due") setResult("refund");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Registration could not be confirmed. Check your payment status before trying again.");
    } finally {
      setStage(null);
    }
  }

  const head = (
    <div className="jc-head">
      <div><span className="jc-eyebrow">Entry</span><strong>{free ? "Free" : money(c.fee)}</strong><span className="jc-sub">{free ? `Your first ${freeDrawsOf(c)} draws are free${c.prize > 0 ? ` · ${money(c.prize)} prize pool` : ""}` : `You get ${credits.toLocaleString()} r/ to collect pieces`}</span></div>
      <div className="jc-places"><b>{placesLeft.toLocaleString()}</b><span>{placesLeft === 1 ? "place left" : "places left"}</span></div>
    </div>
  );
  const meter = <div className="jc-meter" role="progressbar" aria-label="Places filled" aria-valuemin={0} aria-valuemax={c.capacity} aria-valuenow={c.joined}><i style={{ width: `${Math.min(100, (c.joined / Math.max(1, c.capacity)) * 100)}%` }} /></div>;

  if (joined || result === "joined") {
    return (
      <section className="jc is-in" aria-live="polite">
        {result === "joined" && <JoinedTick />}
        <span className="jc-badge"><Icon name="check" size={16} /> You’re in</span>
        {xHandle && <span className="jc-badge is-x"><XMark size={12} /> Tasks approved · @{xHandle}</span>}
        <h2>Your board is ready.</h2>
        <p>{result === "joined" && !free ? `${credits.toLocaleString()} r/ was added to your RYVO Credit. ` : ""}{c.status === "open" ? "Draws unlock when every place is filled." : "The round is live. Start collecting."}</p>
        <Link className="primary" href={`/board/${c.id}`}>Open your board <Icon name="arrow" /></Link>
      </section>
    );
  }
  if (user && joined === undefined) {
    return (
      <section className="jc" aria-busy="true">
        {head}{meter}
        <button type="button" className="primary jc-cta" disabled>Checking your registration…</button>
      </section>
    );
  }
  if (result === "refund") {
    return (
      <section className="jc" role="status">
        <h2>This competition filled first.</h2>
        <p>{method === "ryvo" ? "The last place was taken just before your payment. The full amount went straight back to your RYVO Wallet." : method === "merchant" ? "Your payment arrived after the last place was taken. The amount was added to your Ryvo earnings — you can cash it out from P2P." : "Your USDC arrived after the last place was taken. It’s recorded for a refund to your wallet."}</p>
      </section>
    );
  }
  if (c.status !== "open" || placesLeft === 0) {
    return (
      <section className="jc">
        {head}{meter}
        <p className="jc-closed">{c.status === "active" ? "Registration is closed — this round is live." : "Registration is closed."}</p>
        <Link className="lc-ghost" href="/explore">Find another challenge</Link>
      </section>
    );
  }
  if (!user) {
    return (
      <section className="jc">
        {head}{meter}
        <Link className="primary jc-cta" href={`/signin?next=/collection/${c.id}`}>Sign in to register <Icon name="arrow" /></Link>
      </section>
    );
  }
  if (free) return (
    <section className="jc" aria-labelledby="jc-register-title">
      <h2 id="jc-register-title" className="jc-title">Make your first move.</h2>
      {head}{meter}
      {hasTasks
        ? <EntryTasksJoin competition={c} user={user} onJoined={(h) => { if (h) setXHandle(h); setResult("joined"); onJoined(); }} />
        : <button type="button" className="primary jc-cta" disabled={joining} onClick={() => void registerFree()}>{joining ? "Joining…" : <>Join free <Icon name="arrow" /></>}</button>}
      {!hasTasks && error && <p className="lc-error" role="alert">{error}</p>}
      <p className="jc-fine">No payment needed. Piece draws open when registration fills. Your first {freeDrawsOf(c)} draws are free{freeDrawsOf(c) < c.total ? ` (a third of the ${c.total}-piece board)` : ""}. Buy the rest for 100 r/ a draw.</p>
    </section>
  );
  if (!checkout) return (
    <section className="jc" aria-labelledby="jc-register-title">
      <h2 id="jc-register-title" className="jc-title">Make your first move.</h2>
      {head}{meter}
      <button type="button" className="primary jc-cta" onClick={() => setCheckout(true)}>Register &amp; pay {money(c.fee)} <Icon name="arrow" /></button>
      <p className="jc-fine">Pay from your RYVO Wallet, Phantom or by bank transfer next. Your board unlocks only after payment is confirmed. Piece draws open when registration fills.</p>
    </section>
  );
  return (
    <section className="jc" aria-labelledby="jc-title">
      <h2 id="jc-title" className="jc-title">Complete your registration.</h2>
      {head}{meter}
      <PayMethodTabs value={method} onChange={(m) => { setError(""); setMethod(m); }} />
      {method === "ryvo" ? (
        <RyvoWalletPay kind="entry" competitionId={c.id} amountMicro={c.fee * 10000} label={`Pay ${money(c.fee)} & register`}
          onPaid={(r) => { if (r.status === "paid") { setResult("joined"); onJoined(); } else setResult("refund"); }} />
      ) : method === "merchant" ? (
        <MerchantPay kind="entry" competitionId={c.id} amountMicro={c.fee * 10000}
          onPaid={(r) => { if (r.status === "paid") { setResult("joined"); onJoined(); } else setResult("refund"); }} />
      ) : connected && publicKey ? (
        <>
          <p className="jc-wallet"><span className="lc-dot" aria-hidden="true" />Paying {money(c.fee)} USDC from {shortAddress(publicKey.toBase58())}</p>
          <button className="primary jc-cta" onClick={() => void join()} disabled={!!stage || !signTransaction}>
            {stage ? stageLabel(stage) : <>Pay {money(c.fee)} & register <Icon name="arrow" /></>}
          </button>
        </>
      ) : (
        <div className="jc-connect">
          <p>Connect the Solana wallet you’ll pay from, then approve your registration payment.</p>
          <WalletConnectOptions />
        </div>
      )}
      {error && <p className="lc-error" role="alert">{error}</p>}
      {!stage && <BackButton ariaLabel="Back to registration" onClick={() => setCheckout(false)} />}
      {method === "wallet" && <p className="jc-fine">Paid in USDC on Solana to Ryvo. A small SOL network fee applies.</p>}
    </section>
  );
}
