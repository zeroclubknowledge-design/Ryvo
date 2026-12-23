"use client";

import { useEffect } from "react";
import "aos/dist/aos.css";
import { prefersCalm } from "@/lib/motion";

/** Steps on the guide rise in as they are reached (AOS). Marked from here, so nothing is hidden without JavaScript. */
export function GuideReveal() {
  useEffect(() => {
    if (prefersCalm()) return;
    let live = true, marked: HTMLElement[] = [];
    void import("aos").then(({ default: AOS }) => {
      if (!live) return;
      marked = [...document.querySelectorAll<HTMLElement>(".guide-playbook article, .guide-rule-grid article")].filter((el) => el.getBoundingClientRect().top > window.innerHeight);
      marked.forEach((el) => { el.dataset.aos = "fade-up"; el.dataset.aosDelay = String(([...el.parentElement!.children].indexOf(el) % 2) * 50); });
      AOS.init({ once: true, duration: 400, offset: 40, easing: "ease-out-quart" });
    }).catch(() => {});
    return () => { live = false; marked.forEach((el) => { delete el.dataset.aos; delete el.dataset.aosDelay; el.classList.remove("aos-init", "aos-animate"); }); };
  }, []);
  return null;
}
