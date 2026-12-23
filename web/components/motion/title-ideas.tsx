"use client";

import { useEffect, type RefObject } from "react";
import { prefersCalm } from "@/lib/motion";

const IDEAS = ["Name it: Midnight in Lagos", "Name it: The Last Bloom", "Name it: Chrome Garden", "Give your challenge a name"];

/** Types title ideas into the empty Title field and stops as soon as the creator starts (Typed.js). */
export function TitleIdeas({ field, active }: { field: RefObject<HTMLInputElement | null>; active: boolean }) {
  useEffect(() => {
    const input = field.current;
    if (!active || !input || prefersCalm()) return;
    const plain = input.placeholder;
    let live = true, stop = () => {};
    void import("typed.js").then(({ default: Typed }) => {
      if (!live) return;
      const typed = new Typed(input, { strings: IDEAS, attr: "placeholder", typeSpeed: 45, backSpeed: 22, backDelay: 1800, startDelay: 900, smartBackspace: true });
      stop = () => typed.destroy();
    }).catch(() => {});
    const quiet = () => { live = false; stop(); input.placeholder = plain; };
    input.addEventListener("focus", quiet, { once: true });
    return () => { input.removeEventListener("focus", quiet); quiet(); };
  }, [field, active]);
  return null;
}
