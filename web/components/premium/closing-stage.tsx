"use client";

import { useStartHref } from "@/lib/session-hint";
import dynamic from "next/dynamic";
import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { Icon } from "@/components/collection-art";
import { canRunRichEffects } from "@/components/premium/capability";
import { LiquidGlass } from "@/components/premium/liquid-glass";

const staticMark = <Image className="liquid-logo-fallback" src="/ryvo-logo-mark.png" alt="" width={148} height={148} />;

const BrandGradient = dynamic(() => import("@/components/premium/brand-stage").then((m) => m.BrandGradient), { ssr: false });
const LiquidLogo = dynamic(() => import("@/components/premium/brand-stage").then((m) => m.LiquidLogo), {
  ssr: false,
  loading: () => staticMark,
});

/** The liquid logo is one small canvas, cheap enough for phones; only data-saver turns it off. */
function canRunLogo() {
  if (typeof window === "undefined") return false;
  const nav = navigator as Navigator & { connection?: { saveData?: boolean } };
  return !nav.connection?.saveData;
}

/** True while the element is close to the screen on a device that passes `allowed`; WebGL mounts only then. */
function useNearViewport<T extends Element>(allowed: () => boolean) {
  const ref = useRef<T>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element || !allowed()) return;
    const observer = new IntersectionObserver(([entry]) => setNear(entry.isIntersecting), { rootMargin: "25% 0px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, [allowed]);
  return [ref, near] as const;
}

export function ClosingStage() {
  const start = useStartHref();
  // The full-screen gradient stays desktop-only; the logo animates everywhere.
  const [ref, near] = useNearViewport<HTMLElement>(canRunRichEffects);
  const [logoRef, logoNear] = useNearViewport<HTMLDivElement>(canRunLogo);
  return (
    <section ref={ref} className="ryvo-final ryvo-final-stage">
      <div className="ryvo-final-backdrop" aria-hidden="true">{near && <BrandGradient />}</div>
      <div className="ryvo-final-content">
        <div ref={logoRef} className="liquid-logo-frame" aria-hidden="true">{logoNear ? <LiquidLogo /> : staticMark}</div>
        <h2>YOU <span className="section-keyword-pink">MADE IT.</span><br />NOW LET THEM <span className="section-keyword-green">PLAY.</span></h2>
        <p>Give your artwork a new audience. Launch a competition and earn your creator share as players join.</p>
        <div className="ryvo-final-actions">
          <Link className="primary" href={start === "/explore" ? "/create" : start}>Start creating <Icon name="arrow" /></Link>
          <LiquidGlass as={Link} href="/explore" className="glass-pill">Explore challenges</LiquidGlass>
        </div>
      </div>
    </section>
  );
}
