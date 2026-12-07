"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { Artwork, Icon } from "@/components/collection-art";
import { competitions } from "@/lib/demo";

type Slide = { id: string; title: string; artist: string; meta: string; theme: string | null; href: string; glow: string };

const glows: Record<string, string> = { explorer: "#b8f03a", bloom: "#8b6cff", chrome: "#cfd6e4", orbit: "#ff7ac8" };

// The demo challenges, plus one open slot that invites the creator to bring their own art.
const slides: Slide[] = [
  ...competitions.map(c => ({ id: c.id, title: c.title, artist: c.artist, meta: `${c.total} pieces · ${c.category}`, theme: c.theme, href: `/collection/${c.id}`, glow: glows[c.theme] ?? "#b8f03a" })),
  { id: "your-art", title: "Your artwork", artist: "You", meta: "10–50 pieces · your rules", theme: null, href: "/create", glow: "#ff7ac8" },
];

const AUTOPLAY_MS = 3800;
const DRAG_THRESHOLD = 6;

/** Offset of slide `i` from the centre, wrapped so the deck loops in both directions. */
function offsetFor(i: number, position: number, count: number) {
  let o = (i - position) % count;
  if (o > count / 2) o -= count;
  if (o < -count / 2) o += count;
  return o;
}

/** Coverflow of challenge artwork: autoplays, swipes, drags, and steps with the arrows or keyboard. */
export function HeroArtCarousel() {
  const count = slides.length;
  const [active, setActive] = useState(0);
  const [drag, setDrag] = useState(0); // in slide widths, live while the pointer is down
  const [paused, setPaused] = useState(false);
  const dragState = useRef<{ x: number; spread: number; moved: boolean } | null>(null);
  const stage = useRef<HTMLDivElement>(null);

  const go = useCallback((step: number) => setActive(a => (a + step + count) % count), [count]);

  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (paused) return;
    const timer = setInterval(() => {
      if (reduced.matches || document.visibilityState !== "visible" || dragState.current) return;
      go(1);
    }, AUTOPLAY_MS);
    return () => clearInterval(timer);
  }, [paused, go]);

  const spreadPx = () => parseFloat(getComputedStyle(stage.current!).getPropertyValue("--spread")) || 220;

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    dragState.current = { x: e.clientX, spread: spreadPx(), moved: false };
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = dragState.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    if (!d.moved && Math.abs(dx) > DRAG_THRESHOLD) {
      d.moved = true;
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    if (d.moved) setDrag(Math.max(-1.4, Math.min(1.4, -dx / d.spread)));
  };
  const endDrag = () => {
    const d = dragState.current;
    if (!d) return;
    if (d.moved) {
      const steps = Math.round(drag + Math.sign(drag) * 0.25);
      if (steps) go(steps);
      // Swallow the click that follows a drag so it doesn't open a card.
      const swallow = (ev: Event) => { ev.stopPropagation(); ev.preventDefault(); };
      window.addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", swallow, { capture: true }), 0);
    }
    dragState.current = null;
    setDrag(0);
  };

  const position = active + drag;
  const current = slides[active];

  return (
    <div
      className={`hero-carousel${drag ? " is-dragging" : ""}`}
      style={{ "--glow": current.glow } as CSSProperties}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <div
        ref={stage}
        className="hero-carousel-stage"
        role="region"
        aria-roledescription="carousel"
        aria-label="Featured artwork challenges"
        tabIndex={0}
        onKeyDown={e => { if (e.key === "ArrowLeft") { e.preventDefault(); go(-1); } if (e.key === "ArrowRight") { e.preventDefault(); go(1); } }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        <span className="hero-carousel-glow" aria-hidden />
        {slides.map((s, i) => {
          const o = offsetFor(i, position, count);
          const a = Math.abs(o);
          const isCenter = i === active;
          const style = {
            "--o": o,
            "--a": a,
            zIndex: 20 - Math.round(a * 4),
            opacity: a > 2.4 ? 0 : 1,
            pointerEvents: a > 2.4 ? "none" : undefined,
          } as CSSProperties;
          return (
            <article
              key={s.id}
              className={`hero-card${isCenter ? " is-center" : ""}${s.theme ? "" : " is-open-slot"}`}
              style={style}
              aria-hidden={!isCenter}
              aria-roledescription="slide"
              aria-label={`${i + 1} of ${count}: ${s.title}`}
              onClick={isCenter ? undefined : () => go(Math.round(o))}
            >
              <div className="hero-card-art">
                {s.theme ? <Artwork theme={s.theme} /> : <div className="hero-card-empty"><span>+</span><b>Your art here</b></div>}
              </div>
              <div className="hero-card-artist">
                <span aria-hidden>{s.artist.split(" ").map(w => w[0]).join("").slice(0, 2)}</span>
                <p><small>{s.theme ? "Artist" : "Creator"}</small><b>{s.artist}</b></p>
              </div>
              <div className="hero-card-foot">
                <p><small>{s.meta}</small><b>{s.title}</b></p>
                <Link href={s.href} tabIndex={isCenter ? 0 : -1} draggable={false}>{s.theme ? "Play" : "Create"}</Link>
              </div>
            </article>
          );
        })}
      </div>
      <div className="hero-carousel-controls">
        <button type="button" aria-label="Previous artwork" onClick={() => go(-1)}><Icon name="back" size={18} /></button>
        <div className="hero-carousel-dots">
          {slides.map((s, i) => <button key={s.id} type="button" aria-label={`Show ${s.title}`} aria-current={i === active} onClick={() => setActive(i)} />)}
        </div>
        <button type="button" aria-label="Next artwork" onClick={() => go(1)}><Icon name="back" size={18} /></button>
      </div>
    </div>
  );
}
