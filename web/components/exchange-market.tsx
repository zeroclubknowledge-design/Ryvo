"use client";
import {useWallet} from '@solana/wallet-adapter-react';
import {useCallback,useEffect,useRef,useState} from 'react';
import Link from 'next/link';
import {Icon} from '@/components/collection-art';
import {RyvoSelect} from '@/components/ryvo-select';
import {WalletConnectOptions} from '@/components/wallet-page';
import {supabase} from '@/lib/supabase';
import {countries,currencyDigits,localMoney,shortAddress} from '@/lib/solana-config';
import {assetAmount,assetLabel,assetScale,checkExchangeDeposit,depositExchange,exchange,exchangeStatus,EXCHANGE_OPEN,parseAssetAmount,type ExchangeAsset,type ExchangeOrder,type ExchangeQuote,type ExchangeSide} from '@/lib/exchange';
import {transferLabel,type TransferStage} from '@/lib/merchant-market';
import {ryvoWallet,type RyvoWalletState} from '@/lib/ryvo-wallet';

export function AssetMark({asset}:{asset:ExchangeAsset}){return <span className={`ex-asset-mark is-${asset.toLowerCase()}`} aria-hidden="true">{asset==='RYVO'?'r/':asset==='USDC'?<svg viewBox="0 0 24 24" fill="none"><path d="M8 4a9 9 0 0 0 0 16m8-16a9 9 0 0 1 0 16M15 8.5c-1-2-6-1.6-6 .8 0 3.2 6 1.4 6 4.6 0 2.5-5 2.8-6 .6M12 5.5v13" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"/></svg>:<svg viewBox="0 0 24 24" fill="currentColor"><path d="m5 5 15 0-3 3H2zm-3 6h15l3 3H5zm3 6h15l-3 3H2z"/></svg>}</span>}

export function ExchangeMarket(){
 const [userId,setUserId]=useState<string|null>(null),[authReady,setAuthReady]=useState(false),[side,setSide]=useState<ExchangeSide>('buy'),asset:ExchangeAsset='USDC',[currency,setCurrency]=useState('NGN');
 const [amount,setAmount]=useState(''),[search,setSearch]=useState(''),[offers,setOffers]=useState<ExchangeQuote[]|null>(null),[orders,setOrders]=useState<ExchangeOrder[]>([]),[selected,setSelected]=useState<ExchangeQuote|null>(null);
 const [balance,setBalance]=useState<{micro:number;credits:number}|null>(null);
 const [bank,setBank]=useState({bankName:'',accountName:'',accountNumber:''}),[error,setError]=useState(''),[busy,setBusy]=useState(false),[revision,setRevision]=useState(0);
 const panel=useRef<HTMLElement>(null),request=useRef<{key:string;id:string}|null>(null);
 const refresh=useCallback(()=>setRevision(v=>v+1),[]);
 useEffect(()=>{let active=true;void supabase().auth.getUser().then(({data})=>{if(active){setUserId(data.user?.id??null);setAuthReady(true)}});const {data}=supabase().auth.onAuthStateChange((_event,session)=>{setUserId(session?.user.id??null);setAuthReady(true)});return()=>{active=false;data.subscription.unsubscribe()}},[]);
 useEffect(()=>{let active=true;void exchange<ExchangeQuote[]>('market',{asset,side,currency}).then(rows=>{if(active){setOffers(rows);setError('')}}).catch(e=>{if(active)setError(e.message)});return()=>{active=false}},[asset,side,currency,userId,revision]);
 useEffect(()=>{if(!userId)return;let active=true;const load=()=>void exchange<ExchangeOrder[]>('orders').then(rows=>{if(active)setOrders(rows.filter(o=>o.user_id===userId))}).catch(e=>{if(active)setError(e.message)});load();const timer=setInterval(()=>{if(document.visibilityState==='visible')load()},10000);return()=>{active=false;clearInterval(timer)}},[userId,revision]);
 // RYVO Wallet balance (USDC) and RYVO Credit, so sellers know what they can sell.
 useEffect(()=>{if(!userId)return;let active=true;const load=()=>void ryvoWallet<RyvoWalletState>('state').then(w=>{if(active)setBalance({micro:Number(w.availableMicro??0),credits:Number(w.credits??0)})}).catch(()=>{});load();const timer=setInterval(()=>{if(document.visibilityState==='visible')load()},15000);return()=>{active=false;clearInterval(timer)}},[userId,revision]);
 useEffect(()=>{if(selected)panel.current?.focus()},[selected]);
 const units=parseAssetAmount(amount,asset),digits=currencyDigits(currency);
 const visibleOrders=orders.filter(o=>o.user_id===userId);
 const open=visibleOrders.filter(o=>EXCHANGE_OPEN.includes(o.status));
 const filtered=(offers??[]).filter(q=>q.name.toLowerCase().includes(search.toLowerCase())&&(!units||(units>=Number(q.min_units)&&units<=Number(q.max_units)&&(side==='sell'||units<=Number(q.available_units)))));
 const change=(next:{side?:ExchangeSide;currency?:string})=>{setSelected(null);setOffers(null);setError('');if(next.side)setSide(next.side);if(next.currency)setCurrency(next.currency)};
 const availableUnits=!balance||side!=='sell'?null:balance.micro;
 const overBalance=availableUnits!==null&&!!units&&units>availableUnits;
 const bankReady=bank.bankName.trim().length>=2&&bank.accountName.trim().length>=2&&bank.accountNumber.trim().length>=3;
 const valid=!overBalance&&selected&&units&&units>=Number(selected.min_units)&&units<=Number(selected.max_units)&&(side==='sell'||units<=Number(selected.available_units));
 const fiat=selected&&units?(side==='buy'?Math.ceil:Math.floor)(units*Number(selected.price_minor)/assetScale(asset)):0;
 async function trade(){if(!selected||!valid||!userId)return;setBusy(true);setError('');try{
  const payload={quoteId:selected.id,expectedPrice:selected.price_minor,units,source:'earnings',...bank};
  const key=JSON.stringify({userId,...payload});if(request.current?.key!==key)request.current={key,id:crypto.randomUUID()};
  await exchange('open',{...payload,requestId:request.current.id});request.current=null;setSelected(null);setAmount('');refresh();
 }catch(e){setError(e instanceof Error?e.message:'Unable to open this trade.')}finally{setBusy(false)}}
 return <div className="ex-market">
  <section className={`p2p-hero is-${side}`} aria-label="Trade">
   <div className={`p2p-switch is-${side}`} role="group" aria-label="Trade direction">{(['buy','sell'] as const).map(v=><button key={v} aria-pressed={side===v} onClick={()=>change({side:v})}>{v==='buy'?'Buy':'Sell'}</button>)}</div>
   <label className="p2p-amount"><span>{side==='buy'?'I want to buy':'I want to sell'}</span><input inputMode="decimal" value={amount} placeholder="0.00" onChange={e=>setAmount(e.target.value.replace(/[^\d.]/g,''))}/><b>{assetLabel(asset)}</b></label>
   {side==='sell'&&userId&&<div className="p2p-balance" role="status">{availableUnits===null?<span>Checking your balance…</span>:<><span>Available <b>{assetAmount(availableUnits,asset)}</b> in your RYVO Wallet</span>{availableUnits>0&&<button type="button" className="p2p-max" onClick={()=>setAmount((availableUnits/1e6).toFixed(6).replace(/\.?0+$/,''))}>Max</button>}</>}</div>}
   {side==='buy'&&userId&&<p className="p2p-balance" role="status"><span>USDC lands in your RYVO Wallet. Swap it for RYVO Credit there any time.</span></p>}
   {overBalance&&<p className="lc-error p2p-over" role="alert">That’s more than you have. You can sell up to {assetAmount(availableUnits!,asset)}.</p>}
   <div className="p2p-hero-foot"><div className="p2p-currency"><span>{side==='buy'?'Pay with':'Receive in'}</span><RyvoSelect label="Local currency" value={currency} onValueChange={v=>change({currency:v})} options={Array.from(new Set(countries.map(c=>c.currency))).map(value=>({value,label:value}))}/></div><span className="p2p-trust"><Icon name="check" size={14}/>Approved merchants</span></div>
  </section>
  {amount&&!units&&<p className="lc-error" role="alert">Enter a valid USDC amount.</p>}
  <div className="ex-list-heading p2p-list-heading"><div><h2>{`${side==='buy'?'Buy':'Sell'} ${assetLabel(asset)}`}</h2><p>{side==='buy'?'Compare prices. Pay by bank transfer.':'Pick a merchant. Get paid in your currency.'}</p></div><button className="p2p-icon-button" onClick={refresh} aria-label="Refresh merchant offers"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/></svg></button></div>
  <label className="ops-search p2p-search"><Icon name="search" size={18}/><input value={search} onChange={e=>setSearch(e.target.value)} aria-label="Search merchants" placeholder="Search merchants"/></label>
  {error&&<p className="lc-error" role="alert">{error}</p>}
  {selected&&<section className="ex-trade-panel" ref={panel} tabIndex={-1} aria-label={`Review ${side} with ${selected.name}`}><div className="ex-list-heading"><h2>{side==='buy'?'Buy from':'Sell to'} {selected.name}</h2><button className="secondary" onClick={()=>setSelected(null)} disabled={busy}>Close</button></div><div className="ex-trade-summary"><div><span>{side==='buy'?'You receive':'You sell'}</span><strong>{units?assetAmount(units,asset):`Enter your ${assetLabel(asset)} amount above`}</strong></div><div><span>{side==='buy'?'You pay':'You receive'}</span><strong>{localMoney(fiat,currency)}</strong></div></div><p className="px-muted">Limits: {assetAmount(selected.min_units,asset)} – {assetAmount(selected.max_units,asset)}.</p>{selected.terms&&<p className="ex-terms">{selected.terms}</p>}
   {side==='sell'&&<><div className="ex-source"><p>USDC is held from your RYVO Wallet until you confirm the bank payment arrived.</p></div><div className="ex-bank-fields"><label className="px-field"><span>Bank</span><input maxLength={80} value={bank.bankName} onChange={e=>setBank({...bank,bankName:e.target.value})}/></label><label className="px-field"><span>Account holder</span><input maxLength={100} value={bank.accountName} onChange={e=>setBank({...bank,accountName:e.target.value})}/></label><label className="px-field"><span>Account number / IBAN</span><input maxLength={64} value={bank.accountNumber} onChange={e=>setBank({...bank,accountNumber:e.target.value})}/></label></div></>}
   <p className="ex-terms">{side==='buy'?'You have 15 minutes to pay. The merchant’s USDC is held for you, and it moves to your RYVO Wallet the moment they confirm your payment.':'The merchant has 15 minutes to accept. Confirm only when the money is in your bank; that moves the USDC to the merchant.'} Attach a screenshot of the transfer to the order if anything goes wrong.</p>
   {!userId&&authReady?<Link href="/signin?next=/wallet/p2p" className="primary">Sign in to trade<Icon name="arrow"/></Link>:<button className="primary" disabled={busy||!authReady||!valid||(side==='sell'&&!bankReady)} onClick={()=>void trade()}>{busy?'Opening order…':`Continue to ${side} ${assetLabel(asset)}`}<Icon name="arrow"/></button>}
  </section>}
  {!offers&&!error?<div className="ex-empty" role="status"><Icon name="marketplace" size={30}/><h3>Finding merchant offers…</h3></div>:offers&&filtered.length===0?<div className="ex-empty"><AssetMark asset={asset}/><h3>No matching offers right now.</h3><p>{offers.length?'Try another amount or merchant name.':`Merchants haven’t published ${side==='buy'?'sell':'buy'} offers for USDC in ${currency} yet.`}</p><button className="secondary" onClick={refresh}>Check again</button></div>:<div className="ex-offers">{filtered.map(q=><article className="ex-offer" key={q.id}><div className="ex-merchant"><span className="ex-merchant-avatar">{q.name.slice(0,2).toUpperCase()}</span><div><h3>{q.name}<span className="px-badge" title="Approved merchant"><Icon name="check" size={12}/></span></h3><span>{q.completed} trades{q.completion_rate!=null&&` · ${q.completion_rate}% completed`}{q.avg_minutes!=null&&` · ~${Math.max(1,q.avg_minutes)} min`}</span></div></div><div className="ex-price"><strong>{new Intl.NumberFormat('en',{style:'currency',currency:q.currency,currencyDisplay:'narrowSymbol',maximumFractionDigits:digits}).format(Number(q.price_minor)/10**digits)}</strong><span>per 1 USDC</span></div><div className="ex-offer-facts"><span>Limits <b>{assetAmount(q.min_units,asset)} – {assetAmount(q.max_units,asset)}</b></span>{side==='buy'&&<span>Available <b>{assetAmount(q.available_units,asset)}</b></span>}<span className="ex-payment"><Icon name="wallet" size={13}/>Bank transfer</span></div><button className={side==='buy'?'primary':'secondary ex-sell-action'} onClick={()=>{setError('');setSelected(q);if(!units)setAmount(String(Number(q.min_units)/assetScale(asset)))}}>{side==='buy'?'Buy':'Sell'} USDC<Icon name="arrow" size={17}/></button></article>)}</div>}
  {userId&&<section className="ex-orders"><h2>Your orders {open.length>0&&<span>{open.length} open</span>}</h2>{visibleOrders.length?visibleOrders.map(o=><ExchangeOrderCard key={o.id} order={o} onChanged={refresh}/>):<p className="px-muted">Your trades will appear here.</p>}</section>}
 </div>;
}


const RECEIPT_TYPES:Record<string,string>={'image/jpeg':'jpg','image/png':'png','image/webp':'webp'};
// Minutes and seconds left on an order step; ticks every second.
function useTimeLeft(until?:string|null){const [now,setNow]=useState(()=>Date.now());useEffect(()=>{if(!until)return;const t=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(t)},[until]);if(!until)return null;const ms=new Date(until).getTime()-now;return ms>0?ms:0}
const clock=(ms:number)=>`${Math.floor(ms/60000)}:${String(Math.floor(ms/1000)%60).padStart(2,'0')}`;
function OrderTimer({order:o,merchant}:{order:ExchangeOrder;merchant:boolean}){
 const left=useTimeLeft(['awaiting_payment','funded','paid','accepted','fiat_sent'].includes(o.status)?o.expires_at:null);if(left===null)return null;
 const who=o.status==='awaiting_payment'?(merchant?'Player pays within':'Pay within'):o.status==='funded'?(merchant?'Accept within':'Merchant accepts within'):o.status==='paid'?(merchant?'Check and release within':'Merchant confirms within'):o.status==='accepted'?(merchant?'Send the payment within':'Merchant pays within'):(merchant?'Player confirms within':'Confirm within');
 const late=left===0;const autoCancel=['awaiting_payment','funded'].includes(o.status);
 return <p className={`ex-timer${late?' is-late':''}`} role="timer"><Icon name="time" size={14}/>{late?(autoCancel?'Time is up. This order is being cancelled and held USDC returned.':'Time is up. If something is wrong, ask Ryvo to review.'):<>{who} <b>{clock(left)}</b></>}</p>;
}
function OrderReceipts({order:o,uploader,canUpload,onChanged}:{order:ExchangeOrder;uploader:string;canUpload:boolean;onChanged:()=>void}){
 const [urls,setUrls]=useState<Record<string,string>>({}),[busy,setBusy]=useState(false),[error,setError]=useState('');const paths=o.receipts??[];const key=paths.join('|');
 useEffect(()=>{if(!key)return;let active=true;void supabase().storage.from('p2p-receipts').createSignedUrls(key.split('|'),600).then(({data})=>{if(active&&data)setUrls(Object.fromEntries(data.filter(d=>d.signedUrl&&d.path).map(d=>[d.path as string,d.signedUrl as string])))});return()=>{active=false}},[key]);
 async function upload(file:File){const ext=RECEIPT_TYPES[file.type];if(!ext){setError('Use a JPG, PNG or WebP image.');return}if(file.size>5*1024*1024){setError('Images up to 5 MB.');return}
  setBusy(true);setError('');try{const path=`${o.id}/${uploader}-${crypto.randomUUID()}.${ext}`;const {error:e}=await supabase().storage.from('p2p-receipts').upload(path,file,{contentType:file.type});if(e)throw Error(e.message);await exchange('attach-receipt',{id:o.id,path});onChanged()}catch(e){setError(e instanceof Error?e.message:'Upload failed.')}finally{setBusy(false)}}
 if(!paths.length&&!canUpload)return null;
 return <div className="ex-receipts">{paths.length>0&&<div className="ex-receipt-list">{paths.map((p,i)=>urls[p]?<a key={p} className="ex-receipt" href={urls[p]} target="_blank" rel="noreferrer">{/* eslint-disable-next-line @next/next/no-img-element -- short-lived signed URL */}
<img src={urls[p]} alt={`Payment receipt ${i+1}`}/></a>:<span key={p} className="ex-receipt is-loading" aria-label="Loading receipt"/>)}</div>}
  {canUpload&&<label className={`ex-receipt-add${busy?' is-busy':''}`}><input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)void upload(f)}}/><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 16V4m0 0-5 5m5-5 5 5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/></svg>{busy?'Uploading…':paths.length?'Add another receipt':'Attach payment receipt'}</label>}
  {error&&<p className="lc-error" role="alert">{error}</p>}</div>;
}

export function ExchangeOrderCard({order:o,onChanged,merchant=false,admin=false}:{order:ExchangeOrder;onChanged:()=>void;merchant?:boolean;admin?:boolean}){
 const {publicKey,signTransaction,sendTransaction}=useWallet();const [busy,setBusy]=useState(false),[stage,setStage]=useState<TransferStage|null>(null),[error,setError]=useState('');
 async function act(action:string,payload:Record<string,unknown>={}){setBusy(true);setError('');try{await exchange(action,{id:o.id,...payload});onChanged()}catch(e){setError(e instanceof Error?e.message:'Unable to update order.')}finally{setBusy(false)}}
 async function send(){if(!publicKey||!signTransaction||o.asset==='RYVO')return;setBusy(true);setError('');try{await depositExchange({asset:o.asset,orderId:o.id},{ publicKey, signTransaction, sendTransaction },setStage);onChanged()}catch(e){setError(e instanceof Error?e.message:'Check your deposit again.')}finally{setBusy(false);setStage(null)}}
 async function check(){setBusy(true);setError('');try{const result=await checkExchangeDeposit(o.id);if(result.status!=='confirmed')setError('The deposit is not confirmed yet. Check again if funds left your wallet.');onChanged()}catch(e){setError(e instanceof Error?e.message:'Unable to check deposit.')}finally{setBusy(false)}}
 return <article className="ex-order"><div className="ex-order-heading"><div><b>{o.side==='buy'?'Buy':'Sell'} {assetAmount(o.units,o.asset)}</b><span>{o.merchant} · {localMoney(o.fiat_minor,o.currency)}</span></div><span className="px-status">{exchangeStatus(o.status)}</span></div>
  {o.side==='buy'&&['awaiting_payment','paid'].includes(o.status)&&<dl className="ex-order-bank"><div><dt>Bank</dt><dd>{o.bank_name}</dd></div><div><dt>Account holder</dt><dd>{o.account_name}</dd></div><div><dt>Account number</dt><dd>{o.account_number}</dd></div><div><dt>Transfer note</dt><dd>{o.id.slice(0,8).toUpperCase()}</dd></div></dl>}
  {o.side==='sell'&&merchant&&['funded','accepted','fiat_sent'].includes(o.status)&&<p className="ex-terms">Pay {localMoney(o.fiat_minor,o.currency)} to {o.bank_name} · {o.account_name} · {o.account_number}. Accept the order before sending money.</p>}
  {o.status==='releasing'&&<p className="ex-terms">Payment verified. Ryvo is arranging the {o.asset} transfer to {o.wallet&&shortAddress(o.wallet)}. This becomes completed after on-chain confirmation.</p>}
  {o.status==='refunded'&&o.source==='wallet'&&<p className="ex-terms">Your refund is queued for a treasury operator to send back to your original wallet.</p>}
  {o.status==='disputed'&&<p className="ex-terms">Ryvo will review this order. Held USDC stays locked until it is resolved.</p>}
  {o.status==='completed'&&o.asset==='USDC'&&<p className="ex-terms">{assetAmount(o.units,o.asset)} moved to {o.side==='buy'?(merchant?'the player’s':'your'):(merchant?'your':'the merchant’s')} RYVO Wallet.</p>}
  {o.note&&['cancelled','refunded'].includes(o.status)&&<p className="ex-terms">{o.note}</p>}
  {!admin&&<OrderTimer order={o} merchant={merchant}/>}
  <OrderReceipts order={o} uploader={merchant?o.merchant_id:o.user_id} canUpload={!admin&&EXCHANGE_OPEN.includes(o.status)&&o.status!=='releasing'} onChanged={onChanged}/>
  <div className="ex-order-actions">
   {!admin&&!merchant&&o.side==='buy'&&o.status==='awaiting_payment'&&<button className="primary" disabled={busy} onClick={()=>void act('mark-paid')}>I’ve paid</button>}
   {!admin&&merchant&&o.side==='buy'&&o.status==='paid'&&<button className="primary" disabled={busy} onClick={()=>void act('release')}>Payment received · send {assetAmount(o.units,o.asset)}</button>}
   {!admin&&merchant&&o.side==='sell'&&o.status==='funded'&&<button className="primary" disabled={busy} onClick={()=>void act('accept')}>Accept payout</button>}
   {!admin&&merchant&&o.status==='accepted'&&<button className="primary" disabled={busy} onClick={()=>void act('fiat-sent')}>I’ve sent the bank payment</button>}
   {!admin&&!merchant&&o.side==='sell'&&o.status==='awaiting_deposit'&&<>{publicKey?.toBase58()===o.wallet?<button className="primary" disabled={busy||!signTransaction} onClick={()=>void send()}>{busy&&stage?transferLabel(stage):`Deposit ${assetAmount(o.units,o.asset)}`}</button>:<WalletConnectOptions/>}<button className="secondary" disabled={busy} onClick={()=>void check()}>Check deposit</button></>}
   {!admin&&!merchant&&o.side==='sell'&&['accepted','fiat_sent'].includes(o.status)&&<button className="primary" disabled={busy} onClick={()=>void act('received')}>Money received · confirm</button>}
   {!admin&&['awaiting_payment','awaiting_deposit','funded'].includes(o.status)&&<button className="secondary" disabled={busy} onClick={()=>void act('cancel')}>Cancel order</button>}
   {!admin&&['paid','accepted','fiat_sent'].includes(o.status)&&<button className="secondary" disabled={busy} onClick={()=>void act('dispute',{reason:'Payment needs review'})}>Ask Ryvo to review</button>}
   {admin&&o.status==='disputed'&&<><button className="secondary" disabled={busy} onClick={()=>void act('resolve',{outcome:'refund'})}>Cancel / refund</button><button className="primary" disabled={busy} onClick={()=>void act('resolve',{outcome:'complete'})}>Complete after review</button></>}
  </div>{error&&<p className="lc-error" role="alert">{error}</p>}
 </article>;
}
