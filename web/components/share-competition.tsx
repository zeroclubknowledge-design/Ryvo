"use client";

import type { User } from "@supabase/supabase-js";
import Link from "next/link";
import { useState } from "react";

import { money, type Competition } from "@/lib/demo";
import { useEconomics } from "@/lib/use-economics";

/* Share a competition so its seats fill and the draws open sooner. When the
   sharer is signed in, the link carries their referral code (?ref=), so
   friends who sign up through it count as their referrals. */

export function ShareCompetition({ competition: c, user, waiting = false }: { competition: Competition; user: User | null; waiting?: boolean }) {
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  const { current } = useEconomics();
  const rate = Number(current?.referrals ?? 50);
  const left = Math.max(0, c.capacity - c.joined);
  if (left === 0) return null;

  const raw = typeof user?.user_metadata?.username === "string" ? user.user_metadata.username.trim().toLowerCase() : "";
  const username = /^[a-z0-9_.]{3,24}$/.test(raw) ? raw : "";
  // Same referral code as the Invite page link: friends who join through it are yours.
  // Short and readable: ryvoplayers.com/<competition>/<username>, e.g. /thefisherman/verse.
  // Before the competition has its short name, the username-first /j/ link still works.
  const slug = (c as Competition & { slug?: string }).slug;
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const page = !origin ? "" : username
    ? (slug && /^[a-z0-9]{2,50}$/.test(slug) ? `${origin}/${slug}/${encodeURIComponent(username)}` : `${origin}/j/${encodeURIComponent(username)}/${encodeURIComponent(c.id)}`)
    : `${origin}/collection/${encodeURIComponent(c.id)}`;
  // WhatsApp, X and Telegram keep the preview of a link they've seen before. Adding the
  // seats left makes a new link whenever a seat fills, so the preview shows the live count.
  const link = page && `${page}?seats=${left}`;
  const text = `Join me on RYVO: "${c.title}" 🧩\n\n${left.toLocaleString()} of ${c.capacity.toLocaleString()} seats left · ${money(c.prize)} prize pool. The battle starts when every seat is filled 👇`;
  const full = `${text}\n${link}`;
  const encoded = encodeURIComponent(full);

  async function copy() {
    setError("");
    try { await navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 1800); }
    catch { setError("Couldn’t copy. Press and hold the link to copy it."); }
  }

  async function share() {
    if (navigator.share) {
      try { await navigator.share({ title: c.title, text, url: link }); } catch { /* closed the share sheet */ }
    } else void copy();
  }

  return (
    <section className="share-comp" aria-labelledby={`share-${c.id}`}>
      <div className="share-comp-head">
        <div>
          <h2 id={`share-${c.id}`}>{waiting ? "Start the battle sooner" : "Bring your friends"}</h2>
          <p>Draws open when all {c.capacity.toLocaleString()} seats fill. {left.toLocaleString()} {left === 1 ? "seat is" : "seats are"} left: share the link so the battle starts on time.</p>
        </div>
        <b className="share-comp-left">{c.joined.toLocaleString()}<span>/{c.capacity.toLocaleString()}</span></b>
      </div>
      <i className="share-comp-bar" aria-hidden><i style={{ width: `${Math.min(100, (c.joined / Math.max(1, c.capacity)) * 100)}%` }} /></i>
      {username && <p className="share-comp-earn"><b>Your link · @{username}</b>Earn {rate}% of what every friend pays when they join RYVO through it.</p>}
      <div className="share-comp-link">
        <input readOnly aria-label={username ? "Your competition link" : "Competition link"} value={page.replace(/^https?:\/\/(www\.)?/, "")} />
        <button type="button" onClick={() => void copy()}>{copied ? "Copied" : "Copy"}</button>
      </div>
      <div className="share-comp-actions">
        <button type="button" className="primary" onClick={() => void share()}>Share</button>
        <a aria-label="Share on X" href={`https://x.com/intent/post?text=${encoded}`} target="_blank" rel="noopener noreferrer"><svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M17.75 3h3.07l-6.7 7.66L22 21h-6.17l-4.83-6.32L5.47 21H2.4l7.17-8.2L2 3h6.33l4.37 5.77L17.75 3Zm-1.08 16.17h1.7L7.4 4.74H5.58l11.09 14.43Z"/></svg></a>
        <a href={`https://wa.me/?text=${encoded}`} target="_blank" rel="noopener noreferrer">WhatsApp</a>
        <a href={`https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(text)}`} target="_blank" rel="noopener noreferrer">Telegram</a>
      </div>
      {username ? <p className="share-comp-fine">Counts for friends new to RYVO: they sign up through your link (or enter {username} as their referral code) before their first entry. You then earn {rate}% of every entry they pay, paid in USDC to your earnings.</p>
        : user ? <p className="share-comp-fine">Add a username to your profile to get your own link and earn {rate}% of what friends pay. <Link href="/profile/edit">Add a username</Link></p>
        : <p className="share-comp-fine">Have a RYVO account? <Link href={`/signin?next=/collection/${encodeURIComponent(c.id)}`}>Sign in</Link> to get your own link and earn {rate}% of what friends pay.</p>}
      {error && <p className="lc-error" role="alert">{error}</p>}
    </section>
  );
}
