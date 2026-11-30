"use client";

import { useWallet } from "@solana/wallet-adapter-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { supabase } from "@/lib/supabase";
import { ExchangeMarket } from "@/components/exchange-market";
import { Icon } from "@/components/collection-art";
import { WalletConnectOptions } from "@/components/wallet-page";
import { depositToTreasury, market, OPEN, orderStatus, transferLabel, usdc, type MerchantOrder, type TransferStage } from "@/lib/merchant-market";
import { localMoney, shortAddress } from "@/lib/solana-config";

export function P2PMarket(){return <><ExchangeMarket/><LegacyOrders/></>}
function LegacyOrders(){
 const [orders,setOrders]=useState<MerchantOrder[]>([]),[revision,setRevision]=useState(0),[owner,setOwner]=useState<string|null>(null);
 useEffect(()=>{let active=true;void supabase().auth.getUser().then(({data})=>{if(active)setOwner(data.user?.id??null)});const {data}=supabase().auth.onAuthStateChange((_event,session)=>setOwner(session?.user.id??null));return()=>{active=false;data.subscription.unsubscribe()}},[]);
 const refresh=useCallback(()=>setRevision(v=>v+1),[]);
 useEffect(()=>{if(!owner)return;let active=true;const load=()=>void market<MerchantOrder[]>("my-orders").then(rows=>{if(active)setOrders(rows.filter(o=>OPEN.includes(o.status)))}).catch(()=>{});load();const timer=setInterval(()=>{if(document.visibilityState==='visible')load()},10000);return()=>{active=false;clearInterval(timer)}},[revision,owner]);
 const ownOrders=orders.filter(o=>o.user_id===owner);
 return ownOrders.length?<section className="px-section"><h2>Earlier open orders</h2>{ownOrders.map(o=>o.kind==='cashout'?<CashoutOrderCard key={o.id} order={o} onChanged={refresh}/>:<FundRow key={o.id} order={o}/>)}</section>:null;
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
  const {publicKey,signTransaction,sendTransaction}=useWallet();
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
    try { await depositToTreasury({ kind: "cashout", orderId: o.id }, { publicKey, signTransaction, sendTransaction }, setStage); onChanged(); }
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

