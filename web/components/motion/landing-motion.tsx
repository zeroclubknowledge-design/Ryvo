"use client";

import { useEffect } from "react";
import { prefersCalm } from "@/lib/motion";

/** Weighted wheel scrolling on the public pages, for mouse and trackpad only (Lenis). Touch keeps the phone's own scrolling. */
export function useSmoothScroll() {
  useEffect(() => {
    if (prefersCalm() || !window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    let live = true, stop = () => {};
    void import("lenis").then(({ default: Lenis }) => {
      if (!live) return;
      const lenis = new Lenis({ autoRaf: true, lerp: 0.14, anchors: true, allowNestedScroll: true });
      stop = () => lenis.destroy();
    }).catch(() => {});
    return () => { live = false; stop(); };
  }, []);
}

/** Landing scenes tied to the scroll position (GSAP): the sample board fills with pieces, and the four steps light up in order. */
export function LandingMotion() {
  useEffect(() => {
    let live = true, stop = () => {};
    void Promise.all([import("gsap"), import("gsap/ScrollTrigger")]).then(([{ gsap }, { ScrollTrigger }]) => {
      if (!live) return;
      gsap.registerPlugin(ScrollTrigger);
      const media = gsap.matchMedia();
      media.add("(prefers-reduced-motion: no-preference)", () => {
        const board = document.querySelector(".landing-live-board");
        if (board) gsap.from(board.querySelectorAll("i:not(.missing)"), {
          backgroundColor: "#171b14", ease: "none", stagger: { each: 0.12, from: "random" },
          scrollTrigger: { trigger: board, start: "top 85%", end: "center 45%", scrub: 0.4 },
        });
      });
      media.add("(prefers-reduced-motion: no-preference) and (min-width: 901px)", () => {
        const list = document.querySelector(".lx-step-list");
        if (list) gsap.from(list.querySelectorAll("li"), {
          opacity: 0.25, y: 28, ease: "none", stagger: 0.35, scrollTrigger: { trigger: list, start: "top 90%", end: "top 45%", scrub: 0.4 },
        });
      });
      stop = () => media.revert();
    }).catch(() => {});
    return () => { live = false; stop(); };
  }, []);
  return null;
}
