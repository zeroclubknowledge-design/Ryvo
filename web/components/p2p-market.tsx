"use client";

import { useWallet } from "@solana/wallet-adapter-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { Icon } from "@/components/collection-art";
import { WalletConnectOptions } from "@/components/wallet-page";
import { depositToTreasury, market, MIN_MICRO, OPEN, orderStatus, transferLabel, usdc, type MerchantOffer, type MerchantOrder, type TransferStage } from "@/lib/merchant-market";
import { localMoney, shortAddress } from "@/lib/solana-config";

/* P2P is for selling: turn USDC into local currency through an approved
   merchant. Ryvo holds the USDC until you confirm the merchant paid you.
   Buying happens at checkout — choose Bank transfer when you join or launch. */

type Source = "earnings" | "wallet";

export function P2PMarket() {
  const { publicKey, signTransaction, connected } = useWallet();
  const [amount, setAmount] = useState("");
  const [source, setSource] = useState<Source>("earnings");
  const [bank, setBank] = useState({ bankName: "", accountName: "", accountNumber: "" });
  const [earned, setEarned] = useState<number | null>(null);
  const [offers, setOffers] = useState<MerchantOffer[] | null>(null);
  const [orders, setOrders] = useState<MerchantOrder[]>([]);
  const [busy, setBusy] = useState("");
  const [stage, setStage] = useState<TransferStage | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision((v) => v + 1), []);

  const micro = Math.round(Number(amount || 0) * 1e6);
  const valid = micro >= MIN_MICRO && (source === "wallet" || earned === null || micro <= earned);
  const bankReady = bank.bankName.trim().length >= 2 && bank.accountName.trim().length >= 2 && /^\d{6,20}$/.test(bank.accountNumber);

  useEffect(() => {
    let active = true;
    market<MerchantOrder[]>("my-orders").then((r) => { if (active) setOrders(r); }).catch((e: Error) => { if (active) setError(e.message); });
    market<{ availableMicro: number }>("earnings").then((r) => { if (active) setEarned(Number(r.availableMicro)); }).catch(() => { if (active) setEarned(0); });
    return () => { active = false; };
  }, [revision]);

  // Merchants are listed for the amount once it reaches the $2 minimum.
  useEffect(() => {
    if (micro < MIN_MICRO) return;
    let active = true;
    const t = setTimeout(() => {
      market<MerchantOffer[]>("cashout-merchants", { amountMicro: micro }).then((r) => { if (active) setOffers(r); }).catch(() => { if (active) setOffers([]); });
    }, 300);
    return () => { active = false; clearTimeout(t); };
  }, [micro]);

  const open = orders.filter((o) => OPEN.includes(o.status));
  useEffect(() => {
    if (!open.length) return;
    const t = setInterval(() => { if (document.visibilityState === "visible") refresh(); }, 8000);
    return () => clearInterval(t);
  }, [open.length, refresh]);

  async function sell(merchantId: string) {
    setBusy(merchantId); setError("");
    try {
      const created = await market<{ id: string; status: string }>("cashout-open", { merchantId, amountMicro: micro, source, wallet: publicKey?.toBase58(), ...bank });
      if (created.status === "awaiting_deposit" && publicKey && signTransaction) {
        await depositToTreasury({ kind: "cashout", orderId: created.id }, { publicKey, signTransaction }, setStage).catch((e: Error) => setError(`${e.message} You can send it from your order below.`));
      }
      setAmount("");
      refresh();
    } catch (e) { setError(e instanceof Error ? e.message : "Couldn’t start the cash-out."); }
    finally { setBusy(""); setStage(null); }
  }

  return (
    <div className="px">
      {open.length > 0 && (
        <section className="px-section" aria-labelledby="px-open-title">
          <h2 id="px-open-title">Your open orders</h2>
          {open.map((o) => o.kind === "cashout" ? <CashoutOrderCard key={o.id} order={o} onChanged={refresh} /> : <FundRow key={o.id} order={o} />)}
        </section>
      )}

      <section className="px-section px-sell" aria-labelledby="px-sell-title">
        <div className="px-section-head">
          <h2 id="px-sell-title">Sell USDC for cash</h2>
          <span className="px-verified-note"><Icon name="check" size={14} /> Approved merchants only</span>
        </div>
        <div className="px-assets" role="tablist" aria-label="Sell from">
          {(["earnings", "wallet"] as const).map((s) => (
            <button key={s} role="tab" aria-selected={source === s} className={source === s ? "is-on" : ""} onClick={() => setSource(s)}>
              {s === "earnings" ? "Ryvo earnings" : "My Phantom wallet"}
            </button>
          ))}
        </div>
        <p className="px-muted">
          {source === "earnings"
            ? earned === null ? "Loading your earnings…" : `${usdc(earned)} available from prizes and sales.`
            : connected && publicKey ? `Sent from ${shortAddress(publicKey.toBase58())} to Ryvo, which holds it until you’re paid.` : "Connect the wallet you’re selling from."}
        </p>
        {source === "wallet" && !connected && <div className="px-connect"><WalletConnectOptions /></div>}

        <div className="px-filter-row">
          <label className="px-field"><span>You sell</span>
            <div className="px-amount"><input type="text" inputMode="decimal" placeholder="From 2.00" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} /><b>USDC</b></div>
          </label>
          <label className="px-field"><span>Your bank</span><input value={bank.bankName} onChange={(e) => setBank({ ...bank, bankName: e.target.value })} placeholder="e.g. Moniepoint" autoComplete="off" /></label>
          <label className="px-field"><span>Account name</span><input value={bank.accountName} onChange={(e) => setBank({ ...bank, accountName: e.target.value })} placeholder="Name on the account" autoComplete="name" /></label>
          <label className="px-field"><span>Account number</span><input inputMode="numeric" value={bank.accountNumber} onChange={(e) => setBank({ ...bank, accountNumber: e.target.value.replace(/\D/g, "").slice(0, 20) })} placeholder="0123456789" /></label>
        </div>
        {amount && !valid && <p className="lc-error">{micro < MIN_MICRO ? "The minimum is 2 USDC." : "That’s more than your Ryvo earnings."}</p>}

        {valid && (offers === null ? <p className="px-muted">Finding merchants…</p> : offers.length === 0 ? (
          <div className="px-empty small"><p>No merchant is buying that amount right now. Try a smaller amount or check back soon.</p></div>
        ) : (
          <div className="mp-offers">
            <p className="mp-hint">Each merchant sets their own price. Best payout first.</p>
            {offers.map((m) => (
              <article className="mp-offer" key={m.id}>
                <span className="px-monogram" aria-hidden="true">{m.name.slice(0, 1).toUpperCase()}</span>
                <div className="mp-offer-copy">
                  <b>{m.name} <span className="px-badge" title="Approved by Ryvo"><Icon name="check" size={12} /></span></b>
                  <span>{Number(m.completed).toLocaleString()} completed</span>
                </div>
                <div className="mp-price"><strong>{localMoney(m.rate, m.currency)}</strong><span>per 1 USDC</span></div>
                <button className="primary" disabled={!!busy || !bankReady || (source === "wallet" && (!connected || !signTransaction))} onClick={() => void sell(m.id)}>
                  {busy === m.id ? (stage ? transferLabel(stage) : "Starting…") : `Get ${localMoney(Number(m.fiatMinor), m.currency)}`}
                </button>
              </article>
            ))}
          </div>
        ))}
        {valid && !bankReady && offers && offers.length > 0 && <p className="px-muted">Add your bank details to choose a merchant.</p>}
        {error && <p className="lc-error" role="alert">{error}</p>}
      </section>

      {orders.some((o) => !open.includes(o)) && (
        <section className="px-section" aria-labelledby="px-history-title">
          <h2 id="px-history-title">Order history</h2>
          <div className="px-history">
            {orders.filter((o) => !open.includes(o)).map((o) => (
              <div key={o.id} className="px-history-row">
                <div><b>{o.kind === "cashout" ? `Sold ${usdc(o.amount_micro)}` : o.purpose || "Payment"}</b><span>{o.merchant} · {localMoney(Number(o.fiat_minor), o.currency)} · {new Date(o.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</span></div>
                <span className={`px-status is-${o.status}`}>{orderStatus(o)}</span>
              </div>
            ))}
          </div>
        </section>
      )}
      <p className="px-fine">Buying? Choose <b>Bank transfer</b> when you join or launch a challenge, and pay a merchant directly. Prefer your own route? USDC in your Phantom wallet can be sold anywhere.</p>
    </div>
  );
}

function FundRow({ order: o }: { order: MerchantOrder }) {
  return (
    <Link className="px-history-row mp-fund-row" href={o.purpose.startsWith("Launch") ? "/create" : `/collection/${o.competitionId}`}>
      <div><b>{o.purpose}</b><span>{o.merchant} · {localMoney(Number(o.fiat_minor), o.currency)}</span></div>
      <span className={`px-status is-${o.status}`}>{orderStatus(o)}</span>
    </Link>
  );
}

function CashoutOrderCard({ order: o, onChanged }: { order: MerchantOrder; onChanged: () => void }) {
  const { publicKey, signTransaction } = useWallet();
  const [busy, setBusy] = useState("");
  const [stage, setStage] = useState<TransferStage | null>(null);
  const [error, setError] = useState("");
  const step = o.status === "awaiting_deposit" ? 0 : o.status === "awaiting_merchant" ? 1 : 2;

  async function act(action: string, extra: Record<string, unknown> = {}) {
    setBusy(action); setError("");
    try { await market(action, { id: o.id, ...extra }); onChanged(); } catch (e) { setError(e instanceof Error ? e.message : "That didn’t go through."); } finally { setBusy(""); }
  }
  async function send() {
    if (!publicKey || !signTransaction) return;
    setBusy("send"); setError("");
    try { await depositToTreasury({ kind: "cashout", orderId: o.id }, { publicKey, signTransaction }, setStage); onChanged(); }
    catch (e) { setError(e instanceof Error ? e.message : "The transfer didn’t go through."); }
    finally { setBusy(""); setStage(null); }
  }

  return (
    <article className="px-order">
      <div className="px-order-head">
        <div><span className="px-muted">Selling {usdc(o.amount_micro)} to {o.merchant}</span><strong>{localMoney(Number(o.fiat_minor), o.currency)}</strong></div>
        <span className={`px-status is-${o.status}`}>{orderStatus(o)}</span>
      </div>
      <ol className="px-steps" aria-label="Order progress">
        {["Ryvo holds your USDC", "Merchant pays you", "You confirm"].map((label, i) => (
          <li key={label} className={i < step ? "is-done" : i === step ? "is-current" : ""}><span>{i < step ? <Icon name="check" size={12} /> : i + 1}</span>{label}</li>
        ))}
      </ol>
      {o.status === "awaiting_deposit" && (
        <>
          <p className="px-waiting">Send {usdc(o.amount_micro)} from {o.user_wallet ? shortAddress(o.user_wallet) : "your wallet"} to Ryvo. The merchant is told to pay you once it arrives.</p>
          <div className="px-actions">
            <button className="lc-ghost" disabled={!!busy} onClick={() => void act("cancel")}>Cancel</button>
            {publicKey?.toBase58() === o.user_wallet ? (
              <button className="primary" disabled={!!busy || !signTransaction} onClick={() => void send()}>{stage ? transferLabel(stage) : `Send ${usdc(o.amount_micro)}`}</button>
            ) : <WalletConnectOptions />}
          </div>
        </>
      )}
      {(o.status === "awaiting_merchant" || o.status === "fiat_sent") && (
        <>
          <p className="px-waiting">
            {o.status === "fiat_sent" ? `${o.merchant} says they’ve sent ${localMoney(Number(o.fiat_minor), o.currency)}. ` : `${o.merchant} is sending ${localMoney(Number(o.fiat_minor), o.currency)} to `}
            {o.status === "fiat_sent" ? "Check your bank, then confirm." : `${o.bank_name} · ${o.account_number}.`}
          </p>
          <div className="px-actions">
            {o.status === "awaiting_merchant" && <button className="lc-ghost" disabled={!!busy} onClick={() => void act("cancel")}>Cancel</button>}
            {o.status === "fiat_sent" && <button className="lc-ghost" disabled={!!busy} onClick={() => void act("dispute", { reason: "Not received" })}>Not received</button>}
            <button className="primary" disabled={!!busy} onClick={() => void act("confirm-received")}>{busy === "confirm-received" ? "Saving…" : "I’ve been paid"}</button>
          </div>
          <small className="px-fine">Only confirm once the money is in your account. Ryvo then releases the USDC to the merchant — this can’t be undone.</small>
        </>
      )}
      {o.status === "disputed" && <p className="px-waiting">Your appeal is open. Ryvo holds the USDC while it reviews the payment.</p>}
      {error && <p className="lc-error" role="alert">{error}</p>}
    </article>
  );
}

