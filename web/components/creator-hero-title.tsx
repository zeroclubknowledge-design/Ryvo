"use client";

import { useEffect, useState } from "react";

const artStyles = ["3D Art", "Abstract Art", "Digital Art"];
const currencies = ["USDC", "SOL", "$RYVO"];
const chooseNext = (previous: number) => (previous + 1 + Math.floor(Math.random() * 2)) % 3;

/** Stable word slots keep the rest of the hero still while the message changes. */
export function CreatorHeroTitle() {
  const [words, setWords] = useState({ art: 0, currency: 0, previousArt: -1, previousCurrency: -1 });
  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const timer = setInterval(() => {
      if (reduced.matches || document.visibilityState !== "visible") return;
      setWords(previous => ({
        art: chooseNext(previous.art),
        currency: chooseNext(previous.currency),
        previousArt: previous.art,
        previousCurrency: previous.currency,
      }));
    }, 4500);
    return () => clearInterval(timer);
  }, []);
  return (
    <h1 className="creator-hero-title" aria-label="Turn your art into earnings. Launch an artwork competition on Ryvo.">
      <span aria-hidden="true" className="creator-title-line">Turn your</span>
      <span aria-hidden="true" className="creator-word-slot creator-art-word">
        {artStyles.map((word, index) => <span key={word} className={`creator-word ${index === words.art ? "is-current" : index === words.previousArt ? "was-current" : ""}`}>{word}</span>)}
      </span>
      <span aria-hidden="true" className="creator-title-line">into <span className="creator-word-slot creator-currency-word">
        {currencies.map((word, index) => <span key={word} className={`creator-word ${index === words.currency ? "is-current" : index === words.previousCurrency ? "was-current" : ""}`}>{word}</span>)}
      </span></span>
    </h1>
  );
}
