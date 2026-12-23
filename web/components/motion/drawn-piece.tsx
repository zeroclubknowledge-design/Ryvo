"use client";

import { LazyMotion, useReducedMotion } from "motion/react";
import * as m from "motion/react-m";
import { Artwork, Icon } from "@/components/collection-art";

const features = () => import("motion/react").then((mod) => mod.domAnimation);
type Fragment = { x: number; y: number; width: number; height: number };

/** The piece just drawn, turning over from its sealed back to its part of the artwork. Never blocks the next draw. */
export function DrawnPiece({ theme, fragment: f, aspect }: { theme: string; fragment: Fragment; aspect: number }) {
  const calm = useReducedMotion();
  const ratio = (f.width / f.height) * aspect;
  return (
    <LazyMotion features={features}>
      <span className="drawn-piece" aria-hidden="true" style={{ aspectRatio: ratio }}>
        <m.span className="drawn-piece-turn" initial={calm ? { opacity: 0 } : { transform: "perspective(700px) rotateY(180deg) scale(0.95)" }}
          animate={calm ? { opacity: 1 } : { transform: "perspective(700px) rotateY(0deg) scale(1)" }} transition={calm ? { duration: 0.2 } : { type: "spring", duration: 0.7, bounce: 0.2 }}>
          <span className="drawn-piece-face">
            <span style={{ position: "absolute", width: `${100 / f.width}%`, height: `${100 / f.height}%`, left: `${(-f.x / f.width) * 100}%`, top: `${(-f.y / f.height) * 100}%` }}><Artwork theme={theme} /></span>
          </span>
          <span className="drawn-piece-back"><Icon name="spark" size={30} /></span>
        </m.span>
      </span>
    </LazyMotion>
  );
}
