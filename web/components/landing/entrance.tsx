"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState, type RefObject } from "react";
import { prefersCalm } from "@/lib/motion";
import { useCreatorHref } from "@/lib/session-hint";
import { LightRing } from "./light-ring";
import { Tag } from "./parts";

const ART = ["3D art", "abstract art", "digital art"];
const EARN = ["USDC", "SOL", "$RYVO"];

/** The headline's two endings, changing in turn so only one line moves at a time. */
function ChangingLines() {
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    if (prefersCalm()) return;
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") setTurn((now) => now + 1); }, 2400);
    return () => window.clearInterval(timer);
  }, []);
  const art = Math.floor((turn + 1) / 2), earn = Math.floor(turn / 2);
  return (
    <span aria-hidden="true">
      <span className="rs-line rs-focus-in" style={{ animationDelay: "250ms" }}>Turn your <span key={`a${art}`} className={turn ? "rs-focus-in rs-inline" : "rs-inline"}>{ART[art % 3]}</span></span>
      <span className="rs-line is-lit rs-focus-in" style={{ animationDelay: "400ms" }}>into <span key={`e${earn}`} className={turn ? "rs-focus-in rs-inline" : "rs-inline"}>{EARN[earn % 3]}</span></span>
    </span>
  );
}

/** The visitor's own clock. Empty on the server, which can't know it. */
function LocalTime() {
  const date = useRef<HTMLSpanElement>(null), time = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const tell = () => {
      const now = new Date();
      if (date.current) date.current.textContent = now.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
      if (time.current) time.current.textContent = now.toLocaleTimeString("en-GB");
    };
    tell();
    const timer = window.setInterval(tell, 1000);
    return () => window.clearInterval(timer);
  }, []);
  return <><span ref={date} /><br /><span ref={time} /></>;
}

/**
 * The first screen, and the way into the page. It stays put for the first
 * stretch of scrolling while the ring opens around you and the words lose
 * focus; the logo travels up into its place in the header (`logoSlot`).
 */
export function Entrance({ logoSlot }: { logoSlot: RefObject<HTMLAnchorElement | null> }) {
  const create = useCreatorHref();
  const track = useRef<HTMLElement>(null), pin = useRef<HTMLDivElement>(null), words = useRef<HTMLDivElement>(null);
  const corners = useRef<HTMLDivElement>(null), logo = useRef<HTMLDivElement>(null), dive = useRef(0);

  useEffect(() => {
    const slot = logoSlot.current, mark = logo.current;
    if (!slot || !mark) return;
    const still = prefersCalm();
    let frame = 0, travel = { x: 0, y: 0, scale: 1 };
    const update = () => {
      frame = 0;
      const past = window.scrollY, flown = Math.min(1, past / 260);
      const ease = still ? (flown > 0.5 ? 1 : 0) : flown * flown * (3 - 2 * flown), landed = ease >= 1;
      mark.style.transform = `translate3d(${travel.x * ease}px, ${travel.y * ease}px, 0) scale(${1 + (travel.scale - 1) * ease})`;
      mark.style.visibility = landed ? "hidden" : "visible";
      slot.style.opacity = landed ? "1" : "0";
      slot.style.pointerEvents = landed ? "" : "none";
      slot.inert = !landed;
      if (still) return;
      const length = Math.max(1, (track.current?.offsetHeight ?? 0) - window.innerHeight);
      const depth = Math.min(1, Math.max(0, past / length)), gone = Math.min(1, depth * 2.6);
      dive.current = depth;
      track.current?.style.setProperty("--gone", String(gone));
      if (words.current) Object.assign(words.current.style, {
        opacity: String(1 - gone), filter: gone ? `blur(${(gone * 14).toFixed(1)}px)` : "", transform: `scale(${1 - gone * 0.06})`, visibility: gone >= 1 ? "hidden" : "visible",
      });
      if (corners.current) corners.current.style.opacity = String(1 - Math.min(1, depth * 4));
    };
    const measure = () => {
      mark.style.transform = "none";
      const from = mark.getBoundingClientRect(), to = slot.getBoundingClientRect(), stage = pin.current!.getBoundingClientRect();
      travel = { x: to.left + to.width / 2 - (from.left + from.width / 2), y: to.top + to.height / 2 - (from.top - stage.top + from.height / 2), scale: to.height / from.height };
      update();
    };
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(update); };
    measure();
    void document.fonts?.ready.then(measure);
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", measure);
    return () => { cancelAnimationFrame(frame); window.removeEventListener("scroll", onScroll); window.removeEventListener("resize", measure); };
  }, [logoSlot]);

  return (
    <section ref={track} className="rs-track">
      <div ref={pin} className="rs-pin">
        <LightRing dive={dive} />
        <div ref={corners} aria-hidden="true" className="rs-corners">
          <Tag>Create / Collect / Trade<br />Boards / Market / Wallet</Tag>
          <Tag><LocalTime /></Tag>
          <Tag>Scroll to enter</Tag>
          <Tag>Create art. Bring players. Earn.</Tag>
        </div>
        <div className="rs-entrance">
          <div ref={logo} className="rs-entrance-logo"><Image src="/ryvo-logo-mark.png" alt="" width={48} height={52} priority /><span>RYVO</span></div>
          <div ref={words} className="rs-entrance-words">
            <h1><span className="rs-sr">Turn your art into earnings with an artwork competition on RYVO.</span><ChangingLines /></h1>
            <p className="rs-focus-in" style={{ animationDelay: "600ms" }}>Launch a competition, bring your community and earn a 10% creator share on confirmed paid entries.</p>
            <div className="rs-actions rs-focus-in" style={{ animationDelay: "750ms" }}>
              <Link className="rs-button" href={create}>Start creating</Link>
              <Link className="rs-button is-quiet" href="/explore">Explore challenges</Link>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
