"use client";

import { useEffect, useState } from "react";

const artStyles = ["3D Art", "Abstract Art", "Digital Art"];
const currencies = ["USDC", "SOL", "$RYVO"];
const chooseNext = (previous: number) => (previous + 1 + Math.floor(Math.random() * 2)) % 3;

/** Stable word slots keep the rest of the hero still while the message changes. */
export function CreatorHeroTitle() {
  const [words, setWords] = useState({ art: 0, currency: 0, revision: 0 });
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let swap: ReturnType<typeof setTimeout> | undefined;
    const timer = setInterval(() => {
      if (reduced.matches || document.visibilityState !== "visible") return;
      setLeaving(true);
      swap = setTimeout(() => {
        setWords(previous => ({ art: chooseNext(previous.art), currency: chooseNext(previous.currency), revision: previous.revision + 1 }));
        setLeaving(false);
      }, 180);
    }, 3600);
    return () => { clearInterval(timer); clearTimeout(swap); };
  }, []);
  return (
    <h1 className="creator-hero-title" aria-label="Turn your art into earnings. Launch an artwork competition on Ryvo.">
      <span aria-hidden="true" className="creator-title-line">Turn your</span>
      <span aria-hidden="true" className="creator-word-slot creator-art-word">
        <span className="creator-word-size">Abstract Art</span>
        <span key={`art-${words.revision}`} className={`creator-word ${leaving ? "is-leaving" : ""}`}>{artStyles[words.art]}</span>
      </span>
      <span aria-hidden="true" className="creator-title-line">into <span className="creator-word-slot creator-currency-word">
        <span className="creator-word-size">$RYVO</span>
        <span key={`currency-${words.revision}`} className={`creator-word ${leaving ? "is-leaving" : ""}`}>{currencies[words.currency]}</span>
      </span></span>
    </h1>
  );
}
