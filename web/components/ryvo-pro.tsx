"use client";

import { useWallet } from "@solana/wallet-adapter-react";
import type { User } from "@supabase/supabase-js";
import Link from "next/link";
import { useEffect, useState } from "react";

import { Icon } from "@/components/collection-art";
import { WalletConnectOptions } from "@/components/wallet-page";
import { joinPro, pro, proStageLabel, sendToUsername, usdc, type ProSeats, type ProStage, type ProState } from "@/lib/ryvo-pro";
import { ryvoWallet } from "@/lib/ryvo-wallet";
import { shortAddress } from "@/lib/solana-config";

/* RYVO PRO early access: 1,000 seats, $10 USDC, 3 months. The card carries a
   band of light that travels around its edge (.glow-card, also on the FAQs). */

const HANDLE = /^[a-z0-9_.]{3,20}$/;
const daysLeft = (iso: string) => Math.max(0, Math.ceil((Date.parse(iso) - Date.now()) / 86_400_000));

const PERKS: [string, string][] = [
  ["Claim your RYVO username", "Send and receive USDC with other Ryvo members by username — no long wallet addresses."],
  ["3 months of PRO", "Pay for one month and get two more months free."],
  ["20,000 RYVO Credit every month", "60,000 r/ over your 3 months, ready to play with."],
  ["100 RYVO tokens", "Deposited to your wallet the moment you join."],
  ["Share of 5% of Ryvo’s revenue", "Split equally between PRO members each month, for your 3 months."],
];

export function ProCard({ seats, children, compact = false }: { seats: ProSeats | null; children?: React.ReactNode; compact?: boolean }) {
  const left = seats?.left ?? 1000, total = seats?.seats ?? 1000;
  return (
    <article className={`pro-card glow-card ${compact ? "is-compact" : ""}`} aria-labelledby="pro-card-title">
      <header className="pro-card-head">
        <span className="pro-badge"><Icon name="spark" size={14} /> Early access</span>
        <h2 id="pro-card-title">RYVO PRO</h2>
        <p>Only {total.toLocaleString()} seats. Once they’re gone, they’re gone.</p>
      </header>
      <ul className="pro-perks">
        {PERKS.map(([title, text], i) => (
          <li key={title}><span className="pro-perk-n">{i + 1}</span><div><b>{title}</b><span>{text}</span></div></li>
        ))}
      </ul>
      <div className="pro-price">
        <div><strong>${((seats?.priceMicro ?? 10_000_000) / 1e6).toFixed(0)}</strong><span>USDC · one payment · 3 months</span></div>
        <div className="pro-seats"><b>{left.toLocaleString()}</b><span>of {total.toLocaleString()} seats left</span>
          <i style={{ width: `${Math.min(100, ((total - left) / Math.max(1, total)) * 100)}%` }} /></div>
      </div>
      {children}
    </article>
  );
}

function JoinForm({ state, seats, onJoined }: { state: ProState; seats: ProSeats | null; onJoined: () => void }) {
  const { publicKey, signTransaction, sendTransaction, connected } = useWallet();
  const [handle, setHandle] = useState("");
  const [free, setFree] = useState<boolean | null>(null);
  const [stage, setStage] = useState<ProStage | null>(null);
  const [error, setError] = useState("");
  const [refund, setRefund] = useState(false);
  const [source, setSource] = useState<"ryvo" | "wallet">("ryvo");
  const [busy, setBusy] = useState(false);
  const valid = HANDLE.test(handle);

  useEffect(() => {
    if (!valid) return;
    let active = true;
    const t = setTimeout(() => { pro<{ free: boolean }>("available", { handle }).then((r) => { if (active) setFree(r.free); }).catch(() => {}); }, 350);
    return () => { active = false; clearTimeout(t); };
  }, [handle, valid]);

  async function join() {
    if (!publicKey) return;
    setError("");
    try {
      const r = await joinPro(handle, state.priceMicro, { publicKey, signTransaction, sendTransaction }, setStage);
      if (r.status === "paid") onJoined(); else if (r.status === "refund_due") setRefund(true);
    } catch (e) { setError(e instanceof Error ? e.message : "Joining failed. No USDC was taken."); }
    finally { setStage(null); }
  }

  async function joinFromRyvo() {
    if (!publicKey) return;
    setBusy(true); setError("");
    try {
      const r = await ryvoWallet<{ status: string }>("pay-pro", { handle, wallet: publicKey.toBase58() });
      if (r.status === "paid") onJoined(); else if (r.status === "refund_due") setRefund(true);
    } catch (e) { setError(e instanceof Error ? e.message : "Joining failed. Nothing was taken."); }
    finally { setBusy(false); }
  }

  if (refund) return <p className="pro-note" role="status">The last seat was taken just before your payment landed. {source === "ryvo" ? "Your $10 went straight back to your RYVO Wallet." : "Your $10 is recorded for a refund to your wallet."}</p>;
  if (state.left < 1) return <p className="pro-note">All {state.seats.toLocaleString()} seats are taken.</p>;
  return (
    <div className="pro-join">
      <label className="lc-field">Claim your RYVO username
        <span className="pro-handle"><i>@</i><input value={handle} maxLength={20} autoCapitalize="none" autoComplete="off" spellCheck={false} placeholder="yourname"
          onChange={(e) => { setFree(null); setHandle(e.target.value.toLowerCase().replace(/[^a-z0-9_.]/g, "")); }} aria-invalid={handle !== "" && (!valid || free === false)} /></span>
        <small>{!handle ? "3 to 20 letters, numbers, dots or underscores." : !valid ? "Use at least 3 letters, numbers, dots or underscores." : free === false ? "That username is taken." : free ? `@${handle} is yours to claim.` : "Checking…"}</small>
      </label>
      <SourceTabs value={source} onChange={(v) => { setError(""); setSource(v); }} />
      {connected && publicKey ? (
        <>
          <p className="jc-wallet"><span className="lc-dot" aria-hidden="true" />{source === "ryvo" ? `Paying from your RYVO Wallet. Members can also send USDC to ${shortAddress(publicKey.toBase58())}.` : `Paying from ${shortAddress(publicKey.toBase58())}. You’ll receive USDC at this wallet too.`}</p>
          <button className="primary pro-cta" disabled={!!stage || busy || !valid || free !== true} onClick={() => void (source === "ryvo" ? joinFromRyvo() : join())}>
            {stage ? proStageLabel(stage) : busy ? "Paying…" : `Pay $${(state.priceMicro / 1e6).toFixed(0)} & join RYVO PRO`}
          </button>
        </>
      ) : (
        <div className="jc-connect"><p>{source === "ryvo" ? "Connect Phantom so members can also send USDC straight to your wallet." : "Connect the Phantom wallet you’ll pay from."}</p><WalletConnectOptions /></div>
      )}
      {error && <p className="lc-error" role="alert">{error}</p>}
      <p className="jc-fine">{source === "ryvo" ? "Paid from your RYVO Wallet: instant, no network fee." : "Paid in USDC on Solana to Ryvo. A small SOL network fee applies."} {seats ? `${seats.left.toLocaleString()} seats left.` : ""}</p>
    </div>
  );
}

function SourceTabs({ value, onChange }: { value: "ryvo" | "wallet"; onChange: (v: "ryvo" | "wallet") => void }) {
  return (
    <div className="px-tabs mp-tabs" role="tablist" aria-label="Pay from">
      <button role="tab" aria-selected={value === "ryvo"} className={value === "ryvo" ? "is-on" : ""} onClick={() => onChange("ryvo")}>RYVO Wallet</button>
      <button role="tab" aria-selected={value === "wallet"} className={value === "wallet" ? "is-on" : ""} onClick={() => onChange("wallet")}>Phantom</button>
    </div>
  );
}

function SendForm({ onSent }: { onSent: () => void }) {
  const { publicKey, signTransaction, sendTransaction, connected } = useWallet();
  const [handle, setHandle] = useState("");
  const [who, setWho] = useState<{ handle: string; name: string; self: boolean } | null | undefined>(undefined);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [stage, setStage] = useState<ProStage | null>(null);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [source, setSource] = useState<"ryvo" | "wallet">("ryvo");
  const [busy, setBusy] = useState(false);
  const micro = Math.round(Number(amount) * 1e6);
  const ok = !!who && !who.self && micro >= 10_000 && micro <= 10_000_000_000;

  useEffect(() => {
    if (!HANDLE.test(handle)) return;
    let active = true;
    const t = setTimeout(() => { pro<{ handle: string; name: string; self: boolean } | null>("lookup", { handle }).then((r) => { if (active) setWho(r); }).catch(() => {}); }, 350);
    return () => { active = false; clearTimeout(t); };
  }, [handle]);

  async function sendFromRyvo() {
    if (!ok) return;
    setBusy(true); setError(""); setDone("");
    try {
      await ryvoWallet("send", { handle, amountMicro: micro, note: note.trim() || undefined });
      setDone(`Sent ${usdc(micro)} USDC to @${handle}.`); setAmount(""); setNote(""); onSent();
    } catch (e) { setError(e instanceof Error ? e.message : "The transfer didn’t go through."); }
    finally { setBusy(false); }
  }

  async function send() {
    if (!publicKey || !ok) return;
    setError(""); setDone("");
    try {
      await sendToUsername({ handle, amountMicro: micro, note: note.trim() || undefined }, { publicKey, signTransaction, sendTransaction }, setStage);
      setDone(`Sent ${usdc(micro)} USDC to @${handle}.`); setAmount(""); setNote(""); onSent();
    } catch (e) { setError(e instanceof Error ? e.message : "The transfer didn’t go through."); }
    finally { setStage(null); }
  }

  return (
    <section className="pro-panel" aria-labelledby="pro-send-title">
      <h3 id="pro-send-title">Send by username</h3>
      <label className="lc-field">To
        <span className="pro-handle"><i>@</i><input value={handle} maxLength={20} autoCapitalize="none" autoComplete="off" spellCheck={false} placeholder="username"
          onChange={(e) => { setWho(undefined); setHandle(e.target.value.toLowerCase().replace(/[^a-z0-9_.]/g, "")); }} /></span>
        <small>{!HANDLE.test(handle) ? "A RYVO PRO member’s username." : who === undefined ? "Looking up…" : who === null ? "No RYVO PRO member uses that username." : who.self ? "That’s you." : `Sending to ${who.name}.`}</small>
      </label>
      <div className="pro-send-row">
        <label className="lc-field">Amount (USDC)
          <input inputMode="decimal" value={amount} placeholder="0.00" onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, "").replace(/(\..*)\./g, "$1").replace(/(\.\d{2})\d+$/, "$1"))} />
        </label>
        <label className="lc-field">Note (optional)
          <input value={note} maxLength={80} placeholder="What it’s for" onChange={(e) => setNote(e.target.value)} />
        </label>
      </div>
      <SourceTabs value={source} onChange={(v) => { setError(""); setSource(v); }} />
      {source === "ryvo" ? (
        <button className="primary pro-cta" disabled={busy || !ok} onClick={() => void sendFromRyvo()}>
          {busy ? "Sending…" : ok ? `Send ${usdc(micro)} USDC to @${handle}` : "Send USDC"}
        </button>
      ) : connected && publicKey ? (
        <button className="primary pro-cta" disabled={!!stage || !ok} onClick={() => void send()}>
          {stage ? proStageLabel(stage) : ok ? `Send ${usdc(micro)} USDC to @${handle}` : "Send USDC"}
        </button>
      ) : (
        <div className="jc-connect"><p>Connect your Phantom wallet to send.</p><WalletConnectOptions /></div>
      )}
      <p className="jc-fine">{source === "ryvo" ? "From your RYVO Wallet to theirs: instant and free." : "USDC goes straight from your Phantom wallet to theirs on Solana. A small SOL network fee applies."}</p>
      {done && <p className="up-done" role="status">{done}</p>}
      {error && <p className="lc-error" role="alert">{error}</p>}
    </section>
  );
}

function ClaimHandle({ onClaimed }: { onClaimed: () => void }) {
  const [handle, setHandle] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function claim() {
    setBusy(true); setError("");
    try { await pro("set-handle", { handle }); onClaimed(); } catch (e) { setError(e instanceof Error ? e.message : "Couldn’t claim it."); } finally { setBusy(false); }
  }
  return (
    <section className="pro-panel">
      <h3>Claim your RYVO username</h3>
      <p className="pro-note">The username you chose was claimed by someone else while your payment confirmed. Pick another.</p>
      <span className="pro-handle"><i>@</i><input value={handle} maxLength={20} placeholder="yourname" onChange={(e) => setHandle(e.target.value.toLowerCase().replace(/[^a-z0-9_.]/g, ""))} /></span>
      <button className="primary pro-cta" disabled={busy || !HANDLE.test(handle)} onClick={() => void claim()}>{busy ? "Claiming…" : "Claim username"}</button>
      {error && <p className="lc-error" role="alert">{error}</p>}
    </section>
  );
}

function MemberPanel({ state, onChanged }: { state: ProState; onChanged: () => void }) {
  const m = state.member!;
  const [copied, setCopied] = useState(false);
  return (
    <div className="pro-member">
      <article className="pro-card glow-card pro-pass" aria-labelledby="pro-pass-title">
        <header className="pro-card-head">
          <span className="pro-badge"><Icon name="spark" size={14} /> RYVO PRO · Seat #{m.seat.toLocaleString()}</span>
          <h2 id="pro-pass-title">{m.handle ? `@${m.handle}` : "RYVO PRO"}</h2>
          <p>{m.active ? `${daysLeft(m.endsAt)} days of PRO left` : "Your 3 months of PRO have ended."}</p>
        </header>
        <dl className="pro-stats">
          <div><dt>Monthly credit</dt><dd>{m.creditMonths} of 3 received</dd></div>
          <div><dt>Revenue share</dt><dd>{usdc(m.revenueMicro)} USDC earned</dd></div>
          <div><dt>Joining tokens</dt><dd>100 RYVO</dd></div>
          <div><dt>You receive at</dt><dd>{shortAddress(m.wallet)}</dd></div>
        </dl>
        {m.handle && (
          <button className="pill-link" onClick={() => { void navigator.clipboard?.writeText(`@${m.handle}`).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1600); }); }}>
            {copied ? "Copied" : "Copy my username"}
          </button>
        )}
      </article>
      {!m.handle ? <ClaimHandle onClaimed={onChanged} /> : m.active ? <SendForm onSent={onChanged} /> : null}
      {state.transfers.length > 0 && (
        <section className="pro-panel" aria-labelledby="pro-activity-title">
          <h3 id="pro-activity-title">Username transfers</h3>
          <ul className="pro-transfers">
            {state.transfers.map((t) => (
              <li key={t.id}>
                <span className={t.out ? "is-out" : "is-in"}>{t.out ? "Sent to" : "From"} @{t.handle}{t.note ? ` · ${t.note}` : ""}</span>
                <b>{t.out ? "−" : "+"}{usdc(t.amountMicro)} USDC</b>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/** The /pro page. */
export function ProPage({ user }: { user: User | null }) {
  const [seats, setSeats] = useState<ProSeats | null>(null);
  const [state, setState] = useState<ProState | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    pro<ProSeats>("seats").then((s) => { if (active) setSeats(s); }).catch((e: Error) => { if (active) setError(e.message); });
    if (user) pro<ProState>("state").then((s) => { if (active) setState(s); }).catch((e: Error) => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [user, revision]);
  const refresh = () => setRevision((v) => v + 1);

  return (
    <div className="pro-page">
      <div className="page-heading"><div><p className="eyebrow">EARLY ACCESS</p><h1>RYVO PRO<span>.</span></h1><p className="subheading">Be one of the first 1,000. Your username, monthly credit, tokens and a share of Ryvo’s revenue.</p></div></div>
      {error && <p className="lc-error" role="alert">{error}</p>}
      {state?.member ? <MemberPanel state={state} onChanged={refresh} /> : (
        <ProCard seats={seats}>
          {!user ? <Link className="primary pro-cta" href="/signin?next=/pro">Sign in to join</Link>
            : state ? <JoinForm state={state} seats={seats} onJoined={refresh} /> : <p className="pro-note">Loading…</p>}
        </ProCard>
      )}
    </div>
  );
}

const SNOOZE = "ryvo-pro-snooze";

/** Pops the PRO card up after sign-in for players who aren't members yet. */
export function ProPopup({ user }: { user: User | null }) {
  const [seats, setSeats] = useState<ProSeats | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!user) return;
    const key = `ryvo-pro-shown:${user.id}`;
    try {
      if (sessionStorage.getItem(key)) return;
      if (Number(localStorage.getItem(SNOOZE) || 0) > Date.now()) return;
    } catch { return; }
    let active = true;
    Promise.all([pro<ProSeats>("seats"), pro<ProState>("state")]).then(([s, st]) => {
      if (!active || st.member || s.left < 1) return;
      setSeats(s); setOpen(true);
      try { sessionStorage.setItem(key, "1"); } catch {}
    }).catch(() => {});
    return () => { active = false; };
  }, [user]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  if (!open) return null;
  const later = () => { try { localStorage.setItem(SNOOZE, String(Date.now() + 3 * 86_400_000)); } catch {} setOpen(false); };
  return (
    <div className="pro-popup" role="dialog" aria-modal="true" aria-labelledby="pro-card-title" onClick={(e) => { if (e.target === e.currentTarget) setOpen(false); }}>
      <ProCard seats={seats} compact>
        <div className="pro-popup-actions">
          <Link className="primary pro-cta" href="/pro" onClick={() => setOpen(false)}>Get RYVO PRO</Link>
          <button className="pro-later" onClick={later}>Not now</button>
        </div>
      </ProCard>
    </div>
  );
}
