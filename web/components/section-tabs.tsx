"use client";

import { LazyMotion, MotionConfig } from "motion/react";
import * as m from "motion/react-m";
import { useId } from "react";

const features = () => import("motion/react").then((mod) => mod.domMax);

/** A row of tabs that swaps one section of a page for another, so pages stay short instead of scrolling. The green pill slides to the chosen tab. */
export function SectionTabs<T extends string>({ label, tabs, value, onChange }: { label: string; tabs: { id: T; text: string; count?: number }[]; value: T; onChange: (id: T) => void }) {
  const pill = useId();
  return (
    <LazyMotion features={features}>
      <MotionConfig reducedMotion="user" transition={{ type: "spring", duration: 0.28, bounce: 0 }}>
        <m.div layoutScroll className="section-tabs" role="tablist" aria-label={label}>
          {tabs.map((t) => (
            <button key={t.id} type="button" role="tab" id={`tab-${t.id}`} aria-selected={value === t.id} aria-controls={`panel-${t.id}`} className={value === t.id ? "is-on" : ""} onClick={() => onChange(t.id)}>
              {value === t.id && <m.span layoutId={pill} className="section-tab-pill" style={{ borderRadius: 999 }} aria-hidden="true" />}
              <span className="section-tab-text">{t.text}{t.count ? <small>{t.count}</small> : null}</span>
            </button>
          ))}
        </m.div>
      </MotionConfig>
    </LazyMotion>
  );
}
