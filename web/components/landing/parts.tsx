"use client";

import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { SOLAR_ICONS } from "@/lib/solar-icons.generated";
import { prefersCalm } from "@/lib/motion";

/** The moving arrow on links. Drawn here because RYVO's shared `arrow` icon is deliberately blank. */
export function Arrow() {
  return <svg className="rs-arrow" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 12h16M14 6l6 6-6 6" /></svg>;
}

export function StageIcon({ name, size = 16 }: { name: string; size?: number }) {
  return <svg viewBox="0 0 24 24" width={size} height={size} fill="none" aria-hidden="true" dangerouslySetInnerHTML={{ __html: SOLAR_ICONS[name] }} />;
}

/** The small technical line above a heading or in a corner. */
export function Tag({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <p className={`rs-tag ${className}`}>{children}</p>;
}

const delay = (ms: number) => ({ "--focus-delay": `${ms}ms` }) as CSSProperties;

/** A heading that comes into focus one word at a time. */
export function FocusText({ text, wait = 0 }: { text: string; wait?: number }) {
  return text.split(" ").map((word, i) => <span key={i}><span data-focus="" className="rs-word" style={delay(wait + i * 55)}>{word}</span>{" "}</span>);
}

export function Focus({ children, className, wait = 0 }: { children: ReactNode; className?: string; wait?: number }) {
  return <div data-focus="" className={className} style={delay(wait)}>{children}</div>;
}

export function StageHeading({ tag, title, copy, center = false, id }: { tag?: string; title: string; copy?: string; center?: boolean; id?: string }) {
  return (
    <div className={center ? "rs-heading is-center" : "rs-heading"}>
      {tag && <Focus><Tag>{tag}</Tag></Focus>}
      <h2 id={id}><FocusText text={title} wait={80} /></h2>
      {copy && <Focus wait={200}><p>{copy}</p></Focus>}
    </div>
  );
}

/** Types a line out once `on`. The full text is always what the server sends and screen readers get. */
export function Typed({ text, on, every = 30 }: { text: string; on: boolean; every?: number }) {
  const el = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const span = el.current;
    if (!span || !on || prefersCalm()) return;
    let at = 0;
    span.textContent = "";
    span.dataset.typing = "";
    const finish = () => { span.textContent = text; delete span.dataset.typing; };
    const timer = window.setInterval(() => {
      span.textContent = text.slice(0, ++at);
      if (at >= text.length) { window.clearInterval(timer); finish(); }
    }, every);
    return () => { window.clearInterval(timer); finish(); };
  }, [text, on, every]);
  return <span ref={el} className="rs-typed">{text}</span>;
}

/** An amount that counts up from zero each time `on` turns true. */
export function CountUp({ value, on, format }: { value: number; on: boolean; format: (n: number) => string }) {
  const el = useRef<HTMLSpanElement>(null), write = useRef(format);
  useEffect(() => { write.current = format; }, [format]);
  useEffect(() => {
    const span = el.current;
    if (!span || !on || prefersCalm()) return;
    let frame = 0, began = 0;
    const tick = (now: number) => {
      began ||= now;
      const t = Math.min(1, (now - began) / 1200);
      span.textContent = write.current(value * (1 - Math.pow(1 - t, 4)));
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(frame); span.textContent = write.current(value); };
  }, [on, value]);
  return <span ref={el}>{format(value)}</span>;
}
