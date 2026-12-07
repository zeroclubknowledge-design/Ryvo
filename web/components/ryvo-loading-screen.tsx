/* eslint-disable @next/next/no-html-link-for-pages -- Recovery links must bypass a stalled client router with a full page request. */
"use client";
import { useEffect, useId, useState } from "react";

/** Pure CSS feedback: Suspense can replace it immediately, at any point in the cycle. */
export function RyvoLoadingScreen({label="Loading your next move",onReady}:{label?:string;onReady?:()=>void}) {
 const [loaded,setLoaded]=useState(false);
 const id=useId().replaceAll(":","");
 const logoSrc="/ryvo-logo-mark.png";
 useEffect(()=>{
  let active=true;
  const image=new window.Image();
  let settled=false;
  const ready=()=>{if(active&&!settled){settled=true;setLoaded(true);onReady?.()}};
  const timeout=window.setTimeout(ready,1200);
  image.onload=ready;image.onerror=ready;image.src=logoSrc;
  if(image.complete)ready();
  return()=>{active=false;window.clearTimeout(timeout);image.onload=null;image.onerror=null};
 },[logoSrc,onReady]);
 // The three clips follow the exposed edges of the original, overlapping logo shapes.
 const top="M0 0H1600V510H1120L1080 520L800 640L775 590L730 568L0 710Z";
 const green="M0 1220L385 1110L495 825L550 805L1075 1005L1100 1050L1070 1095L1600 1310V1600H0Z";
 const middle="M0 710L730 568L775 590L800 640L1080 520L1120 510H1600V1310L1070 1095L1100 1050L1075 1005L550 805L495 825L385 1110L0 1220Z";
 return <div className={`ryvo-loader ${loaded?"is-ready":""}`} role="status" aria-live="polite" aria-label={label}>
  <span className="ryvo-loader-label">{label}</span>
  <div className="ryvo-loader-center" aria-hidden="true">
   <svg className="ryvo-loader-logo" viewBox="160 170 1240 1340" focusable="false">
    <defs><clipPath id={`${id}-top`}><path d={top}/></clipPath><clipPath id={`${id}-middle`}><path d={middle}/></clipPath><clipPath id={`${id}-green`}><path d={green}/></clipPath></defs>
    <image className="ryvo-loader-outline" href={logoSrc} x="210" y="240" width="1136" height="1230"/>
    <g clipPath={`url(#${id}-top)`}><image className="ryvo-loader-ink ryvo-loader-top" href={logoSrc} x="210" y="240" width="1136" height="1230"/></g>
    <g clipPath={`url(#${id}-middle)`}><image className="ryvo-loader-ink ryvo-loader-middle" href={logoSrc} x="210" y="240" width="1136" height="1230"/></g>
    <g clipPath={`url(#${id}-green)`}><image className="ryvo-loader-ink ryvo-loader-green" href={logoSrc} x="210" y="240" width="1136" height="1230"/></g>
   </svg>
   <span className="ryvo-loader-wordmark">Ryvo</span>
  </div>
  <details className="ryvo-loader-help"><summary>Taking longer?</summary><p>Check your connection, then try opening the page again.</p><a href="">Reload this page</a><a href="/explore">Open Explore</a></details>
 </div>;
}
