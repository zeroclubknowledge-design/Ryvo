"use client";

import Image from "next/image";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";

import { isAppPath, resumeDestination, type LastVisit } from "@/lib/app-entry";
import { rememberReferral } from "@/lib/referral";

/** Chrome's install event; not yet in the DOM typings. */
type InstallPromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };

const DISMISS_KEY = "ryvo-install-dismissed-at";
const DISMISS_FOR = 14 * 24 * 60 * 60 * 1000;

function recentlyDismissed() {
  try {
    const at = Number(localStorage.getItem(DISMISS_KEY));
    return Number.isFinite(at) && Date.now() - at < DISMISS_FOR;
  } catch {
    return false;
  }
}

function isStandalone() {
  return window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

function isIosSafari() {
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  return ios && /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS/.test(ua);
}

// Short wallet handoffs resume where they left off. A long absence starts at Explore.
const RESUME_KEY = "ryvo-resume";
function ResumeLastPage() {
 const pathname=usePathname(),search=useSearchParams(),router=useRouter();
 const started=useRef(false);
 useEffect(()=>{
  const read=():LastVisit|null=>{try{return JSON.parse(localStorage.getItem(RESUME_KEY)||"null")}catch{return null}};
  const touch=()=>{if(isAppPath(location.pathname))try{localStorage.setItem(RESUME_KEY,JSON.stringify({path:location.pathname,at:Date.now()}))}catch{}};
  const resume=(launch=false)=>{const target=resumeDestination(location.pathname,read(),Date.now(),launch);touch();if(target)router.replace(target)};
  if(!started.current){started.current=true;resume(search.get("source")==="pwa")}else touch();
  const visibility=()=>{if(document.visibilityState==='hidden')touch();else resume()};
  const pageshow=()=>resume();
  const timer=setInterval(()=>{if(document.visibilityState==='visible')touch()},60000);
  document.addEventListener('visibilitychange',visibility);window.addEventListener('pagehide',touch);window.addEventListener('pageshow',pageshow);
  return()=>{clearInterval(timer);document.removeEventListener('visibilitychange',visibility);window.removeEventListener('pagehide',touch);window.removeEventListener('pageshow',pageshow)};
 },[pathname,search,router]);
 return null;
}

export function PwaSetup() {
  // Invite links can land on any page; remember the inviter for sign-up.
  useEffect(() => { rememberReferral(location.search); }, []);
  return (
    <>
      <Suspense fallback={null}><ResumeLastPage /></Suspense>
      <InstallCard />
    </>
  );
}

/**
 * Registers the service worker and offers installation: Chrome/Edge/Samsung
 * get the native install prompt (which installs Ryvo as an Android app),
 * iPhone Safari gets Add to Home Screen instructions.
 */
function InstallCard() {
  const [prompt, setPrompt] = useState<InstallPromptEvent | null>(null);
  const [mode, setMode] = useState<"hidden" | "install" | "ios">("hidden");

  useEffect(() => {
    if ("serviceWorker" in navigator && process.env.NODE_ENV === "production") {
      const alreadyControlled=!!navigator.serviceWorker.controller;
      let refreshed=false;
      const updated=()=>{if(alreadyControlled&&!refreshed){refreshed=true;window.location.reload()}};
      navigator.serviceWorker.addEventListener("controllerchange",updated);
      navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" }).then(r=>r.update()).catch(() => {});
    }
    if (isStandalone()) return;

    let timer = 0;
    const onPrompt = (event: Event) => {
      event.preventDefault();
      setPrompt(event as InstallPromptEvent);
      if (!recentlyDismissed()) timer = window.setTimeout(() => setMode("install"), 2500);
    };
    const onInstalled = () => { setMode("hidden"); setPrompt(null); };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    if (isIosSafari() && !recentlyDismissed()) timer = window.setTimeout(() => setMode("ios"), 2500);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  const dismiss = () => {
    setMode("hidden");
    try { localStorage.setItem(DISMISS_KEY, String(Date.now())); } catch { /* storage blocked */ }
  };

  const install = async () => {
    if (!prompt) return;
    await prompt.prompt();
    const { outcome } = await prompt.userChoice;
    setPrompt(null);
    if (outcome === "accepted") setMode("hidden");
    else dismiss();
  };

  if (mode === "hidden") return null;

  return (
    <aside className="pwa-install" role="dialog" aria-labelledby="pwa-install-title" aria-describedby="pwa-install-copy">
      <Image src="/icon-192.png" alt="" width={48} height={48} />
      <div>
        <b id="pwa-install-title">Get the Ryvo app</b>
        <p id="pwa-install-copy">
          {mode === "ios" ? (
            <>Tap <ShareGlyph /> Share, then <strong>Add to Home Screen</strong>.</>
          ) : (
            "Install Ryvo on your phone for full-screen play."
          )}
        </p>
      </div>
      {mode === "install" && <button className="pwa-install-action" onClick={() => void install()}>Install</button>}
      <button className="pwa-install-close" aria-label="Not now" onClick={dismiss}>×</button>
    </aside>
  );
}

function ShareGlyph() {
  return (
    <svg className="pwa-share-glyph" viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
      <path d="M12 3v12M7.5 7.5 12 3l4.5 4.5M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
