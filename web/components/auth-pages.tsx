"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { BackLink } from "@/components/back-button";
import { Artwork, Icon } from "@/components/collection-art";
import { referredBy } from "@/lib/referral";
import { supabase } from "@/lib/supabase";

/* Sign up and sign in. New players confirm their email with the 6-digit code
   from the "Welcome to RYVO" email. Returning players sign in with their
   password, or ask for a 6-digit code by email ("Welcome back" email). */

const CODE_LENGTH = 6;
const RESEND_SECONDS = 60;
type CodeFor = "signup" | "email";

function friendly(e: unknown, fallback: string) {
  const text = e instanceof Error ? e.message : "";
  if (/rate limit|over_email_send_rate_limit|too many/i.test(text)) return "We’ve sent a lot of emails just now. Wait a minute, then try again.";
  if (/expired|invalid.*(otp|token)|token.*(invalid|expired)/i.test(text)) return "That code is wrong or has expired. Check the latest email, or send a new code.";
  if (/signups? not allowed|user not found/i.test(text)) return "There’s no RYVO account for that email yet. Create one to start playing.";
  return text || fallback;
}

/** Six boxes backed by one real input, so typing, pasting and phone code autofill all work. */
function CodeBoxes({ value, onChange, onComplete, disabled }: { value: string; onChange: (v: string) => void; onComplete: (v: string) => void; disabled: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);
  useEffect(() => { input.current?.focus(); }, []);
  return (
    <div className={`auth-code${focused ? " is-focused" : ""}`} onClick={() => input.current?.focus()}>
      <input
        ref={input}
        className="auth-code-input"
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]*"
        maxLength={CODE_LENGTH}
        aria-label={`${CODE_LENGTH}-digit code`}
        disabled={disabled}
        value={value}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onChange={(e) => {
          const next = e.target.value.replace(/\D/g, "").slice(0, CODE_LENGTH);
          onChange(next);
          if (next.length === CODE_LENGTH) onComplete(next);
        }}
      />
      <div className="auth-code-boxes" aria-hidden="true">
        {Array.from({ length: CODE_LENGTH }, (_, i) => (
          <span key={i} className={`${value[i] ? "is-filled" : ""}${focused && i === Math.min(value.length, CODE_LENGTH - 1) ? " is-active" : ""}`}>{value[i] ?? ""}</span>
        ))}
      </div>
    </div>
  );
}

export function AuthPage({ mode }: { mode: "signup" | "signin" }) {
  const signup = mode === "signup";
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [next, setNext] = useState("/explore");
  const [refCode, setRefCode] = useState("");
  // Sign in with an emailed code instead of a password.
  const [useCode, setUseCode] = useState(false);
  // The code step: which kind of code we sent, what the player typed, and the resend timer.
  const [codeFor, setCodeFor] = useState<CodeFor | null>(null);
  const [code, setCode] = useState("");
  const [wait, setWait] = useState(0);

  useEffect(() => {
    const timer = setTimeout(() => {
      setRefCode((c) => c || referredBy("") || "");
      const target = new URLSearchParams(location.search).get("next");
      if (target && (["/create", "/explore", "/boards", "/wallet", "/wallet/p2p", "/profile", "/merchant", "/admin", "/pro", "/tasks"].includes(target) || /^\/collection\/[a-z0-9-]{3,90}$/.test(target))) setNext(target);
      if (signup) {
        try {
          const p = JSON.parse(sessionStorage.getItem("ryvo-onboarding-draft") || "null");
          if (p) { setName(p.name || ""); setUsername(p.username || ""); }
        } catch {}
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [signup]);

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  const address = email.trim();
  const redirect = () => `${window.location.origin}/signin`;

  function enter() {
    sessionStorage.removeItem("ryvo-onboarding-draft");
    window.location.assign(next);
  }

  function openCodeStep(kind: CodeFor, note = "") {
    setCodeFor(kind); setCode(""); setWait(RESEND_SECONDS); setError(""); setMessage(note); setBusy(false);
  }

  async function sendSignInCode() {
    const { error } = await supabase().auth.signInWithOtp({ email: address, options: { shouldCreateUser: false } });
    if (error) throw error;
  }
  async function resendSignupCode() {
    const { error } = await supabase().auth.resend({ type: "signup", email: address, options: { emailRedirectTo: redirect() } });
    if (error) throw error;
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(""); setMessage("");
    if (signup && password !== confirm) { setError("Your passwords do not match."); return; }
    setBusy(true);
    try {
      const db = supabase();
      if (signup) {
        const { data, error } = await db.auth.signUp({
          email: address,
          password,
          options: {
            data: {
              name: name.trim(),
              username,
              referred_by: refCode.trim().toLowerCase() && refCode.trim().toLowerCase() !== username ? refCode.trim().toLowerCase() : referredBy(username),
            },
            emailRedirectTo: redirect(),
          },
        });
        if (error) throw error;
        if (!data.session) { openCodeStep("signup"); return; }
      } else if (useCode) {
        await sendSignInCode();
        openCodeStep("email");
        return;
      } else {
        const { error } = await db.auth.signInWithPassword({ email: address, password });
        if (error) {
          // Signed up but never confirmed: send a fresh code and confirm right here.
          if (/email not confirmed/i.test(error.message)) {
            await resendSignupCode();
            openCodeStep("signup", "Your email isn’t confirmed yet, so we’ve sent you a new code.");
            return;
          }
          throw error;
        }
      }
      enter();
    } catch (e) {
      setError(friendly(e, "Unable to access your account. Please try again."));
      setBusy(false);
    }
  }

  async function verify(token = code) {
    if (!codeFor || token.length !== CODE_LENGTH || busy) return;
    setBusy(true); setError(""); setMessage("");
    try {
      const { error } = await supabase().auth.verifyOtp({ email: address, token, type: codeFor });
      if (error) throw error;
      enter();
    } catch (e) {
      setError(friendly(e, "That code didn’t work. Try again."));
      setCode("");
      setBusy(false);
    }
  }

  async function resend() {
    if (wait > 0 || busy) return;
    setBusy(true); setError(""); setMessage("");
    try {
      if (codeFor === "signup") await resendSignupCode(); else await sendSignInCode();
      setWait(RESEND_SECONDS); setCode(""); setMessage(`A new code is on its way to ${address}.`);
    } catch (e) { setError(friendly(e, "We couldn’t send a new code. Try again.")); }
    finally { setBusy(false); }
  }

  const welcome = codeFor === "signup";

  return (
    <div className="auth-page">
      <section className="auth-art">
        <Artwork theme={signup ? "explorer" : "bloom"} />
        <div className="auth-art-shade" />
        <Link className="wordmark" href="/">
          <Image src="/ryvo-logo.png" alt="" width={46} height={46} />
          <span>Ryvo</span>
        </Link>
        <div className="auth-art-copy">
          <p className="eyebrow">{signup ? "YOUR NEXT ROUND STARTS HERE" : "BACK FOR YOUR NEXT MOVE?"}</p>
          <h2>{signup ? <>Your name.<br />Your board.<br /><em>Your game.</em></> : <>The board<br />is waiting.<br /><em>Let’s play.</em></>}</h2>
          <div>
            <span>✳</span>
            <p>{signup ? "Join the players racing for the complete picture." : "Sign in and pick up where your last piece left off."}</p>
          </div>
        </div>
      </section>
      <section className="auth-panel">
        {codeFor ? (
          <form className="auth-code-step" onSubmit={(e) => { e.preventDefault(); void verify(); }}>
            <p className="eyebrow">{welcome ? "ONE LAST STEP" : "WELCOME BACK, PLAYER"}</p>
            <h1>Check your email.</h1>
            <p className="auth-intro">
              We sent a {CODE_LENGTH}-digit code to <b className="auth-code-email">{address}</b>. Enter it here to {welcome ? "activate your player account" : "sign in"}.
            </p>
            <CodeBoxes value={code} onChange={(v) => { setCode(v); setError(""); }} onComplete={(v) => void verify(v)} disabled={busy} />
            {message && <p className="auth-confirmation" role="status">{message}</p>}
            {error && <p className="error" role="alert">{error}</p>}
            <button className="primary auth-submit" disabled={busy || code.length !== CODE_LENGTH}>
              {busy ? "Checking…" : welcome ? "Activate my account" : "Sign in & play"}
              <Icon name="arrow" />
            </button>
            <p className="auth-code-help">
              {wait > 0 ? <>No email? Check spam, or send a new code in <b>{wait}s</b>.</>
                : <>No email? Check spam, or <button type="button" className="auth-text-button" disabled={busy} onClick={() => void resend()}>send a new code</button>.</>}
            </p>
            <p className="auth-switch">
              Wrong email?{" "}
              <button type="button" className="auth-text-button" onClick={() => { setCodeFor(null); setCode(""); setError(""); setMessage(""); setBusy(false); }}>Change it</button>
            </p>
          </form>
        ) : (
          <form onSubmit={(e) => void submit(e)}>
            <p className="eyebrow">{signup ? "PLAYER REGISTRATION" : "WELCOME BACK, PLAYER"}</p>
            <h1>{signup ? "Get in the game." : "Your next move awaits."}</h1>
            <p className="auth-intro">
              {signup ? "Create your player account, enter competitions and launch challenges of your own."
                : useCode ? "We’ll email you a 6-digit code. No password needed." : "Sign in to your player account and get back to your boards."}
            </p>
            {signup && (
              <div className="auth-fields-row">
                <label>Player name
                  <input autoComplete="name" required minLength={2} maxLength={50} placeholder="Your player name" value={name} onChange={(e) => setName(e.target.value)} />
                </label>
                <label>Username
                  <input autoComplete="username" required pattern="[a-z0-9_.]{3,24}" placeholder="your.player.name" value={username} onChange={(e) => setUsername(e.target.value.toLowerCase())} />
                </label>
              </div>
            )}
            {signup && (
              <label>Referral code <small className="auth-optional">(optional)</small>
                <input autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={24} pattern="[a-z0-9_.]{3,24}" placeholder="Your friend’s Ryvo username" value={refCode}
                  onChange={(e) => setRefCode(e.target.value.toLowerCase().replace(/[^a-z0-9_.]/g, ""))} />
              </label>
            )}
            <label>Email address
              <input type="email" autoComplete="email" required maxLength={150} placeholder="player@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
            </label>
            {!useCode && (
              <label>Password
                <div className="auth-password">
                  <input type={show ? "text" : "password"} autoComplete={signup ? "new-password" : "current-password"} required minLength={8} maxLength={128}
                    placeholder={signup ? "At least 8 characters" : "Enter your password"} value={password} onChange={(e) => setPassword(e.target.value)} />
                  <button type="button" aria-label={show ? "Hide password" : "Show password"} onClick={() => setShow(!show)}>{show ? "Hide" : "Show"}</button>
                </div>
              </label>
            )}
            {signup && (
              <label>Confirm password
                <input type={show ? "text" : "password"} autoComplete="new-password" required minLength={8} maxLength={128} placeholder="Enter your password again" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
              </label>
            )}
            {message && <p className="auth-confirmation" role="status">{message}</p>}
            {error && <p className="error" role="alert">{error}</p>}
            <button className="primary auth-submit" disabled={busy}>
              {busy ? "Getting you ready…" : signup ? "Create player account" : useCode ? "Email me a code" : "Sign in & play"}
              <Icon name="arrow" />
            </button>
            {!signup && (
              <p className="auth-code-help">
                <button type="button" className="auth-text-button" onClick={() => { setUseCode(!useCode); setError(""); setMessage(""); }}>
                  {useCode ? "Use my password instead" : "Email me a 6-digit code instead"}
                </button>
              </p>
            )}
            <p className="auth-switch">
              {signup ? "Already in the game?" : "New to Ryvo?"}{" "}
              <Link href={`${signup ? "/signin" : "/signup"}?next=${encodeURIComponent(next)}`}>{signup ? "Sign in" : "Create your account"}</Link>
            </p>
          </form>
        )}
        <div className="auth-footer">
          <BackLink href={signup ? "/onboarding" : "/"} ariaLabel={signup ? "Back to onboarding" : "Back to Ryvo"} />
          <span>COLLECT. CONNECT. COMPLETE.</span>
          <span>RYVO / PLAYER ACCESS</span>
        </div>
      </section>
    </div>
  );
}
