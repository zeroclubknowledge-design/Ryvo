"use client";

import { useStartHref } from "@/lib/session-hint";
import Link from "next/link";

import { useEffect, useState } from "react";

import { LandingFrame } from "@/components/welcome-pages";

import { Artwork, Icon } from "@/components/collection-art";

import { money, type Competition } from "@/lib/demo";

import { supabase } from "@/lib/supabase";
import { HowRyvoWorks } from "@/components/how-ryvo-works";

type InfoPage="discover"|"how-it-works"|"ryvo-credit";

export function LandingInfoPage({page}:{page:InfoPage}){const start=useStartHref();

 const [category,setCategory]=useState("All games"),[competitions,setCompetitions]=useState<Competition[]>([]);

 useEffect(()=>{let active=true;try{void supabase().from("competitions").select("definition").eq("published",true).then(({data})=>{if(active)setCompetitions((data??[]).map(row=>row.definition as Competition))})}catch{}return()=>{active=false}},[]);

 return <LandingFrame active={`/${page}`}><main className={`game-guide guide-${page}`}>

 {page==="discover"?<><section className="guide-heading"><div><p className="eyebrow">CHOOSE YOUR CHALLENGE</p><h1>New <span className="section-keyword-pink">board.</span><br/>New game.<br/><em className="section-keyword-green">Your move.</em></h1><p>Every collection is a competition. Check the rules, find the missing pieces and play for a complete board.</p><Link className="primary" href={start}>Create your player profile <Icon name="arrow"/></Link></div><div className="guide-spotlight"><Artwork theme="explorer"/><span>FEATURED CHALLENGE</span><h2>The Other Side</h2><p>12 pieces · 20 winner slots · $10 entry</p></div></section><section className="guide-game-section"><div className="guide-section-title"><p className="eyebrow">FIND YOUR NEXT ROUND</p><h2>Pick a <span className="section-keyword-pink">board</span> to <span className="section-keyword-green">beat.</span></h2></div><div className="guide-filters" aria-label="Filter games">{["All games","Open to join","In progress"].map(t=><button key={t} aria-pressed={category===t} className={category===t?"active":""} onClick={()=>setCategory(t)}>{t}</button>)}</div><div className="guide-game-grid">{competitions.filter(c=>category==="All games"||category==="Open to join"&&c.status==="open"||category==="Coming next"&&c.status==="upcoming"||category==="In progress"&&["active","grace"].includes(c.status)).map(c=><Link className="guide-game-card" key={c.id} href={`/collection/${c.id}`}><div><Artwork theme={c.theme}/><span>{c.status==="open"?"JOIN THE ROUND":c.status==="upcoming"?"COMING NEXT":"ROUND IN PROGRESS"}</span></div><section><span>{c.total} PIECES · {c.category.toUpperCase()}</span><h3>{c.title}<Icon name="arrow" size={19}/></h3><p>by {c.artist}</p><div><b>{money(c.fee)}</b><span>{c.remaining} winner slots left</span></div></section></Link>)}</div><p className="guide-footnote">Review each competition’s rules before joining. New challenges appear when creators launch them.</p></section><GuideCTA title="Found your next challenge?" text="Set up your player profile and make your first move."/></>:

 page==="how-it-works"?<><HowRyvoWorks/><GuideCTA creator title="Made something worth playing?" text="Create your account and turn your artwork into your community’s next challenge."/></>:


 <><section className="guide-heading"><div><p className="eyebrow">YOUR GAME CREDIT, EXPLAINED</p><h1><span className="section-keyword-pink">Load up.</span><br/>Make a move.<br/><em className="section-keyword-green">Keep playing.</em></h1><p>RYVO is the credit you use for piece draws and player listings. Your wallet keeps your r/ balance, your connected Solana wallet and your dollar earnings easy to track.</p><Link className="primary" href="/wallet">Open your wallet <Icon name="arrow"/></Link></div><div className="guide-credit-card"><span className="currency-symbol"><span className="credit-symbol-ink">r/</span></span><p>YOUR RYVO WALLET</p><b>r/</b><span>YOUR PIECE PURCHASE CREDIT</span><div><span>Fund</span><span>Collect</span><span>Trade</span></div></div></section><section className="guide-credit-actions">{[["01","Fund through P2P","Choose a merchant and review their rate. Receive RYVO Credit after your merchant payment is verified."],["02","Enter a competition","Pay the registration fee in dollars. A $10 registration issues 10,000 r/ for piece purchases, at 1,000 r/ = $1."],["03","Trade with merchants","Choose Buy or Sell on P2P. Merchants publish their own RYVO Credit prices and limits; bank transfers are verified manually."]].map(([n,t,d])=><article key={n}><span>{n}</span><h2><span className={n==="02"?"section-keyword-green":"section-keyword-pink"}>{t}</span></h2><p>{d}</p></article>)}</section><section className="guide-swap-example"><div><h2>Three <span className="section-keyword-pink">balances.</span><br/>Three different <span className="section-keyword-green">jobs.</span></h2><p>Check the asset, price and destination before every trade.</p></div><div>{[["RYVO Credit","Spend on pieces inside RYVO"],["USDC earnings","Referral, creator and eligible sale earnings"],["RYVO Token","Pre-launch rewards, separate from credit"]].map(([k,v])=><p key={k}><span>{k}</span><b>{v}</b></p>)}</div></section><section className="guide-rule-grid"><article><h3>RYVO <span className="section-keyword-pink">balance</span></h3><p>Your piece purchase credit. Receive it after registration, or buy and sell it with participating P2P merchants.</p></article><article><h3>Withdrawable <span className="section-keyword-green">dollars</span></h3><p>Eligible USDC earnings are separate from RYVO Credit. Sell earnings on P2P to receive a bank payment, or buy USDC/SOL into your wallet through merchant offers.</p></article></section><p className="guide-footnote">P2P offers depend on approved merchant stock and availability. Bank transfers are verified manually; USDC/SOL wallet deliveries use the treasury payout queue. Instant Swap is not available.</p><GuideCTA title="Your next round starts in your wallet." text="Load up on credits, pick a board and get in the game."/></>}

 </main></LandingFrame>

}

function GuideCTA({title,text,creator=false}:{title:string;text:string;creator?:boolean}){const start=useStartHref();return <section className="guide-cta"><div><p className="eyebrow">READY. SET. RYVO.</p><h2>{title}</h2><p>{text}</p></div><Link className="primary" href={creator&&start==="/explore"?"/create":start}>{creator?"Start creating":"Let’s play"} <Icon name="arrow"/></Link></section>}
