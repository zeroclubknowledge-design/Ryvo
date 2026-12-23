"use client";

import { useEffect, useRef } from "react";
import { canRunRichEffects } from "@/components/premium/capability";
import { prefersCalm } from "@/lib/motion";

const DOTS = 200;

/** 200 dots around the token, 160 pink for the community's 80% and 40 green for the team's 20%, like the bar below it (p5.js, desktop only). */
export function TokenOrbit() {
  const host = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!canRunRichEffects() || prefersCalm() || !host.current) return;
    const el = host.current;
    let live = true, stop = () => {};
    void import("p5").then(({ default: P5 }) => {
      if (!live) return;
      const sketch = new P5((p) => {
        const dots = Array.from({ length: DOTS }, (_, i) => ({ team: i % 5 === 4, angle: (i / DOTS) * Math.PI * 2, ring: 0.41 + ((i * 7) % 10) / 125, speed: 0.05 + ((i * 3) % 7) / 120, size: 2 + (i % 3) }));
        p.setup = () => { p.createCanvas(el.offsetWidth, el.offsetHeight); p.noStroke(); };
        p.draw = () => {
          p.clear();
          const t = p.millis() / 1000, w = p.width;
          for (const d of dots) {
            const a = d.angle + t * d.speed, r = w * (d.ring + Math.sin(t * 0.8 + d.angle * 5) * 0.008);
            p.fill(d.team ? "#a8e36a" : "#eab2f3");
            p.circle(w / 2 + Math.cos(a) * r, w / 2 + Math.sin(a) * r, d.size);
          }
        };
        p.windowResized = () => p.resizeCanvas(el.offsetWidth, el.offsetHeight);
      }, el);
      const seen = new IntersectionObserver(([e]) => { if (e.isIntersecting) sketch.loop(); else sketch.noLoop(); });
      seen.observe(el);
      stop = () => { seen.disconnect(); sketch.remove(); };
    }).catch(() => {});
    return () => { live = false; stop(); };
  }, []);
  return <span ref={host} className="token-orbit" aria-hidden="true" />;
}
