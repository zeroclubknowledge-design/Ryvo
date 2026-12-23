"use client";

import { useEffect, useRef } from "react";
import { prefersCalm } from "@/lib/motion";

/** A number that counts to its new value when it changes. It never counts up on first load. */
export function CountTo({ value, format = String }: { value: number; format?: (n: number) => string }) {
  const el = useRef<HTMLSpanElement>(null), from = useRef(value), write = useRef(format);
  useEffect(() => { write.current = format; }, [format]);
  useEffect(() => {
    const start = from.current;
    if (start === value || !el.current) return;
    if (prefersCalm()) { from.current = value; return; }
    let live = true, stop = () => {};
    el.current.textContent = write.current(start);
    void import("motion").then(({ animate }) => {
      if (!live) return;
      const run = animate(start, value, { duration: 0.5, ease: [0.23, 1, 0.32, 1], onUpdate: (n) => { from.current = n; if (el.current) el.current.textContent = write.current(Math.round(n)); } });
      stop = () => run.stop();
    }).catch(() => { if (live && el.current) el.current.textContent = write.current(value); });
    return () => { live = false; stop(); };
  }, [value]);
  return <span ref={el}>{format(value)}</span>;
}
