"use client";

import { useWallet } from "@solana/wallet-adapter-react";
import { useCallback, useEffect, useState } from "react";

import { assetAmount } from "@/lib/exchange";
import { ExchangeMerchantDesk } from "@/components/exchange-merchant-desk";
import { RyvoSelect } from "@/components/ryvo-select";
import { WalletConnectOptions } from "@/components/wallet-page";
import { depositToTreasury, market, OPEN, orderStatus, recordPayout, sendPayout, transferLabel, usdc, type MerchantOrder, type Payout, type TransferStage } from "@/lib/merchant-market";
import { countries, currencyDigits, localMoney, shortAddress, TREASURY_ADDRESS } from "@/lib/solana-config";

/* Merchant studio: your USDC float held by Ryvo, your rates, the orders you
   confirm, and your rewards. Admins see the treasury: payouts to send,
   appeals to resolve and every merchant's float. */

type Desk = {
  currency: string; buy_rate_minor: number; sell_rate_minor: number; float_micro: number; reserved_micro: number; cashout_max_micro: number;
  payout_wallet: string | null; phantom_username: string | null; online: boolean; tokens: number; reward_cycle: number; counted_total: number; bonus_micro: number;
};
type DeskData = { desk: Desk; merchant: { name: string; bank: string; accountName: string; accountNumber: string }; orders: MerchantOrder[]; deposits: { id: string; amount_micro: number; confirmed_at: string }[]; payouts: Payout[] };
type AdminData = { payouts: Payout[]; paid: Payout[]; disputes: MerchantOrder[]; floats: { name: string; floatMicro: number; reservedMicro: number; online: boolean }[] };

const currencies = Array.from(new Set(countries.map((c) => c.currency)));
const when = (v: string) => new Date(v).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
const payoutLabel: Record<Payout["kind"], string> = { cashout: "Cash-out release", float: "Float withdrawal", bonus: "$10 reward", refund: "Cash-out refund" };

export function MerchantCryptoDesk({ admin = false }: { admin?: boolean }) {
  return admin ? <TreasuryDesk /> : <FloatDesk />;
}

/* ---------------------------------------------------------------- merchant */

function FloatDesk() {
  const {publicKey,signTransaction,sendTransaction, connected}=useWallet();
  const [data, setData] = useState<DeskData | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState("");
  const [stage, setStage] = useState<TransferStage | null>(null);
  const [add, setAdd] = useState("");
  const [withdraw, setWithdraw] = useState("");
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision((v) => v + 1), []);

  useEffect(() => {
    let active = true;
    market<DeskData>("desk").then((d) => { if (active) { setData(d); setError(""); } }).catch((e: Error) => { if (active) setError(e.message); });
    const t = setInterval(() => { if (document.visibilityState === "visible") setRevision((v) => v + 1); }, 10000);
    return () => { active = false; clearInterval(t); };
  }, [revision]);

  async function run(key: string, task: () => Promise<unknown>, done?: string) {
    setBusy(key); setError(""); setNotice("");
    try { await task(); if (done) setNotice(done); refresh(); }
    catch (e) { setError(e instanceof Error ? e.message : "That didn’t go through."); }
    finally { setBusy(""); setStage(null); }
  }

  if (!data) return <section className="ops-panel">{error ? <p className="ops-context" role="alert">{error}</p> : <p className="ops-context">Opening your desk…</p>}</section>;
  const d = data.desk;
  const free = Number(d.float_micro) - Number(d.reserved_micro);
  const open = data.orders.filter((o) => OPEN.includes(o.status));
  const addMicro = Math.round(Number(add || 0) * 1e6), withdrawMicro = Math.round(Number(withdraw || 0) * 1e6);

  return (
    <div className="mcd">
      {error && <div className="ops-alert" role="alert"><div><b>Something needs attention.</b><p>{error}</p></div></div>}
      {notice && <p className="mcd-notice" role="status">{notice}</p>}

      <div className="mcd-grid">
        <section className="ops-panel mcd-float">
          <div className="ops-panel-heading"><h2>Your float</h2><span className={`ops-status status-${d.online ? "approved" : "suspended"}`}>{d.online ? "Online" : "Offline"}</span></div>
          <strong className="mcd-big">{usdc(d.float_micro)}</strong>
          <p className="ops-context">{usdc(free)} free · {usdc(d.reserved_micro)} reserved for open orders. Ryvo holds it in the treasury and uses it to pay for players who pay you by bank transfer.</p>
          {connected && publicKey && signTransaction ? (
            <div className="mcd-inline">
              <label className="lc-field"><span>Add USDC from {shortAddress(publicKey.toBase58())}</span><input inputMode="decimal" value={add} placeholder="100.00" onChange={(e) => setAdd(e.target.value.replace(/[^\d.]/g, ""))} /></label>
              <button className="primary" disabled={!!busy || addMicro < 1_000_000} onClick={() => void run("add", () => depositToTreasury({ kind: "float", amountMicro: addMicro }, { publicKey, signTransaction, sendTransaction }, setStage).then(() => setAdd("")), "Float added. It’s ready to sell.")}>
                {busy === "add" && stage ? transferLabel(stage) : "Add float"}
              </button>
            </div>
          ) : <div className="mcd-connect"><p className="ops-context">Connect Phantom to add float.</p><WalletConnectOptions /></div>}
          <div className="mcd-inline">
            <label className="lc-field"><span>Withdraw to your Phantom wallet</span><input inputMode="decimal" value={withdraw} placeholder={(free / 1e6).toFixed(2)} onChange={(e) => setWithdraw(e.target.value.replace(/[^\d.]/g, ""))} /></label>
            <button className="lc-ghost" disabled={!!busy || withdrawMicro < 1_000_000} onClick={() => void run("withdraw", () => market("withdraw-float", { amountMicro: withdrawMicro }).then(() => setWithdraw("")), "Withdrawal requested. Ryvo will send it to your Phantom wallet.")}>Request</button>
          </div>
        </section>

        <section className="ops-panel mcd-rewards">
          <div className="ops-panel-heading"><h2>Your rewards</h2></div>
          <div className="mcd-reward-row"><div><strong>{Number(d.tokens).toLocaleString("en-US", { maximumFractionDigits: 1 })}</strong><span>RYVO Token earned · 0.5 per transaction</span></div></div>
          <div className="mcd-cycle">
            <div><span>Next $10 reward</span><b>{d.reward_cycle} / 100 transactions</b></div>
            <progress max={100} value={d.reward_cycle} aria-label="Transactions toward your next $10" />
          </div>
          <div className="mcd-inline">
            <p className="ops-context">{Number(d.bonus_micro) >= 10_000_000 ? `${usdc(d.bonus_micro)} ready to withdraw.` : "Withdraw once it reaches $10."}</p>
            <button className="primary" disabled={!!busy || Number(d.bonus_micro) < 10_000_000} onClick={() => void run("bonus", () => market("withdraw-bonus"), "Reward requested. Ryvo will send it to your Phantom wallet.")}>Withdraw {usdc(d.bonus_micro)}</button>
          </div>
          <small className="ops-context">Eligible checkout transactions and earlier USDC cash-outs of $2 or more count. Your own accounts don’t, and each player counts for up to 3 a day. New multi-asset P2P trades do not earn these rewards yet.</small>
        </section>
      </div>

      <ExchangeMerchantDesk/>
      <DeskSettings desk={d} busy={busy === "save"} onSave={(payload) => void run("save", () => market("save-desk", payload), "Desk saved.")} />

      <section className="ops-panel">
        <div className="ops-panel-heading"><h2>Orders to handle</h2></div>
        {open.length ? <div className="mcd-orders">{open.map((o) => <DeskOrder key={o.id} order={o} busy={busy === o.id} act={(action, extra) => void run(o.id, () => market(action, { id: o.id, ...extra }))} />)}</div>
          : <p className="ops-context">Nothing waiting. When a player pays you or sells to you, it appears here.</p>}
      </section>

      {(data.orders.some((o) => !OPEN.includes(o.status)) || data.payouts.length > 0) && (
        <section className="ops-panel">
          <div className="ops-panel-heading"><h2>History</h2></div>
          <div className="px-history">
            {data.payouts.map((p) => (
              <div key={p.id} className="px-history-row"><div><b>{payoutLabel[p.kind]} · {assetAmount(p.amount_micro,p.asset??"USDC")}</b><span>To {shortAddress(p.wallet)} · {when(p.created_at)}</span></div><span className={`px-status is-${p.status === "paid" ? "completed" : "paid"}`}>{p.status === "paid" ? "Sent" : "Queued"}</span></div>
            ))}
            {data.orders.filter((o) => !OPEN.includes(o.status)).map((o) => (
              <div key={o.id} className="px-history-row"><div><b>{o.kind === "fund" ? o.purpose : `Bought ${usdc(o.amount_micro)}`}</b><span>{o.player} · {localMoney(Number(o.fiat_minor), o.currency)} · {when(o.created_at)}</span></div><span className={`px-status is-${o.status}`}>{orderStatus(o, "merchant")}</span></div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function DeskSettings({ desk: d, busy, onSave }: { desk: Desk; busy: boolean; onSave: (payload: Record<string, unknown>) => void }) {
  const { publicKey } = useWallet();
  const [currency, setCurrency] = useState(d.currency);
  const digits = currencyDigits(currency);
  const [buy, setBuy] = useState(d.buy_rate_minor ? String(d.buy_rate_minor / 10 ** currencyDigits(d.currency)) : "");
  const [sell, setSell] = useState(d.sell_rate_minor ? String(d.sell_rate_minor / 10 ** currencyDigits(d.currency)) : "");
  const [max, setMax] = useState(String(Number(d.cashout_max_micro) / 1e6));
  const [wallet, setWallet] = useState(d.payout_wallet ?? "");
  const [username, setUsername] = useState(d.phantom_username ? `@${d.phantom_username}` : "");
  const [online, setOnline] = useState(d.online);
  const save = () => onSave({
    currency, buyRate: Math.round(Number(buy || 0) * 10 ** digits), sellRate: Math.round(Number(sell || 0) * 10 ** digits),
    cashoutMaxMicro: Math.round(Number(max || 0) * 1e6), payoutWallet: wallet.trim(), phantomUsername: username.trim(), online,
  });
  return (
    <section className="ops-panel">
      <div className="ops-panel-heading"><h2>Your desk</h2></div>
      <div className="mcd-ad-grid">
        <label className="lc-field"><span>Currency</span><RyvoSelect label="Currency" value={currency} onValueChange={setCurrency} options={currencies.map((c) => ({ value: c, label: c }))} /></label>
        <label className="lc-field"><span>Your selling price ({currency} per 1 USDC)</span><input inputMode="decimal" value={buy} placeholder="1550" onChange={(e) => setBuy(e.target.value.replace(/[^\d.]/g, ""))} /></label>
        <label className="lc-field"><span>Your buying price ({currency} per 1 USDC)</span><input inputMode="decimal" value={sell} placeholder="1450" onChange={(e) => setSell(e.target.value.replace(/[^\d.]/g, ""))} /></label>
        <label className="lc-field"><span>Most you’ll buy per order (USDC)</span><input inputMode="decimal" value={max} onChange={(e) => setMax(e.target.value.replace(/[^\d.]/g, ""))} /></label>
        <label className="lc-field"><span>Phantom username</span><input value={username} placeholder="@yourname" autoComplete="off" onChange={(e) => setUsername(e.target.value.replace(/\s/g, ""))} /></label>
        <label className="lc-field"><span>Phantom wallet address</span><input value={wallet} placeholder="Where Ryvo pays you" autoComplete="off" spellCheck={false} onChange={(e) => setWallet(e.target.value.trim())} /></label>
      </div>
      {publicKey && wallet !== publicKey.toBase58() && <button className="mcd-link" onClick={() => setWallet(publicKey.toBase58())}>Use my connected wallet ({shortAddress(publicKey.toBase58())})</button>}
      <p className="ops-context">You choose your own prices. Players see every online merchant’s price and pick who to pay: your selling price is what a player pays you for each 1 USDC when they join or launch, your buying price is what you pay them for each 1 USDC they cash out. Your Phantom username helps Ryvo send cash-out releases, float withdrawals and rewards to you fast. Payouts always go to the wallet address above.</p>
      <div className="mcd-ad-actions">
        <label className="mcd-toggle"><input type="checkbox" checked={online} onChange={(e) => setOnline(e.target.checked)} /> Online — show me to players</label>
        <button className="primary" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save desk"}</button>
      </div>
    </section>
  );
}

function DeskOrder({ order: o, busy, act }: { order: MerchantOrder; busy: boolean; act: (action: string, extra?: Record<string, unknown>) => void }) {
  const fiat = localMoney(Number(o.fiat_minor), o.currency);
  return (
    <article className="mcd-order">
      <div className="mcd-order-main">
        <div>
          <b>{o.kind === "fund" ? `${o.player} pays you ${fiat}` : `Pay ${o.player} ${fiat}`}</b>
          <span>{o.kind === "fund" ? `${o.purpose} · ${usdc(o.amount_micro)} from your float · note ${o.id.slice(0, 8).toUpperCase()}` : `${o.bank_name} · ${o.account_name} · ${o.account_number} · you receive ${usdc(o.amount_micro)}`}</span>
        </div>
        <span className={`px-status is-${o.status}`}>{orderStatus(o, "merchant")}</span>
      </div>
      <div className="mcd-order-actions">
        {o.kind === "fund" && ["awaiting_payment", "paid"].includes(o.status) && <>
          {o.status === "awaiting_payment" && <button className="lc-ghost" disabled={busy} onClick={() => act("decline")}>Decline</button>}
          {o.status === "paid" && <button className="lc-ghost" disabled={busy} onClick={() => act("dispute", { reason: "Transfer not received" })}>Not received</button>}
          <button className="primary" disabled={busy} onClick={() => act("confirm-payment")}>Confirm {fiat} received</button>
        </>}
        {o.kind === "cashout" && o.status === "awaiting_merchant" && <>
          <button className="lc-ghost" disabled={busy} onClick={() => act("decline")}>Decline</button>
          <button className="primary" disabled={busy} onClick={() => act("fiat-sent")}>I’ve sent {fiat}</button>
        </>}
        {o.kind === "cashout" && o.status === "fiat_sent" && <>
          <span className="ops-context">Waiting for the player to confirm.</span>
          <button className="lc-ghost" disabled={busy} onClick={() => act("dispute", { reason: "Player hasn’t confirmed" })}>Open appeal</button>
        </>}
        {o.status === "awaiting_deposit" && <span className="ops-context">The player is sending USDC to Ryvo. Don’t pay yet.</span>}
        {o.status === "disputed" && <span className="ops-context">Under appeal. Ryvo will review it.</span>}
      </div>
    </article>
  );
}

/* ------------------------------------------------------------------ admin */

function TreasuryDesk() {
  const {publicKey,signTransaction,sendTransaction}=useWallet();
  const [data, setData] = useState<AdminData | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [stage, setStage] = useState<TransferStage | null>(null);
  const [sigs, setSigs] = useState<Record<string, string>>({});
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision((v) => v + 1), []);
  const isTreasury = publicKey?.toBase58() === TREASURY_ADDRESS;

  useEffect(() => {
    let active = true;
    market<AdminData>("admin-queue").then((d) => { if (active) { setData(d); setError(""); } }).catch((e: Error) => { if (active) setError(e.message); });
    const t = setInterval(() => { if (document.visibilityState === "visible") setRevision((v) => v + 1); }, 15000);
    return () => { active = false; clearInterval(t); };
  }, [revision]);

  async function run(key: string, task: () => Promise<unknown>) {
    setBusy(key); setError("");
    try { await task(); refresh(); } catch (e) { setError(e instanceof Error ? e.message : "That didn’t go through."); } finally { setBusy(""); setStage(null); }
  }

  return (
    <div className="mcd">
      {error && <div className="ops-alert" role="alert"><div><b>Something needs attention.</b><p>{error}</p></div></div>}
      <ExchangeMerchantDesk admin/>
      <section className="ops-panel">
        <div className="ops-panel-heading"><h2>Payouts to send</h2></div>
        <p className="ops-context">Send each payout from the treasury wallet ({shortAddress(TREASURY_ADDRESS)}). Connect it here and approve in Phantom, or send in the Phantom app (by username or address) and paste the transaction signature.</p>
        {!isTreasury && <div className="mcd-connect"><WalletConnectOptions /></div>}
        {!data ? <p className="ops-context">Loading…</p> : data.payouts.length === 0 ? <p className="ops-context">No payouts waiting.</p> : (
          <div className="mcd-orders">
            {data.payouts.map((p) => (
              <article className="mcd-order" key={p.id}>
                <div className="mcd-order-main">
                  <div><b>{assetAmount(p.amount_micro,p.asset??"USDC")} to {p.name}</b><span>{payoutLabel[p.kind]} · {p.phantom_username ? `@${p.phantom_username} · ` : ""}{p.wallet} · {when(p.created_at)}</span></div>
                  <span className="px-status is-paid">Queued</span>
                </div>
                <div className="mcd-order-actions">
                  <button className="primary" disabled={!!busy || !isTreasury || !signTransaction} onClick={() => publicKey && signTransaction && void run(p.id, () => sendPayout(p.id, { publicKey, signTransaction, sendTransaction }, setStage))}>
                    {busy === p.id && stage ? transferLabel(stage) : "Send with Phantom"}
                  </button>
                  <input className="mcd-sig" aria-label="Transaction signature" placeholder="…or paste the signature" value={sigs[p.id] ?? ""} onChange={(e) => setSigs({ ...sigs, [p.id]: e.target.value.trim() })} />
                  <button className="lc-ghost" disabled={!!busy || !(sigs[p.id] ?? "")} onClick={() => void run(`r${p.id}`, () => recordPayout(p.id, sigs[p.id]))}>Record</button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="ops-panel">
        <div className="ops-panel-heading"><h2>Appeals</h2></div>
        {!data?.disputes.length ? <p className="ops-context">No open appeals.</p> : (
          <div className="mcd-orders">
            {data.disputes.map((o) => (
              <article className="mcd-order" key={o.id}>
                <div className="mcd-order-main">
                  <div><b>{o.kind === "fund" ? `${o.purpose}` : `Cash-out · ${usdc(o.amount_micro)}`} · {localMoney(Number(o.fiat_minor), o.currency)}</b><span>Merchant {o.merchant} · {o.note} · {when(o.created_at)}</span></div>
                  <span className="px-status is-disputed">Under appeal</span>
                </div>
                <p className="mcd-reason">{o.kind === "fund" ? "Complete if the merchant received the transfer: their float pays the competition. Cancel if it never arrived." : "Complete if the player was paid: the USDC is queued for the merchant. Refund if they weren’t."}</p>
                <div className="mcd-order-actions">
                  <button className="lc-ghost" disabled={!!busy} onClick={() => void run(o.id, () => market("resolve", { id: o.id, outcome: "cancel" }))}>{o.kind === "fund" ? "Cancel" : "Refund player"}</button>
                  <button className="primary" disabled={!!busy} onClick={() => void run(o.id, () => market("resolve", { id: o.id, outcome: "complete" }))}>Complete</button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="ops-panel">
        <div className="ops-panel-heading"><h2>Merchant floats</h2></div>
        {!data?.floats.length ? <p className="ops-context">No merchant has added float yet.</p> : (
          <div className="px-history">
            {data.floats.map((f) => (
              <div className="px-history-row" key={f.name}><div><b>{f.name}</b><span>{usdc(f.reservedMicro)} reserved</span></div><span className="mcd-float-value">{usdc(f.floatMicro)} · {f.online ? "Online" : "Offline"}</span></div>
            ))}
          </div>
        )}
        {data && data.paid.length > 0 && <p className="ops-context">Last sent: {data.paid.slice(0, 5).map((p) => `${assetAmount(p.amount_micro,p.asset??"USDC")} (${p.signature?.slice(0, 8)}…)`).join(" · ")}</p>}
      </section>
    </div>
  );
}
