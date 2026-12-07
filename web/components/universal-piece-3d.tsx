"use client";

import { useId, type CSSProperties } from "react";

/* The Universal Piece as a small 3D object: a jigsaw piece with the ✳ mark,
   given depth by stacked edge layers, gently turning and floating, with a sheen
   sweeping across its face. CSS only (app/universal-3d.css); still under
   reduced motion. */

const PIECE = "M22 32H41a9.5 9.5 0 1 1 19 0H80v19a9.5 9.5 0 1 1 0 19v20H22Z";
const DEPTH = 7;

export function UniversalPiece3D({ size = 96, className = "" }: { size?: number; className?: string }) {
  const id = useId().replace(/:/g, "");
  return (
    <span className={`u3d ${className}`} style={{ "--u3d-size": `${size}px` } as CSSProperties} aria-hidden="true">
      <span className="u3d-float">
        <span className="u3d-turn">
          {Array.from({ length: DEPTH }, (_, i) => (
            <svg key={i} className="u3d-layer" viewBox="0 0 100 100" style={{ "--i": i + 1 } as CSSProperties}>
              <path d={PIECE} />
            </svg>
          ))}
          <svg className="u3d-face" viewBox="0 0 100 100">
            <defs>
              <linearGradient id={`${id}-g`} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" stopColor="var(--ryvo-pink-soft)" />
                <stop offset=".55" stopColor="var(--ryvo-purple-soft)" />
                <stop offset="1" stopColor="var(--ryvo-green)" />
              </linearGradient>
              <clipPath id={`${id}-c`}><path d={PIECE} /></clipPath>
            </defs>
            <path d={PIECE} fill={`url(#${id}-g)`} />
            <g clipPath={`url(#${id}-c)`}>
              <rect className="u3d-sheen" x="-60" y="0" width="34" height="100" fill="#fff" opacity=".35" transform="skewX(-18)" />
            </g>
            <path d={PIECE} fill="none" stroke="#ffffff70" strokeWidth="1.6" />
            <g className="u3d-mark" stroke="#1a0f24" strokeWidth="5" strokeLinecap="round">
              <path d="M51 47v26M38 60h26M41.8 50.8l18.4 18.4M60.2 50.8 41.8 69.2" />
            </g>
          </svg>
        </span>
      </span>
      <span className="u3d-shadow" />
    </span>
  );
}

/** Landing: what a Universal Piece is and how players get one. */
export function LandingUniversal() {
  return (
    <section className="lx-section lx-universal" aria-labelledby="lx-universal-title">
      <div className="lx-universal-art"><UniversalPiece3D size={150} className="lx-universal-piece" /></div>
      <div className="lx-universal-copy">
        <span className="lx-universal-eyebrow">The wild card</span>
        <h2 id="lx-universal-title">ONE <span className="section-keyword-pink">PIECE.</span><br />FITS <span className="section-keyword-green">ANY SPOT.</span></h2>
        <p>A Universal Piece fills any missing spot on your board. When one gap stands between you and the prize, it’s your way through.</p>
        <ul className="lx-universal-list">
          <li><b>Get one when you join</b><span>Every new player starts with one.</span></li>
          <li><b>Every 5 qualifying referrals</b><span>One more for each five friends who play.</span></li>
          <li><b>Every 2 pieces on an unfinished board</b><span>When a round ends, your pieces aren’t wasted.</span></li>
          <li><b>10 make 1 RYVO Token</b><span>Or sell one to other players for RYVO Credit.</span></li>
        </ul>
      </div>
    </section>
  );
}
