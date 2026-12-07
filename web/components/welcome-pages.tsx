"use client";

import { useSignedInHint, useStartHref } from "@/lib/session-hint";

import { supabase } from "@/lib/supabase";

import { RyvoSelect } from "@/components/ryvo-select";

import Image from "next/image";

import Link from "next/link";

import { BackButton, BackLink } from "@/components/back-button";

import { useEffect, useRef, useState, type ReactNode } from "react";

import { useRouter } from "next/navigation";

import { Artwork, Icon } from "@/components/collection-art";

import { ClosingStage } from "@/components/premium/closing-stage";

import { LandingEconomics } from "@/components/economic-phases";
import { AtAGlance, LandingFaq, SolanaSection, StartSteps, TrustRow } from "@/components/landing-sections";

import { LiquidGlass } from "@/components/premium/liquid-glass";
import { LandingUniversal } from "@/components/universal-piece-3d";
import { CreatorHeroTitle } from "@/components/creator-hero-title";
import { FeatureDeck } from "@/components/feature-deck";



export function LandingFrame({children,active}:{children:ReactNode;active?:string}){

 const start=useStartHref();
 const creatorStart=start==="/explore"?"/create":start;

 const [menu,setMenu]=useState(false);

 const menuButton=useRef<HTMLButtonElement>(null);

 useEffect(()=>{

  const mobile=window.matchMedia("(max-width:700px)");

  if(!menu||!mobile.matches)return;

  const body=document.body,scrollY=window.scrollY,trigger=menuButton.current;

  const previous={position:body.style.position,top:body.style.top,width:body.style.width,overflow:body.style.overflow};

  Object.assign(body.style,{position:"fixed",top:`-${scrollY}px`,width:"100%",overflow:"hidden"});

  const links=Array.from(document.querySelectorAll<HTMLAnchorElement>("#landing-navigation a"));

  links[0]?.focus({preventScroll:true});

  const onKey=(e:KeyboardEvent)=>{

   if(e.key==="Escape"){e.preventDefault();setMenu(false)}

   if(e.key==="Tab"&&links.length){const first=links[0],last=links[links.length-1];if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus()}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus()}}

  };

  document.addEventListener("keydown",onKey);

  const onResize=()=>setMenu(false);

  mobile.addEventListener("change",onResize);

  return()=>{document.removeEventListener("keydown",onKey);mobile.removeEventListener("change",onResize);Object.assign(body.style,previous);window.scrollTo({top:scrollY,behavior:"instant"});trigger?.focus({preventScroll:true})};

 },[menu]);

 return <div className={`landing ${menu?"menu-open":""}`}><aside aria-label="Landing navigation" aria-hidden={!menu} inert={!menu} id="landing-navigation" className={`landing-sidebar ${menu?"open":""}`}><Link href="/" className="wordmark"><Image src="/ryvo-logo.png" alt="" width={52} height={52}/><span>Ryvo</span></Link><p className="eyebrow">YOUR NEXT ROUND STARTS HERE</p><nav>{[["/discover","Discover","01"],["/how-it-works","How it works","02"],["/ryvo-credit","RYVO Credit","03"],["/ryvo-token","RYVO Token","04"]].map(([href,label,n])=><Link href={href} key={href} prefetch aria-current={active===href?"page":undefined} onClick={()=>setMenu(false)}>{label}<span>{n}</span></Link>)}<Link className="pill-link" href="/explore">Explore challenges</Link></nav><div className="landing-sidebar-bottom"><span>✳</span><p>Your art.<br/>Their next challenge.</p><Link href={creatorStart} className="primary">Start creating <Icon name="arrow"/></Link><small>Collect. Connect. Complete.</small></div></aside><button type="button" className="landing-scrim" tabIndex={-1} aria-hidden="true" onClick={()=>setMenu(false)}/><div className="landing-body"><header className="landing-header"><button ref={menuButton} aria-label="Open landing navigation" aria-expanded={menu} aria-controls="landing-navigation" onClick={()=>setMenu(true)}><Icon name="menu"/></button><Link href="/" className="wordmark landing-top-brand"><Image src="/ryvo-logo.png" alt="" width={36} height={36}/><span>Ryvo</span></Link><nav className="landing-top-links" aria-label="Explore Ryvo"><Link href="/discover">Discover</Link><Link href="/how-it-works">How it works</Link><Link href="/ryvo-credit">RYVO Credit</Link><Link href="/ryvo-token">RYVO Token</Link></nav><Link className="pill-link" href={creatorStart}>Start creating <Icon name="arrow" size={17}/></Link></header>{children}<footer className="landing-footer"><span>© 2026 Ryvo</span><span>Create art. Bring players. Earn.</span><Link className="pill-link" href={creatorStart}>Start creating</Link></footer></div></div>

}

export function LandingPage(){const start=useStartHref();const creatorStart=start==="/explore"?"/create":start;return <LandingFrame>

 <section className="ryvo-hero"><span className="ryvo-hero-watermark" aria-hidden>RYVO</span><div className="ryvo-hero-copy"><p className="ryvo-hero-eyebrow"><i aria-hidden/>For the art you make</p><CreatorHeroTitle/><p>Your next earning opportunity starts with your art. Launch a competition, bring your community and earn a 10% creator share on confirmed paid entries.</p><div className="ryvo-hero-actions"><Link className="primary" href={creatorStart}>Start creating <Icon name="arrow" size={18}/></Link><Link className="secondary" href="/explore">Explore challenges</Link></div><TrustRow/><p className="creator-hero-note">Earn in USDC. Explore SOL through P2P. $RYVO is a separate pre-launch reward for eligible completed boards.</p></div><div className="ryvo-hero-art"><Artwork theme="explorer" scene/><LiquidGlass className="hero-art-caption" bezel={22} refraction={44}><div className="hero-art-caption-text"><span>THE OTHER SIDE</span><b>12 pieces · one complete picture</b></div><Link href="/collection/harbour-lights" className="pill-link">Explore</Link></LiquidGlass></div></section>

 <AtAGlance/>

 <SolanaSection/>

 <section className="ryvo-play-section"><FeatureDeck/><div className="ryvo-section-title"><h2>YOUR <span className="section-keyword-pink">ART.</span><br/>A NEW WAY TO <span className="section-keyword-green">EARN.</span></h2><p>Give your community something to play for. Turn one artwork into a challenge they can collect, trade and complete.</p></div><div className="ryvo-feature-grid"><Link className="ryvo-feature-tile tile-board" href="/how-it-works"><h3>MAKE ART<br/>THEY CAN PLAY.</h3><div className="landing-live-board"><Artwork theme="bloom"/><div>{Array.from({length:12},(_,i)=><i key={i} className={[2,6,9].includes(i)?"missing":""}/>)}</div></div><p>Players draw pieces and build your artwork together, one personal board at a time.</p><Icon name="arrow"/></Link><Link className="ryvo-feature-tile tile-trade" href="/discover"><h3>YOUR ART.<br/>A PLAYER MARKET.</h3><div className="landing-trade-preview"><div><Artwork theme="explorer"/><b>Piece #04<small>Available to trade</small></b><Icon name="arrow" size={19}/></div><div><Artwork theme="bloom"/><b>Piece #09<small>Find your missing piece</small></b><Icon name="arrow" size={19}/></div></div><p>Your competition gets its own marketplace, where players list duplicates and find their missing pieces.</p><Icon name="arrow"/></Link><Link className="ryvo-feature-tile tile-create" href="/create"><Image src="/ryvo-logo.png" alt="" width={48} height={48}/><h3>YOUR ART.<br/>EVERYONE’S NEXT GAME.</h3><p>Upload your art, choose 10–50 pieces and set your player count. Registration opens when your launch payment is confirmed.</p><span className="pill-link">Create a challenge <Icon name="arrow" size={19}/></span></Link><Link className="ryvo-feature-tile tile-invite" href="/referrals"><h3>BRING YOUR SQUAD.<br/>SHARE THE REWARDS.</h3><p>Earn 50% of eligible referred entry payments while Ryvo has up to 1,000 players. The rate steps down through five growth phases.</p><span className="pill-link">See referral rewards <Icon name="arrow" size={19}/></span></Link></div></section>

 <StartSteps/>

 <LandingUniversal/><LandingEconomics/>

 <LandingFaq/>

 <ClosingStage/>

 </LandingFrame>}

export function OnboardingPage(){

 // Onboarding is for new players only: anyone already signed in goes straight to the game.
 const signedIn=useSignedInHint();const leave=useRouter();
 useEffect(()=>{if(signedIn){leave.replace("/explore");return}let active=true;supabase().auth.getSession().then(({data})=>{if(active&&data.session)leave.replace("/explore")}).catch(()=>{});return()=>{active=false}},[signedIn,leave]);

 const [step,setStep]=useState(0),[name,setName]=useState(""),[username,setUsername]=useState(""),[interest,setInterest]=useState("3D Art"),[error,setError]=useState("");const router=useRouter();

 const next=()=>{setError("");if(step===1){if(name.trim().length<2||name.trim().length>50||!/^[a-z0-9_.]{3,24}$/.test(username)){setError("Enter a name and a username with 3–24 lowercase letters, numbers, dots or underscores.");return}}if(step<2){setStep(step+1);return}try{sessionStorage.setItem("ryvo-onboarding-draft",JSON.stringify({name:name.trim(),username,interest}));router.push("/signup")}catch{setError("Please allow browser storage to continue.")}};

 return <div className="onboarding"><section className="onboarding-art"><Artwork theme={step===2?"bloom":"explorer"}/><Link href="/" className="wordmark"><Image src="/ryvo-logo.png" alt="" width={48} height={48}/><span>Ryvo</span></Link><div><p className="eyebrow">PLAYER SETUP</p><h2>{step===0?<>Every game<br/>starts with a player.</>:step===1?<>Pick your name.<br/>Make your mark.</>:<>Your first round<br/>is waiting.</>}</h2><span>✳</span></div></section><section className="onboarding-form"><div className="onboarding-progress" aria-label={`Step ${step+1} of 3`}>{[0,1,2].map(i=><span className={i<=step?"active":""} key={i}/>)}</div><form onSubmit={e=>{e.preventDefault();next()}}><p className="eyebrow">0{step+1} / 03 · {step===0?"WELCOME":step===1?"MAKE IT PERSONAL":"YOUR FIRST MOVE"}</p><h1>{step===0?"Your next challenge awaits.":step===1?"Create your player profile.":"You’re ready to play."}</h1><p className="onboarding-intro">{step===0?"Choose a competition, collect its pieces and race to complete your board.":step===1?"Choose the player name that appears on your profile and the leaderboard.":"Next, create your player account or sign in. Then pick a competition and make your first move."}</p>{step===0?<div className="onboarding-benefits">{[["explore","Choose your first challenge"],["boards","Complete your board, piece by piece"],["wallet","Fuel your game with RYVO"]].map(([i,t])=><div key={i}><span><Icon name={i}/></span><b>{t}</b><Icon name="check" size={17}/></div>)}</div>:step===1?<div className="onboarding-fields"><label>Your name<input autoComplete="name" placeholder="What should we call you?" maxLength={50} required value={name} onChange={e=>setName(e.target.value)}/></label><label>Username<input autoComplete="username" placeholder="your.collector.name" pattern="[a-z0-9_.]{3,24}" required value={username} onChange={e=>setUsername(e.target.value.toLowerCase())}/><small>3–24 letters, numbers, dots or underscores.</small></label><label>What catches your eye?<RyvoSelect label="What catches your eye?" value={interest} onValueChange={setInterest} options={["3D Art","Abstract","Digital Art"].map(value=>({value,label:value==="Abstract"?"Abstract Art":value}))}/></label></div>:<div className="onboarding-ready"><span className="currency-symbol"><span className="credit-symbol-ink">r/</span></span><h3>Your next challenge is waiting.</h3><p>Create your player account, discover new artwork and find a competition to make your first move.</p><div><b>Fund → Collect → Complete</b><span>Your account. Your boards. Your game.</span></div></div>}{error&&<p className="error" role="alert">{error}</p>}<button className="primary" type="submit">{step===0?"Let’s get started":step===1?"Continue":"Create my account"}<Icon name="arrow"/></button>{step>0?<BackButton className="onboarding-step-back" ariaLabel="Back to previous step" onClick={()=>setStep(step-1)}/>:<BackLink href="/" className="onboarding-step-back" ariaLabel="Back to Ryvo"/>}</form><Link href="/explore" className="onboarding-skip">Already exploring? Explore challenges</Link></section></div>

}
