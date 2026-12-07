"use client";

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

const artStyles = ["3D Art", "Abstract Art", "Digital Art"];
const currencies = ["USDC", "SOL", "$RYVO"];
const chooseNext = (previous: number) => (previous + 1 + Math.floor(Math.random() * 2)) % 3;

/** Sizes a word slot to its current word, so each line stays centred as the words change. */
function useSlotWidth(slot: RefObject<HTMLSpanElement | null>, current: number) {
  const [width, setWidth] = useState<number>();
  useLayoutEffect(() => {
    const el = slot.current;
    if (!el) return;
    const measure = () => { const word = el.children[current] as HTMLElement | undefined; if (word) setWidth(word.offsetWidth); };
    measure();
    window.addEventListener("resize", measure);
    document.fonts?.ready.then(measure).catch(() => {});
    return () => window.removeEventListener("resize", measure);
  }, [slot, current]);
  return width;
}

/** Word slots glide to the width of each new word, keeping the headline centred. */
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
  const artSlot = useRef<HTMLSpanElement>(null), currencySlot = useRef<HTMLSpanElement>(null);
  const artWidth = useSlotWidth(artSlot, words.art), currencyWidth = useSlotWidth(currencySlot, words.currency);
  return (
    <h1 className="creator-hero-title" aria-label="Turn your art into earnings. Launch an artwork competition on Ryvo.">
      <span aria-hidden="true" className="creator-title-line">Turn your</span>
      <span aria-hidden="true" ref={artSlot} className="creator-word-slot creator-art-word" style={{ width: artWidth }}>
        {artStyles.map((word, index) => <span key={word} className={`creator-word ${index === words.art ? "is-current" : index === words.previousArt ? "was-current" : ""}`}>{word}</span>)}
      </span>
      <span aria-hidden="true" className="creator-title-line">into <span ref={currencySlot} className="creator-word-slot creator-currency-word" style={{ width: currencyWidth }}>
        {currencies.map((word, index) => <span key={word} className={`creator-word ${index === words.currency ? "is-current" : index === words.previousCurrency ? "was-current" : ""}`}>{word}</span>)}
      </span></span>
    </h1>
  );
}
