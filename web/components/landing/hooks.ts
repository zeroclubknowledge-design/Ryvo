"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { prefersCalm } from "@/lib/motion";

const CALM = "(prefers-reduced-motion: reduce)";
function watchCalm(change: () => void) {
  const query = window.matchMedia(CALM);
  query.addEventListener("change", change);
  return () => query.removeEventListener("change", change);
}
/** Whether the device asks for less movement. Treated as true until the page is running. */
export const useCalm = () => useSyncExternalStore(watchCalm, () => window.matchMedia(CALM).matches, () => true);

/** True while the element is near the screen. */
export function useNear<T extends Element>(margin = "200px") {
  const ref = useRef<T>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const watch = new IntersectionObserver(([entry]) => setNear(entry.isIntersecting), { rootMargin: margin });
    watch.observe(el);
    return () => watch.disconnect();
  }, [margin]);
  return [ref, near] as const;
}

/** Moves through `count` steps by itself while on screen, and stops for good once someone picks one. */
export function useAutoStep<T extends Element>(count: number, every: number) {
  const [ref, near] = useNear<T>("-25% 0px");
  const calm = useCalm();
  const [step, setStep] = useState(0);
  const [chosen, setChosen] = useState(false);
  const playing = near && !calm && !chosen;
  useEffect(() => {
    if (!playing) return;
    const timer = window.setTimeout(() => setStep((now) => (now + 1) % count), every);
    return () => window.clearTimeout(timer);
  }, [playing, step, count, every]);
  const choose = useCallback((next: number) => { setChosen(true); setStep(next); }, []);
  return { ref, near, step, playing, choose };
}

/**
 * Brings `data-focus` elements into focus the first time each is reached.
 * Hiding is switched on only here, after the page is running, so the server's
 * HTML is never invisible, and anything already on screen never blinks out.
 */
export function useFocusReveal() {
  useEffect(() => {
    if (prefersCalm()) return;
    const targets = document.querySelectorAll<HTMLElement>("[data-focus]");
    targets.forEach((el) => { if (el.getBoundingClientRect().top < innerHeight) el.dataset.seen = ""; });
    document.documentElement.dataset.focusReady = "";
    const watch = new IntersectionObserver((entries) => entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      (entry.target as HTMLElement).dataset.seen = "";
      watch.unobserve(entry.target);
    }), { threshold: 0.08, rootMargin: "0px 0px -8% 0px" });
    targets.forEach((el) => watch.observe(el));
    return () => { watch.disconnect(); delete document.documentElement.dataset.focusReady; };
  }, []);
}

/** The wide frame opens out to its full size as it is reached (GSAP ScrollTrigger). */
export function useGrowingFrame() {
  useEffect(() => {
    if (prefersCalm()) return;
    let live = true, stop = () => {};
    void Promise.all([import("gsap"), import("gsap/ScrollTrigger")]).then(([{ gsap }, { ScrollTrigger }]) => {
      if (!live) return;
      gsap.registerPlugin(ScrollTrigger);
      const context = gsap.context(() => document.querySelectorAll<HTMLElement>("[data-grow]").forEach((frame) => {
        gsap.fromTo(frame, { scale: 0.8, y: 50 }, { scale: 1, y: 0, ease: "none", scrollTrigger: { trigger: frame.parentElement, start: "top bottom", end: "top 18%", scrub: 0.4 } });
      }));
      stop = () => context.revert();
    }).catch(() => {});
    return () => { live = false; stop(); };
  }, []);
}
