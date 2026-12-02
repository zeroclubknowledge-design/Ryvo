"use client";

import { useEffect } from "react";

/**
 * "More than a collection" deck on phones and tablets: each card settles back
 * (smaller, dimmer) exactly as the next card slides over it. Sets --settle
 * (0 → 1) on every card but the last; app/landing.css turns it into motion.
 */
export function FeatureDeck() {
  useEffect(() => {
    const tiles = () => [...document.querySelectorAll<HTMLElement>(".landing .ryvo-feature-tile")];
    const small = window.matchMedia("(max-width: 900px)");
    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    const update = () => {
      frame = 0;
      const on = small.matches && !still.matches;
      const cards = tiles();
      cards.forEach((card, i) => {
        const next = cards.at(i + 1);
        if (!next || !on) { card.style.removeProperty("--settle"); return; }
        const top = card.getBoundingClientRect().top;
        const covering = next.getBoundingClientRect().top;
        // 0 while the next card is a full card-height away, 1 once it has slid over.
        const distance = Math.max(1, card.offsetHeight);
        const p = Math.min(1, Math.max(0, 1 - (covering - top) / distance));
        card.style.setProperty("--settle", p.toFixed(3));
      });
    };
    const request = () => { if (!frame) frame = requestAnimationFrame(update); };
    update();
    window.addEventListener("scroll", request, { passive: true });
    window.addEventListener("resize", request);
    small.addEventListener("change", request);
    still.addEventListener("change", request);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", request);
      window.removeEventListener("resize", request);
      small.removeEventListener("change", request);
      still.removeEventListener("change", request);
    };
  }, []);
  return null;
}
