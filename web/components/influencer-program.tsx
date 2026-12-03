"use client";

import type { User } from "@supabase/supabase-js";
import Link from "next/link";
import { useEffect, useState } from "react";

import { Icon } from "@/components/collection-art";
import {
  CRITERIA, X_HANDLE, cleanHandle, influencer, influencerLink, postOnX, verificationPost,
  type InfluencerCheck, type InfluencerList, type InfluencerReview, type InfluencerState, type InfluencerStatus,
} from "@/lib/influencers";

/* RYVO Influencer 20: check your X username, prove the account is yours with
   a post, wait for the team's review, then activate your special link. */

const STEPS = ["Check", "Verify", "Review", "Activate"] as const;
const stepFor = (status?: InfluencerStatus) =>
  status === "draft" ? 1 : status === "pending" ? 2 : status === "approved" ? 3 : status === "active" ? 4 : 0;

function Steps({ at }: { at: number }) {
  return (
    <ol className="inf-steps" aria-label="Your progress">
      {STEPS.map((label, i) => (
        <li key={label} className={i < at ? "is-done" : i === at ? "is-now" : ""} aria-current={i === at ? "step" : undefined}>
          <span>{i < at ? <Icon name="check" size={13} /> : i + 1}</span>{label}
        </li>
      ))}
    </ol>
  );
}

function useCopy() {
  const [copied, setCopied] = useState("");
  const copy = (key: string, text: string) => {
    void navigator.clipboard?.writeText(text).then(() => { setCopied(key); setTimeout(() => setCopied(""), 1800); }).catch(() => {});
  };
  return { copied, copy };
}

export function InfluencerPage({ user }: { user: User | null }) {
  const [state, setState] = useState<InfluencerState | null>(null);
  const [error, setError] = useState("");
  const [handle, setHandle] = useState("");
  const [check, setCheck] = useState<InfluencerCheck | null>(null);
  const [checking, setChecking] = useState(false);
  const [changing, setChanging] = useState(false);
  const [postUrl, setPostUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const { copied, copy } = useCopy();

  useEffect(() => {
    let active = true;
    influencer("state").then((s) => { if (active) setState(s); }).catch((e: Error) => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [user?.id]);

  const mine = state?.mine ?? null;
  const percent = Number(state?.revenuePercent ?? 20), months = state?.months ?? 3, seats = state?.seats ?? 20, taken = state?.taken ?? 0;
  const full = taken >= seats;
  const status = changing ? undefined : mine?.status;

  async function run(action: string, payload: Record<string, unknown> = {}) {
    setBusy(true); setError("");
    try { setState(await influencer(action, payload)); setChanging(false); setCheck(null); }
    catch (e) { setError(e instanceof Error ? e.message : "Something went wrong. Try again."); }
    finally { setBusy(false); }
  }

  async function runCheck(e: React.FormEvent) {
    e.preventDefault();
    if (!X_HANDLE.test(handle)) return;
    setChecking(true); setError(""); setCheck(null);
    try { setCheck(await influencer<InfluencerCheck>("check", { xUsername: handle })); }
    catch (err) { setError(err instanceof Error ? err.message : "Couldn’t check that username."); }
    finally { setChecking(false); }
  }

  const post = mine ? verificationPost(mine.code, percent, months) : "";
  const link = state?.username ? influencerLink(state.username) : "";
  const share = `I'm officially one of the RYVO Influencer 20 🧩\n\nRYVO turns art into a race on @solana: collect every piece, complete the board, win USDC 💰\n\nJoin me 👇\n${link}`;

  let panel: React.ReactNode;
  if (status === "active" && mine) {
    panel = (
      <div className="inf-step">
        <h3>You’re one of the Influencer 20 🎉</h3>
        <p>Your seat is yours. Share your link: every player who joins through it counts as your referral, and you share {percent}% of RYVO’s revenue for {months} months.</p>
        <label className="lc-field">Your special link
          <span className="inf-link"><input readOnly value={link} onFocus={(e) => e.target.select()} />
            <button type="button" className="inf-copy" onClick={() => copy("link", link)}>{copied === "link" ? "Copied" : "Copy"}</button></span>
        </label>
        <a className="primary pro-cta" href={postOnX(share)} target="_blank" rel="noopener noreferrer">Share it on X</a>
        <p className="jc-fine">{mine.activatedAt ? `Active since ${new Date(mine.activatedAt).toLocaleDateString()} · ` : ""}Applied as @{mine.xUsername}</p>
      </div>
    );
  } else if (status === "approved" && mine) {
    panel = (
      <div className="inf-step">
        <h3>@{mine.xUsername} is approved 🎉</h3>
        <p>Your seat is held for you. Activate your special link to take it.</p>
        {mine.note && <p className="inf-note">{mine.note}</p>}
        <button className="primary pro-cta" disabled={busy} onClick={() => void run("activate")}>{busy ? "Activating…" : "Activate my link"}</button>
      </div>
    );
  } else if (status === "pending" && mine) {
    panel = (
      <div className="inf-step">
        <h3>We’re reviewing @{mine.xUsername}</h3>
        <p>We’ll check your post and your profile against the criteria below. Come back to this page to see the result; if you’re approved, you can activate your link straight away.</p>
        {mine.postUrl && <a className="secondary inf-secondary" href={mine.postUrl} target="_blank" rel="noopener noreferrer">View your post</a>}
        {full && <p className="jc-fine">All {seats} seats are taken right now, so you’re on the waitlist. We’ll review you as soon as a seat opens.</p>}
      </div>
    );
  } else if (status === "draft" && mine) {
    const urlOk = new RegExp(`^https://(www\\.|mobile\\.)?(x|twitter)\\.com/${mine.xUsername}/status/\\d{5,25}`, "i").test(postUrl.trim());
    panel = (
      <div className="inf-step">
        <h3>Prove @{mine.xUsername} is yours</h3>
        <p>Post this from <b>@{mine.xUsername}</b>, exactly as it is. The code at the end tells us the account belongs to you.</p>
        <pre className="inf-post">{post}</pre>
        <div className="inf-row">
          <a className="primary inf-x" href={postOnX(post)} target="_blank" rel="noopener noreferrer">Post on X</a>
          <button type="button" className="secondary inf-secondary" onClick={() => copy("post", post)}>{copied === "post" ? "Copied" : "Copy text"}</button>
        </div>
        <form className="inf-submit" onSubmit={(e) => { e.preventDefault(); if (urlOk) void run("submit", { postUrl: postUrl.trim() }); }}>
          <label className="lc-field">Link to your post
            <input inputMode="url" autoCapitalize="none" spellCheck={false} value={postUrl} placeholder={`https://x.com/${mine.xUsername}/status/…`} onChange={(e) => setPostUrl(e.target.value)} />
            <small>On X, tap Share on your post, then Copy link.</small>
          </label>
          <button className="primary pro-cta" disabled={busy || !urlOk}>{busy ? "Sending…" : "Send for review"}</button>
        </form>
        <button type="button" className="inf-text-button" onClick={() => { setHandle(mine.xUsername); setChanging(true); }}>Use a different X account</button>
      </div>
    );
  } else {
    const result = check && check.xUsername === handle ? check : null;
    panel = (
      <div className="inf-step">
        {!changing && (mine?.status === "rejected" || mine?.status === "removed") && (
          <p className="inf-note">{mine.status === "rejected" ? `@${mine.xUsername} wasn’t approved this time.` : `@${mine.xUsername} is no longer in the Influencer 20.`}{mine.note ? ` ${mine.note}` : ""} You can apply again.</p>
        )}
        <h3>Are you eligible?</h3>
        <p>Enter your X username to check it, then verify the account to apply.</p>
        <form className="inf-check" onSubmit={(e) => void runCheck(e)}>
          <span className="pro-handle"><i>@</i><input aria-label="Your X username" value={handle} maxLength={16} autoCapitalize="none" autoComplete="off" spellCheck={false} placeholder="yourxname"
            onChange={(e) => { setCheck(null); setHandle(cleanHandle(e.target.value)); }} /></span>
          <button className="primary" disabled={!X_HANDLE.test(handle) || checking}>{checking ? "Checking…" : "Check"}</button>
        </form>
        {result && (result.status === "none" ? (
          !result.open ? <p className="inf-note">Applications are closed right now. Check back soon.</p> : (
            <div className="inf-result">
              <p className="inf-ok"><Icon name="check" size={16} /> @{result.xUsername} can apply. If your account meets the criteria below, verify it now.</p>
              {full && <p className="jc-fine">All {seats} seats are taken right now. You can still apply and join the waitlist.</p>}
              {user ? <button className="primary pro-cta" disabled={busy} onClick={() => void run("start", { xUsername: result.xUsername })}>{busy ? "Starting…" : "I meet the criteria. Verify my account"}</button>
                : <Link className="primary pro-cta" href="/signin?next=/influencers">Sign in to apply</Link>}
            </div>
          )
        ) : (
          <p className="inf-note">{result.status === "active" ? `@${result.xUsername} is already one of the Influencer 20.` : `@${result.xUsername} has already applied${result.yours ? " from your account" : " from another RYVO account"}.`}</p>
        ))}
        {changing && <button type="button" className="inf-text-button" onClick={() => setChanging(false)}>Back to @{mine?.xUsername}</button>}
      </div>
    );
  }

  return (
    <div className="pro-page inf-page">
      <div className="page-heading"><div><p className="eyebrow">FOUNDING CREATORS</p><h1>Influencer 20<span>.</span></h1>
        <p className="subheading">{seats} creators share {percent}% of RYVO’s revenue for {months} months, on top of their referral earnings.</p></div></div>
      {error && <p className="lc-error" role="alert">{error}</p>}
      <div className="inf-grid">
        <article className="pro-card glow-card inf-card" aria-labelledby="inf-title">
          <header className="pro-card-head">
            <span className="pro-badge inf-badge"><Icon name="spark" size={14} /> Only {seats} seats</span>
            <h2 id="inf-title">RYVO Influencer 20</h2>
            <p>Bring RYVO to your audience and share in what it earns.</p>
          </header>
          <ul className="pro-perks">
            <li><span className="pro-perk-n">1</span><div><b>{percent}% of RYVO’s revenue</b><span>Shared by the {seats} creators every month for {months} months, even if you don’t refer anyone.</span></div></li>
            <li><span className="pro-perk-n">2</span><div><b>Your referral earnings, on top</b><span>Players who join through your link still earn you your normal referral commission.</span></div></li>
            <li><span className="pro-perk-n">3</span><div><b>A special link of your own</b><span>A short link to share with your followers, ready the moment you activate.</span></div></li>
          </ul>
          <div className="pro-price">
            <div><strong>{percent}%</strong><span>of RYVO’s revenue · {months} months</span></div>
            <div className="pro-seats"><b>{Math.max(0, seats - taken)}</b><span>of {seats} seats left</span>
              <i style={{ width: `${Math.min(100, (taken / Math.max(1, seats)) * 100)}%` }} /></div>
          </div>
          <Steps at={stepFor(status)} />
          {state ? panel : !error && <p className="pro-note">Loading…</p>}
        </article>
        <section className="pro-panel inf-criteria" aria-labelledby="inf-criteria-title">
          <h3 id="inf-criteria-title">Who we’re looking for</h3>
          <p className="jc-fine">The RYVO team checks every application by hand on your X profile.</p>
          <ul>
            {CRITERIA.map(([title, text]) => <li key={title}><span><Icon name="check" size={14} /></span><div><b>{title}</b><small>{text}</small></div></li>)}
          </ul>
        </section>
      </div>
    </div>
  );
}

const FILTERS: [InfluencerStatus | "all", string][] = [["pending", "To review"], ["approved", "Approved"], ["active", "Active"], ["rejected", "Rejected"], ["removed", "Removed"], ["all", "All"]];

/** Admin: review applications, hold the 20 seats, open or close applications. */
export function InfluencerAdmin() {
  const [list, setList] = useState<InfluencerList | null>(null);
  const [filter, setFilter] = useState<InfluencerStatus | "all">("pending");
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [seats, setSeats] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    influencer<InfluencerList>("list").then((l) => { if (active) setList(l); }).catch((e: Error) => { if (active) setError(e.message); });
    return () => { active = false; };
  }, []);

  async function run(action: string, payload: Record<string, unknown>) {
    setBusy(true); setError("");
    try { setList(await influencer<InfluencerList>(action, payload)); setSeats(""); }
    catch (e) { setError(e instanceof Error ? e.message : "That didn’t work."); }
    finally { setBusy(false); }
  }

  if (!list) return <section className="ops-panel"><h2>Influencer 20</h2><p className="ops-context">{error || "Loading…"}</p></section>;
  const rows = list.applications.filter((a) => filter === "all" || a.status === filter);
  const count = (s: InfluencerStatus) => list.applications.filter((a) => a.status === s).length;
  const seatsValue = seats === "" ? String(list.seats) : seats;
  const decide = (a: InfluencerReview, decision: string) => void run("review", { userId: a.userId, decision, note: notes[a.userId] ?? "" });

  return (
    <section className="ops-panel inf-admin" aria-labelledby="inf-admin-title">
      <h2 id="inf-admin-title">Influencer 20</h2>
      <p className="ops-context">Open each post to check the code matches, then check the profile against the criteria. Approving holds a seat; the creator activates their link themselves.</p>
      <div className="inf-admin-bar">
        <b>{list.taken} of {list.seats} seats held</b>
        <form onSubmit={(e) => { e.preventDefault(); void run("settings", { seats: Number(seatsValue) }); }}>
          <label>Seats <input inputMode="numeric" value={seatsValue} onChange={(e) => setSeats(e.target.value.replace(/\D/g, "").slice(0, 4))} /></label>
          <button className="secondary" disabled={busy || seatsValue === String(list.seats) || !Number(seatsValue)}>Save</button>
        </form>
        <button className="secondary" disabled={busy} onClick={() => void run("settings", { open: !list.open })}>{list.open ? "Close applications" : "Open applications"}</button>
      </div>
      <div className="inf-filters" role="tablist" aria-label="Filter applications">
        {FILTERS.map(([key, label]) => (
          <button key={key} role="tab" aria-selected={filter === key} className={filter === key ? "is-on" : ""} onClick={() => setFilter(key)}>
            {label}{key !== "all" && count(key) > 0 ? ` · ${count(key)}` : ""}
          </button>
        ))}
      </div>
      {error && <p className="lc-error" role="alert">{error}</p>}
      {rows.length ? (
        <ul className="inf-admin-list">
          {rows.map((a) => (
            <li key={a.userId}>
              <div className="inf-admin-who">
                <a href={`https://x.com/${a.xUsername}`} target="_blank" rel="noopener noreferrer"><b>@{a.xUsername}</b></a>
                <small>RYVO: {a.ryvoUsername ?? "no username"}{a.email ? ` · ${a.email}` : ""}</small>
                <small>Code <code>RYVO-{a.code}</code>{a.submittedAt ? ` · sent ${new Date(a.submittedAt).toLocaleDateString()}` : ""}</small>
              </div>
              <span className={`inf-status is-${a.status}`}>{a.status}</span>
              <div className="inf-admin-actions">
                {a.postUrl && <a className="secondary" href={a.postUrl} target="_blank" rel="noopener noreferrer">Open post</a>}
                {(a.status === "pending" || a.status === "approved" || a.status === "active") && (
                  <input aria-label={`Note for @${a.xUsername}`} placeholder="Note to the creator (optional)" value={notes[a.userId] ?? ""} onChange={(e) => setNotes({ ...notes, [a.userId]: e.target.value })} />
                )}
                {a.status === "pending" && <button className="primary" disabled={busy || list.taken >= list.seats} onClick={() => decide(a, "approve")}>Approve</button>}
                {(a.status === "pending" || a.status === "approved") && <button className="secondary" disabled={busy} onClick={() => decide(a, "reject")}>Reject</button>}
                {a.status === "active" && <button className="secondary" disabled={busy} onClick={() => decide(a, "remove")}>Remove</button>}
              </div>
              {a.note && <small className="inf-admin-note">Note: {a.note}</small>}
            </li>
          ))}
        </ul>
      ) : <p className="ops-context">Nothing here yet.</p>}
    </section>
  );
}
