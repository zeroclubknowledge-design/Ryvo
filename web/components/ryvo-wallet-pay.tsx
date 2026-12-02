"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import type { LaunchDraft } from "@/lib/competition-pay";
import { ryvoWallet, usdcText, type RyvoWalletState } from "@/lib/ryvo-wallet";

/** Pay an entry or launch from the RYVO Wallet: instant, no network fee. */
export function RyvoWalletPay({ kind, competitionId, draft, amountMicro, disabled, label, onPaid }: {
  kind: "entry" | "launch"; competitionId: string; draft?: LaunchDraft; amountMicro: number; disabled?: boolean; label: string;
  onPaid: (r: { status: "paid" | "refund_due"; competitionId: string }) => void;
}) {
  const [balance, setBalance] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    ryvoWallet<RyvoWalletState>("state").then((s) => { if (active) setBalance(s.availableMicro); }).catch((e: Error) => { if (active) setError(e.message); });
    return () => { active = false; };
  }, []);
  const short = balance !== null && balance < amountMicro;

  async function pay() {
    setBusy(true); setError("");
    try {
      const r = await ryvoWallet<{ status: "paid" | "refund_due"; competitionId: string }>("pay-competition", { kind, competitionId, draft, expectedMicro: amountMicro });
      onPaid(r);
    } catch (e) { setError(e instanceof Error ? e.message : "The payment didn’t go through. Nothing was taken."); }
    finally { setBusy(false); }
  }

  return (
    <div className="rw-pay">
      <p className="rw-pay-balance"><span>RYVO Wallet</span><b>{balance === null ? "…" : `${usdcText(balance)} USDC`}</b></p>
      {short ? (
        <>
          <p className="jc-fine">You need {usdcText(amountMicro - (balance ?? 0))} USDC more. Add USDC from your Solana wallet once, then pay instantly with no network fee.</p>
          <Link className="primary jc-cta" href="/wallet">Add USDC to RYVO Wallet</Link>
        </>
      ) : (
        <button className="primary jc-cta" disabled={busy || disabled || balance === null} onClick={() => void pay()}>{busy ? "Paying…" : label}</button>
      )}
      {error && <p className="lc-error" role="alert">{error}</p>}
      <p className="jc-fine">Paid from your RYVO Wallet. Instant, with no network fee.</p>
    </div>
  );
}
