"use client";

import { useSignedInHint } from "@/lib/session-hint";

import { supabase } from "@/lib/supabase";

import { RyvoSelect } from "@/components/ryvo-select";

import Image from "next/image";

import Link from "next/link";

import { BackButton, BackLink } from "@/components/back-button";

import { useEffect, useState, type ReactNode } from "react";

import { useRouter } from "next/navigation";

import { Artwork, Icon } from "@/components/collection-art";

import { StageFooter } from "@/components/landing/close";
import { StageHeader } from "@/components/landing/header";
import { useSmoothScroll } from "@/components/motion/landing-motion";

/** Header and footer for the public pages around the landing page. */
export function LandingFrame({children,active}:{children:ReactNode;active?:string}){
 useSmoothScroll();
 return <div className="rs landing"><StageHeader active={active}/><div className="landing-body">{children}</div><StageFooter/></div>
}

export function OnboardingPage(){

 // Onboarding is for new players only: anyone already signed in goes straight to the game.
 const signedIn=useSignedInHint();const leave=useRouter();
 useEffect(()=>{if(signedIn){leave.replace("/explore");return}let active=true;supabase().auth.getSession().then(({data})=>{if(active&&data.session)leave.replace("/explore")}).catch(()=>{});return()=>{active=false}},[signedIn,leave]);

 const [step,setStep]=useState(0),[name,setName]=useState(""),[username,setUsername]=useState(""),[interest,setInterest]=useState("3D Art"),[error,setError]=useState("");const router=useRouter();

 const next=()=>{setError("");if(step===1){if(name.trim().length<2||name.trim().length>50||!/^[a-z0-9_.]{3,24}$/.test(username)){setError("Enter a name and a username with 3–24 lowercase letters, numbers, dots or underscores.");return}}if(step<2){setStep(step+1);return}try{sessionStorage.setItem("ryvo-onboarding-draft",JSON.stringify({name:name.trim(),username,interest}));router.push("/signup")}catch{setError("Please allow browser storage to continue.")}};

 return <div className="onboarding"><section className="onboarding-art"><Artwork theme={step===2?"bloom":"explorer"}/><Link href="/" className="wordmark"><Image src="/ryvo-logo.png" alt="" width={48} height={48}/><span>Ryvo</span></Link><div><p className="eyebrow">PLAYER SETUP</p><h2>{step===0?<>Every game<br/>starts with a player.</>:step===1?<>Pick your name.<br/>Make your mark.</>:<>Your first round<br/>is waiting.</>}</h2><span><Icon name="spark" size={40}/></span></div></section><section className="onboarding-form"><div className="onboarding-progress" aria-label={`Step ${step+1} of 3`}>{[0,1,2].map(i=><span className={i<=step?"active":""} key={i}/>)}</div><form onSubmit={e=>{e.preventDefault();next()}}><p className="eyebrow">0{step+1} / 03 · {step===0?"WELCOME":step===1?"MAKE IT PERSONAL":"YOUR FIRST MOVE"}</p><h1>{step===0?"Your next challenge awaits.":step===1?"Create your player profile.":"You’re ready to play."}</h1><p className="onboarding-intro">{step===0?"Choose a competition, collect its pieces and race to complete your board.":step===1?"Choose the player name that appears on your profile and the leaderboard.":"Next, create your player account or sign in. Then pick a competition and make your first move."}</p>{step===0?<div className="onboarding-benefits">{[["explore","Choose your first challenge"],["boards","Complete your board, piece by piece"],["wallet","Fuel your game with RYVO"]].map(([i,t])=><div key={i}><span><Icon name={i}/></span><b>{t}</b><Icon name="check" size={17}/></div>)}</div>:step===1?<div className="onboarding-fields"><label>Your name<input autoComplete="name" placeholder="What should we call you?" maxLength={50} required value={name} onChange={e=>setName(e.target.value)}/></label><label>Username<input autoComplete="username" placeholder="your.collector.name" pattern="[a-z0-9_.]{3,24}" required value={username} onChange={e=>setUsername(e.target.value.toLowerCase())}/><small>3–24 letters, numbers, dots or underscores.</small></label><label>What catches your eye?<RyvoSelect label="What catches your eye?" value={interest} onValueChange={setInterest} options={["3D Art","Abstract","Digital Art"].map(value=>({value,label:value==="Abstract"?"Abstract Art":value}))}/></label></div>:<div className="onboarding-ready"><span className="currency-symbol"><span className="credit-symbol-ink">r/</span></span><h3>Your next challenge is waiting.</h3><p>Create your player account, discover new artwork and find a competition to make your first move.</p><div><b>Fund → Collect → Complete</b><span>Your account. Your boards. Your game.</span></div></div>}{error&&<p className="error" role="alert">{error}</p>}<button className="primary" type="submit">{step===0?"Let’s get started":step===1?"Continue":"Create my account"}<Icon name="arrow"/></button>{step>0?<BackButton className="onboarding-step-back" ariaLabel="Back to previous step" onClick={()=>setStep(step-1)}/>:<BackLink href="/" className="onboarding-step-back" ariaLabel="Back to Ryvo"/>}</form><Link href="/explore" className="onboarding-skip">Already exploring? Explore challenges</Link></section></div>

}
