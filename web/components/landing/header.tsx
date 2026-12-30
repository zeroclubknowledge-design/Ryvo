"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState, type RefObject } from "react";
import { useCreatorHref, useSignedInHint } from "@/lib/session-hint";
import { Arrow, StageIcon } from "./parts";

const GROUPS = [
  { label: "Play", items: [
    ["Explore challenges", "Open rounds you can join now", "/explore"],
    ["Discover", "See the boards creators have launched", "/discover"],
    ["How it works", "From your artwork to a finished board", "/how-it-works"],
  ] },
  { label: "Earn", items: [
    ["RYVO Credit", "What you draw and trade pieces with", "/ryvo-credit"],
    ["RYVO Token", "A pre-launch reward for finished boards", "/ryvo-token"],
    ["Referral rewards", "Earn when friends you invite play", "/referrals"],
  ] },
] as const;

/** Zero Club's menu mark: a full line above a shorter one, both flush right. */
const MenuBars = () => <svg viewBox="0 0 24 24" width={24} height={24} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden="true"><path d="M21 8.5H3M21 15.5H10" /></svg>;

/** `logoSlot` is where the entrance's logo lands. Without it, the header simply shows the logo. */
export function StageHeader({ logoSlot, active }: { logoSlot?: RefObject<HTMLAnchorElement | null>; active?: string }) {
  const create = useCreatorHref(), signedIn = useSignedInHint();
  const [menu, setMenu] = useState(false), [group, setGroup] = useState<string | null>(null);
  const [bar, setBar] = useState(true), [covering, setCovering] = useState(!logoSlot);
  const sheet = useRef<HTMLDivElement>(null), toggle = useRef<HTMLButtonElement>(null);

  // The announcement belongs to the first screen; past the ring, the header hides what scrolls beneath it.
  useEffect(() => {
    const read = () => { setBar(window.scrollY < 40); setCovering(!logoSlot || window.scrollY > window.innerHeight * 0.45); };
    const first = requestAnimationFrame(read);
    window.addEventListener("scroll", read, { passive: true });
    return () => { cancelAnimationFrame(first); window.removeEventListener("scroll", read); };
  }, [logoSlot]);

  useEffect(() => {
    if (!menu && !group) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") { setGroup(null); setMenu(false); if (menu) toggle.current?.focus(); }
      if (event.key !== "Tab" || !menu) return;
      const stops = [...document.querySelectorAll<HTMLElement>(".rs-header .rs-toggle, .rs-sheet a")];
      const first = stops[0], last = stops.at(-1);
      if (event.shiftKey ? document.activeElement === first : document.activeElement === last) { event.preventDefault(); (event.shiftKey ? last : first)?.focus(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menu, group]);

  useEffect(() => {
    if (!menu) return;
    const root = document.documentElement, wide = window.matchMedia("(min-width: 1024px)");
    const close = () => setMenu(false);
    root.style.overflow = "hidden";
    sheet.current?.querySelector("a")?.focus({ preventScroll: true });
    wide.addEventListener("change", close);
    return () => { root.style.overflow = ""; wide.removeEventListener("change", close); };
  }, [menu]);

  return (
    <>
      <div aria-hidden="true" className="rs-haze" />
      <div aria-hidden="true" className={`rs-cover ${covering ? "is-on" : ""}`} />
      <header className="rs-header">
        {logoSlot && <div className={`rs-fold ${bar && !menu ? "is-open" : ""}`}><div>
          <Link href="/how-it-works" className="rs-bar" tabIndex={bar ? undefined : -1}><span>See how one artwork becomes a competition</span><Arrow /></Link>
        </div></div>}
        <div className="rs-header-row">
          <nav className="rs-nav" aria-label="Main" onMouseLeave={() => setGroup(null)}>
            {GROUPS.map(({ label, items }) => {
              const on = group === label;
              return (
                <div key={label} onMouseEnter={() => setGroup(label)}>
                  <button type="button" aria-expanded={on} onClick={() => setGroup(on ? null : label)}>
                    {label}<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 9 7 7 7-7" /></svg>
                  </button>
                  {on && <div className="rs-menu"><div>
                    {items.map(([name, detail, href]) => <Link key={href} href={href} aria-current={active === href ? "page" : undefined} onClick={() => setGroup(null)}><b>{name}</b><span>{detail}</span></Link>)}
                  </div></div>}
                </div>
              );
            })}
            <Link href="/players">Players</Link>
          </nav>
          <Link ref={logoSlot} href="/" aria-label="RYVO home" className={`rs-logo ${logoSlot ? "is-slot" : ""}`} onClick={() => { if (logoSlot) window.scrollTo({ top: 0, behavior: "smooth" }); }}>
            <Image src="/ryvo-logo-mark.png" alt="" width={26} height={28} /><span>RYVO</span>
          </Link>
          <div className="rs-header-end">
            <Link className="rs-signin" href={signedIn ? "/explore" : "/signin"}>{signedIn ? "Open RYVO" : "Sign in"}</Link>
            <Link className="rs-start" href={create}>Start creating</Link>
            <button ref={toggle} type="button" className="rs-toggle" aria-label={menu ? "Close menu" : "Open menu"} aria-expanded={menu} aria-controls="rs-sheet" onClick={() => setMenu((open) => !open)}>{menu ? <StageIcon name="close" size={25} /> : <MenuBars />}</button>
          </div>
        </div>
      </header>
      {menu && (
        <div ref={sheet} id="rs-sheet" className="rs-sheet" role="dialog" aria-modal="true" aria-label="Menu">
          {GROUPS.map(({ label, items }) => (
            <section key={label}><p>{label}</p>
              {items.map(([name, , href]) => <Link key={href} href={href} aria-current={active === href ? "page" : undefined} onClick={() => setMenu(false)}>{name}<Arrow /></Link>)}
              {label === "Play" && <Link href="/players" onClick={() => setMenu(false)}>Players<Arrow /></Link>}
            </section>
          ))}
          <div className="rs-sheet-end"><Link className="rs-button is-quiet" href={signedIn ? "/explore" : "/signin"}>{signedIn ? "Open RYVO" : "Sign in"}</Link><Link className="rs-button" href={create}>Start creating</Link></div>
        </div>
      )}
    </>
  );
}
