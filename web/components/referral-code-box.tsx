"use client";

import { useEffect, useState } from "react";

import { referredBy } from "@/lib/referral";
import { supabase } from "@/lib/supabase";

type Referrer = { username: string | null; canAdd: boolean };

/** A friend's referral code: open after sign-up until the first paid entry. Invite links fill it in. */
export function ReferralCodeBox({ username }: { username: string }) {
  const [info, setInfo] = useState<Referrer | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    supabase().rpc("ryvo_my_referrer").then(({ data, error: e }) => {
      if (!active || e) return;
      setInfo(data as Referrer);
      setCode((c) => c || referredBy(username) || "");
    });
    return () => { active = false; };
  }, [username]);

  if (!info || (!info.username && !info.canAdd)) return null;
  if (info.username) {
    return (
      <section className="ref-code-box" aria-labelledby="ref-code-title">
        <h3 id="ref-code-title">Referral code</h3>
        <p className="ref-code-linked">You joined with @{info.username}’s code.</p>
      </section>
    );
  }

  async function apply() {
    setBusy(true); setError("");
    const { data, error: e } = await supabase().rpc("ryvo_apply_referral", { code });
    if (e) setError(e.message); else setInfo({ username: (data as { username: string }).username, canAdd: false });
    setBusy(false);
  }

  return (
    <section className="ref-code-box" aria-labelledby="ref-code-title">
      <h3 id="ref-code-title">Got a friend’s referral code?</h3>
      <p>Enter it before your first paid entry. If you came from an invite link, it’s already filled in.</p>
      <div className="ref-code-row">
        <input aria-label="Referral code" value={code} maxLength={24} autoCapitalize="none" spellCheck={false} placeholder="Friend’s Ryvo username"
          onChange={(e) => setCode(e.target.value.toLowerCase().replace(/[^a-z0-9_.]/g, ""))} />
        <button className="primary" disabled={busy || code.length < 3} onClick={() => void apply()}>{busy ? "Applying…" : "Apply"}</button>
      </div>
      {error && <p className="lc-error" role="alert">{error}</p>}
    </section>
  );
}
