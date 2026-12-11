"use client";

import { useWallet } from "@solana/wallet-adapter-react";
import type { User } from "@supabase/supabase-js";
import Link from "next/link";
import { useEffect, useState } from "react";

import { Icon } from "@/components/collection-art";
import { WalletConnectOptions } from "@/components/wallet-page";
import { useSolanaBalances } from "@/components/solana-provider";
import { refreshLook } from "@/lib/ryvy";
import { activatePro, joinPro, pro, proStageLabel, sendToUsername, usdc, type ProSeats, type ProStage, type ProState } from "@/lib/ryvo-pro";
import { ryvoWallet } from "@/lib/ryvo-wallet";
import { shortAddress } from "@/lib/solana-config";

/* RYVO PRO early access: 1,000 seats, $10 USDC, 3 months. The card carries a
   band of light that travels around its edge (.glow-card, also on the FAQs). */

const HANDLE = /^[a-z0-9_.]{3,20}$/;
const daysLeft = (iso: string) => Math.max(0, Math.ceil((Date.parse(iso) - Date.now()) / 86_400_000));

const PERKS: [string, string][] = [
  ["Claim your RYVO username", "Send and receive USDC with other Ryvo members by username — no long wallet addresses."],
  ["3 months of PRO", "Pay for one month and get two more months free + PRO badge."],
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

const usernameOf = (user: User) => String(user.user_metadata.username ?? "").toLowerCase().replace(/[^a-z0-9_.]/g, "").slice(0, 20);

/** Activate: pick the balance the $10 comes from. Your Ryvo username becomes your RYVO username. */
export function ActivatePanel({ user, state, onPaid, onBack }: { user: User; state: ProState; onPaid: (handle: string) => void; onBack: () => void }) {
  const { publicKey, signTransaction, sendTransaction, connected } = useWallet();
  const { balances, loading: phantomLoading } = useSolanaBalances();
  const [ryvo, setRyvo] = useState<number | null>(null);
  const [source, setSource] = useState<"ryvo" | "wallet" | null>(null);
  const [handle, setHandle] = useState(() => usernameOf(user));
  const [free, setFree] = useState<boolean | null>(null);
  const [stage, setStage] = useState<ProStage | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [refund, setRefund] = useState(false);
  const price = state.priceMicro, valid = HANDLE.test(handle);
  const ryvoOk = ryvo !== null && ryvo >= price, phantomOk = !!balances && balances.usdcMicro >= price;

  useEffect(() => {
    let active = true;
    ryvoWallet<{ availableMicro: number }>("state").then((w) => { if (active) setRyvo(Number(w.availableMicro ?? 0)); }).catch(() => { if (active) setRyvo(0); });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!valid) return;
    let active = true;
    const t = setTimeout(() => { pro<{ free: boolean }>("available", { handle }).then((r) => { if (active) setFree(r.free); }).catch(() => {}); }, 300);
    return () => { active = false; clearTimeout(t); };
  }, [handle, valid]);

  async function pay() {
    if (!source || !valid || free !== true) return;
    setBusy(true); setError("");
    try {
      let r: { status: string; handle?: string | null };
      if (source === "ryvo") r = await activatePro({ handle, expectedMicro: price, wallet: publicKey?.toBase58() });
      else {
        if (!publicKey) throw Error("Connect Phantom first.");
        r = await joinPro(handle, price, { publicKey, signTransaction, sendTransaction }, setStage);
      }
      if (r.status === "paid") onPaid(r.handle ?? handle); else if (r.status === "refund_due") setRefund(true);
    } catch (e) { setError(e instanceof Error ? e.message : "Activation failed. Nothing was taken."); }
    finally { setBusy(false); setStage(null); }
  }

  if (refund) return <p className="pro-note" role="status">The last seat was taken just before your payment landed. {source === "ryvo" ? "Your $10 went straight back to your RYVO Wallet." : "Your $10 is recorded for a refund to your wallet."}</p>;
  if (state.left < 1) return <p className="pro-note">All {state.seats.toLocaleString()} seats are taken.</p>;

  const dollars = (m: number) => `${usdc(m)} USDC`;
  return (
    <article className="pro-card glow-card pro-pay-card" aria-labelledby="pro-pay-title">
      <button type="button" className="pro-back" onClick={onBack} aria-label="Back to RYVO PRO"><Icon name="arrowLeft" size={18} />Back</button>
      <header className="pro-card-head">
        <span className="pro-badge"><Icon name="spark" size={14} /> RYVO PRO</span>
        <h2 id="pro-pay-title">Pay ${(price / 1e6).toFixed(0)}</h2>
        <p>Choose the wallet your ${(price / 1e6).toFixed(0)} USDC comes from. One payment, 3 months of PRO.</p>
      </header>
      <div className="pro-sources" role="radiogroup" aria-label="Pay from">
        <div className="pro-source-row">
          <button type="button" role="radio" aria-checked={source === "ryvo"} disabled={!ryvoOk} className={`pro-source${source === "ryvo" ? " is-on" : ""}`} onClick={() => setSource("ryvo")}>
            <span className="pro-source-icon"><Icon name="wallet" size={22} /></span>
            <span className="pro-source-copy"><b>RYVO Wallet</b><small>{ryvo === null ? "Checking balance…" : ryvoOk ? `${dollars(ryvo)} · instant, no fee` : `${dollars(ryvo)} · not enough`}</small></span>
          </button>
          {ryvo !== null && !ryvoOk && <Link className="pro-source-add" href="/wallet">Add USDC</Link>}
        </div>
        {connected && publicKey ? (
          <button type="button" role="radio" aria-checked={source === "wallet"} disabled={!phantomOk} className={`pro-source${source === "wallet" ? " is-on" : ""}`} onClick={() => setSource("wallet")}>
            <span className="pro-source-icon is-phantom"><Icon name="key" size={22} /></span>
            <span className="pro-source-copy"><b>Phantom · {shortAddress(publicKey.toBase58())}</b><small>{!balances ? (phantomLoading ? "Checking balance…" : "Balance unavailable") : phantomOk ? `${dollars(balances.usdcMicro)} · small SOL network fee` : `${dollars(balances.usdcMicro)} · not enough`}</small></span>
          </button>
        ) : (
          <div className="pro-source is-connect"><span className="pro-source-icon is-phantom"><Icon name="key" size={22} /></span><span className="pro-source-copy"><b>Phantom</b><small>Connect to pay from your Solana wallet</small></span><WalletConnectOptions /></div>
        )}
      </div>
      <div className="pro-handle-line">
        {free === false || !valid ? (
          <label className="lc-field">{valid ? `@${handle} is taken. Choose your RYVO username` : "Choose your RYVO username"}
            <span className="pro-handle"><i>@</i><input value={handle} maxLength={20} autoCapitalize="none" autoComplete="off" spellCheck={false} placeholder="yourname"
              onChange={(e) => { setFree(null); setHandle(e.target.value.toLowerCase().replace(/[^a-z0-9_.]/g, "")); }} /></span>
            <small>3 to 20 letters, numbers, dots or underscores.</small>
          </label>
        ) : <p className="pro-note"><Icon name="check" size={14} /><span>Your username becomes <b>@{handle}</b>, your RYVO username for sending and receiving USDC.</span></p>}
      </div>
      <button className="primary pro-cta" disabled={!source || busy || !valid || free !== true} onClick={() => void pay()}>
        {stage ? proStageLabel(stage) : busy ? "Activating…" : source === "wallet" ? `Approve $${(price / 1e6).toFixed(0)} in Phantom` : source === "ryvo" ? `Pay $${(price / 1e6).toFixed(0)} from RYVO Wallet` : "Choose where to pay from"}
      </button>
      {error && <p className="lc-error" role="alert">{error}</p>}
    </article>
  );
}

/** Plays once after payment: the username turns into a RYVO username and the PRO badge lands. */
export function ProWelcome({ handle, onDone }: { handle: string; onDone: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onDone(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onDone]);
  return (
    <div className="pro-welcome" role="dialog" aria-modal="true" aria-labelledby="pro-welcome-title">
      <div className="pro-welcome-card">
        <div className="pro-welcome-burst" aria-hidden>{Array.from({ length: 12 }, (_, i) => <i key={i} style={{ "--i": i } as React.CSSProperties} />)}</div>
        <p className="pro-welcome-eyebrow">Welcome to RYVO PRO</p>
        <h2 id="pro-welcome-title" className="pro-welcome-name" aria-label={`@${handle}`}>
          <span className="pro-welcome-at" aria-hidden>@</span>
          {handle.split("").map((ch, i) => <span key={i} className="pro-welcome-char" style={{ "--i": i } as React.CSSProperties} aria-hidden>{ch}</span>)}
        </h2>
        <p className="pro-welcome-tag"><span className="ryvo-pro-badge">PRO</span><span>is your RYVO username</span></p>
        <p className="pro-welcome-copy">Members can send USDC straight to your RYVO Wallet with <b>@{handle}</b> — no wallet address needed. Your PRO badge now shows on your profile and the leaderboard.</p>
        <button className="primary pro-cta" onClick={onDone} autoFocus>Start using PRO<Icon name="arrow" /></button>
      </div>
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
          <div><dt>You receive at</dt><dd>{m.wallet === "ryvo" ? "Your RYVO Wallet" : shortAddress(m.wallet)}</dd></div>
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
  const [welcome, setWelcome] = useState<string | null>(null);
  const [paying, setPaying] = useState(false);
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
      {state?.member && !welcome ? <MemberPanel state={state} onChanged={refresh} /> : paying && user && state ? (
        <ActivatePanel user={user} state={state} onBack={() => setPaying(false)} onPaid={(h) => { setPaying(false); setWelcome(h); refreshLook(user.id); }} />
      ) : (
        <ProCard seats={seats}>
          {!user ? <Link className="primary pro-cta pro-activate" href="/signin?next=/pro">Sign in to activate</Link>
            : state ? (state.left < 1 ? <p className="pro-note">All {state.seats.toLocaleString()} seats are taken.</p>
              : <button className="primary pro-cta pro-activate" onClick={() => { setPaying(true); window.scrollTo({ top: 0, behavior: "smooth" }); }}>Activate RYVO PRO<Icon name="arrow" /></button>)
            : <p className="pro-note">Loading…</p>}
        </ProCard>
      )}
      {welcome && <ProWelcome handle={welcome} onDone={() => { setWelcome(null); refresh(); }} />}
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
