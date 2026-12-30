"use client";

import { useRef } from "react";
import { useSmoothScroll } from "@/components/motion/landing-motion";
import { Audiences } from "./audiences";
import { Close, StageFooter } from "./close";
import { Entrance } from "./entrance";
import { StageHeader } from "./header";
import { useFocusReveal, useGrowingFrame } from "./hooks";
import { HowItWorks } from "./how-it-works";
import { ArtStrip, EntrySplit, Faq, HandsFrame, Stories, Toolkit, TryBoard, WalletSection } from "./sections";

export function LandingPage() {
  const logoSlot = useRef<HTMLAnchorElement>(null);
  useSmoothScroll();
  useFocusReveal();
  useGrowingFrame();
  return (
    <div className="rs">
      <StageHeader logoSlot={logoSlot} />
      <main>
        <Entrance logoSlot={logoSlot} />
        <HowItWorks />
        <ArtStrip />
        <Audiences />
        <Toolkit />
        <TryBoard />
        <Stories />
        <HandsFrame />
        <EntrySplit />
        <WalletSection />
        <Faq />
        <Close />
      </main>
      <StageFooter />
    </div>
  );
}
