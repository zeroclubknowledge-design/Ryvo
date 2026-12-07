"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import Image from "next/image";
import { Icon } from "@/components/collection-art";

type Slide = { id: string; title: string; style: string; src: string; glow: string };

// Showcase artwork for the landing hero (files in public/hero-art).
const slides: Slide[] = [
  { id: "scribble-motion", title: "Scribble Motion", style: "Mixed media", src: "/hero-art/art-1.webp", glow: "#ff5a3c" },
  { id: "bloom-dance", title: "Bloom Dance", style: "3D Art", src: "/hero-art/art-2.webp", glow: "#ff7ac8" },
  { id: "surreal-wall", title: "Surreal Wall", style: "Mural", src: "/hero-art/art-3.webp", glow: "#ff8a4c" },
  { id: "joyride", title: "Joyride", style: "Illustration", src: "/hero-art/art-4.webp", glow: "#ff5fb8" },
  { id: "pop-portrait", title: "Pop Portrait", style: "Digital Art", src: "/hero-art/art-5.webp", glow: "#ff2f6d" },
  { id: "desert-skate", title: "Desert Skate", style: "Digital Art", src: "/hero-art/art-6.webp", glow: "#d8f03a" },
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
              className={`hero-card${isCenter ? " is-center" : ""}`}
              style={style}
              aria-hidden={!isCenter}
              aria-roledescription="slide"
              aria-label={`${i + 1} of ${count}: ${s.title}`}
              onClick={isCenter ? undefined : () => go(Math.round(o))}
            >
              <div className="hero-card-art">
                <Image src={s.src} alt={s.title} fill sizes="(max-width: 700px) 240px, 300px" priority={i < 2} draggable={false} />
              </div>
              <div className="hero-card-artist">
                <span aria-hidden>{String(i + 1).padStart(2, "0")}</span>
                <p><small>Featured art</small><b>{s.style}</b></p>
              </div>
              <div className="hero-card-foot">
                <p><small>Art challenge</small><b>{s.title}</b></p>
                <Link href="/explore" tabIndex={isCenter ? 0 : -1} draggable={false}>Explore</Link>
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
