"use client";

import { useCallback, useEffect, useState } from "react";

import { Icon } from "@/components/collection-art";
import type { LaunchDraft } from "@/lib/competition-pay";
import { market, OPEN, orderStatus, type MerchantOffer, type MerchantOrder } from "@/lib/merchant-market";
import { supabase } from "@/lib/supabase";
import { currencyDigits, localMoney } from "@/lib/solana-config";

/* Pay for an entry or a launch by bank transfer to an approved merchant.
   The merchant's USDC float, already held by Ryvo, pays the competition
   once they confirm your transfer arrived. */

export type PayMethod = "ryvo" | "wallet" | "merchant";

export function PayMethodTabs({ value, onChange }: { value: PayMethod; onChange: (m: PayMethod) => void }) {
  return (
    <div className="px-tabs mp-tabs" role="tablist" aria-label="How you’ll pay">
      <button role="tab" aria-selected={value === "ryvo"} className={value === "ryvo" ? "is-on" : ""} onClick={() => onChange("ryvo")}>RYVO Wallet</button>
      <button role="tab" aria-selected={value === "wallet"} className={value === "wallet" ? "is-on" : ""} onClick={() => onChange("wallet")}>Phantom</button>
      <button role="tab" aria-selected={value === "merchant"} className={value === "merchant" ? "is-on" : ""} onClick={() => onChange("merchant")}>Bank transfer</button>
    </div>
  );
}

type Props = {
  kind: "entry" | "launch"; competitionId: string; draft?: LaunchDraft; amountMicro: number; disabled?: boolean;
  onPaid: (result: { status: "paid" | "refund_due"; competitionId: string }) => void;
};

export function MerchantPay({ kind, competitionId, draft, amountMicro, disabled, onPaid }: Props) {
  const [offers, setOffers] = useState<MerchantOffer[] | null>(null);
  const [order, setOrder] = useState<MerchantOrder | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision((v) => v + 1), []);

  // Load the open order for this competition, or the merchants who can cover it.
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [mine, payments] = await Promise.all([
          market<MerchantOrder[]>("my-orders"),
          supabase().from("ryvo_competition_payments").select("id").eq("competition_id", competitionId).eq("kind", kind),
        ]);
        if (payments.error) throw Error("Couldn’t check your registration payments. Please try again.");
        const ids = new Set((payments.data ?? []).map(p => p.id));
        const current = mine.find((o) => o.kind === "fund" && o.competitionId === competitionId && o.payment_id && ids.has(o.payment_id));
        if (!active) return;
        if (current && OPEN.includes(current.status)) { setOrder(current); return; }
        if (current?.status === "completed") { setOrder(null); onPaid({ status: current.note ? "refund_due" : "paid", competitionId }); return; }
        if (current && order?.id === current.id) setNotice(current.note || `That order was ${orderStatus(current).toLowerCase()}. Choose a merchant to try again.`);
        setOrder(null);
        const list = await market<MerchantOffer[]>("fund-merchants", { amountMicro });
        if (active) { setOffers(list); setError(""); }
      } catch (e) {
        if (active) { setOffers([]); setError(e instanceof Error ? e.message : "Couldn’t load merchants."); }
      }
    })();
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `order` is read only to explain a closed order.
  }, [competitionId, kind, amountMicro, revision]);

  // While an order is open, keep it live.
  useEffect(() => {
    if (!order) return;
    const t = setInterval(() => { if (document.visibilityState === "visible") refresh(); }, 6000);
    return () => clearInterval(t);
  }, [order, refresh]);

  async function open(merchantId: string) {
    setBusy(merchantId); setError(""); setNotice("");
    try {
      await market("fund-open", { kind, competitionId, draft, merchantId, expectedMicro: amountMicro });
      refresh();
    } catch (e) { setError(e instanceof Error ? e.message : "Couldn’t start the order."); }
    finally { setBusy(""); }
  }

  if (order) return <FundOrderCard order={order} onChanged={refresh} />;

  return (
    <div className="mp">
      <p className="mp-lede">Pay an approved merchant from your bank. They confirm it arrived, and Ryvo completes your {kind === "launch" ? "launch" : "entry"} from their USDC balance.</p>
      {notice && <p className="mp-notice" role="status">{notice}</p>}
      {offers === null ? <p className="px-muted">Finding merchants…</p> : offers.length === 0 ? (
        <div className="px-empty small"><p>{error || "No merchant can cover this amount right now. Pay with your USDC wallet, or check back soon."}</p></div>
      ) : (
        <div className="mp-offers">
          <p className="mp-hint">Each merchant sets their own price. Cheapest first.</p>
          {offers.map((m) => (
            <article className="mp-offer" key={m.id}>
              <span className="px-monogram" aria-hidden="true">{m.name.slice(0, 1).toUpperCase()}</span>
              <div className="mp-offer-copy">
                <b>{m.name} <span className="px-badge" title="Approved by Ryvo"><Icon name="check" size={12} /></span></b>
                <span>{Number(m.completed).toLocaleString()} completed{m.minutes != null ? ` · ~${Math.max(1, Number(m.minutes))} min` : ""}</span>
              </div>
              <div className="mp-price"><strong>{localMoney(m.rate, m.currency)}</strong><span>per 1 USDC</span></div>
              <button className="primary" disabled={disabled || !!busy} onClick={() => void open(m.id)}>
                {busy === m.id ? "Starting…" : `Pay ${localMoney(Number(m.fiatMinor), m.currency)}`}
              </button>
            </article>
          ))}
        </div>
      )}
      {error && offers && offers.length > 0 && <p className="lc-error" role="alert">{error}</p>}
    </div>
  );
}

function FundOrderCard({ order: o, onChanged }: { order: MerchantOrder; onChanged: () => void }) {
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const left = Math.max(0, new Date(o.expires_at).getTime() - now);
  const step = o.status === "awaiting_payment" ? 0 : 1;
  const note = o.id.slice(0, 8).toUpperCase();
  const amount = String(Number(o.fiat_minor) / 10 ** currencyDigits(o.currency));

  async function act(action: string, extra: Record<string, unknown> = {}) {
    setBusy(action); setError("");
    try { await market(action, { id: o.id, ...extra }); onChanged(); } catch (e) { setError(e instanceof Error ? e.message : "That didn’t go through."); } finally { setBusy(""); }
  }
  const copy = async (label: string, value: string) => { try { await navigator.clipboard.writeText(value); setCopied(label); setTimeout(() => setCopied(""), 1400); } catch { /* blocked */ } };

  return (
    <article className="px-order mp-order">
      <div className="px-order-head">
        <div><span className="px-muted">Paying {o.merchant}</span><strong>{localMoney(Number(o.fiat_minor), o.currency)}</strong></div>
        <span className={`px-status is-${o.status}`}>{orderStatus(o)}</span>
      </div>
      <ol className="px-steps" aria-label="Order progress">
        {["Send the transfer", "Merchant confirms", "You’re in"].map((label, i) => (
          <li key={label} className={i < step ? "is-done" : i === step ? "is-current" : ""}><span>{i < step ? <Icon name="check" size={12} /> : i + 1}</span>{label}</li>
        ))}
      </ol>
      {o.status === "awaiting_payment" && (
        <>
          <div className="px-timer" role="timer" aria-live="off">Send within <b>{Math.floor(left / 60000)}:{String(Math.floor((left % 60000) / 1000)).padStart(2, "0")}</b></div>
          <dl className="px-pay">
            {[["Amount", localMoney(Number(o.fiat_minor), o.currency), amount], ["Bank", o.bank_name, o.bank_name], ["Account name", o.account_name, o.account_name], ["Account number", o.account_number, o.account_number], ["Transfer note", note, note]].map(([k, v, c]) => (
              <div key={k}><dt>{k}</dt><dd>{v}<button className="px-copy" onClick={() => void copy(k, c)} aria-label={`Copy ${k}`}>{copied === k ? "Copied" : "Copy"}</button></dd></div>
            ))}
          </dl>
          <div className="px-actions">
            <button className="lc-ghost" disabled={!!busy} onClick={() => void act("cancel")}>Cancel</button>
            <button className="primary" disabled={!!busy} onClick={() => void act("mark-paid")}>{busy === "mark-paid" ? "Saving…" : "I’ve sent it"}</button>
          </div>
        </>
      )}
      {o.status === "paid" && (
        <>
          <p className="px-waiting">{o.merchant} is checking for your transfer. This page updates the moment they confirm.</p>
          <div className="px-actions"><button className="lc-ghost" disabled={!!busy} onClick={() => void act("dispute", { reason: "Sent but not confirmed" })}>Open appeal</button></div>
        </>
      )}
      {o.status === "disputed" && <p className="px-waiting">Your appeal is open. Ryvo will review the transfer and contact you.</p>}
      {error && <p className="lc-error" role="alert">{error}</p>}
      <small className="px-fine">Pay only to the account above, from an account in your name, and include the transfer note.</small>
    </article>
  );
}
