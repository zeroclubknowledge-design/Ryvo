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
