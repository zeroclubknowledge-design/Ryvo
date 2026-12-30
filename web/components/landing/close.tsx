"use client";

import dynamic from "next/dynamic";
import Image from "next/image";
import Link from "next/link";
import { Component, useState, type ReactNode } from "react";
import { useCreatorHref } from "@/lib/session-hint";
import { Dotted } from "./dotted";
import { useCalm, useNear } from "./hooks";
import { Focus, FocusText } from "./parts";

const MarkScene = dynamic(() => import("./mark-scene"), { ssr: false, loading: () => null });

/** No WebGL, or the scene failed to download: the flat logo stays. */
class KeepLogo extends Component<{ children: ReactNode; onFail: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch() { this.props.onFail(); }
  render() { return this.state.failed ? null : this.props.children; }
}

function Mark() {
  const [ref, near] = useNear<HTMLDivElement>("120px");
  const calm = useCalm(), [ready, setReady] = useState(false);
  return (
    <div ref={ref} className={`rs-mark ${ready && near && !calm ? "is-ready" : ""}`} aria-hidden="true">
      <Image src="/ryvo-logo-mark.png" alt="" width={120} height={130} />
      {near && !calm && <div><KeepLogo onFail={() => setReady(false)}><MarkScene active={near} onReady={() => setReady(true)} /></KeepLogo></div>}
    </div>
  );
}

export function Close() {
  return (
    <section className="rs-close" aria-labelledby="rs-close">
      <div className="rs-wrap">
        <Mark />
        <h2 id="rs-close"><FocusText text="You made it. Now let them play." /></h2>
        <Focus wait={150}><p>Your art, your community and your share of every paid entry, in one round.</p></Focus>
        <Focus wait={250} className="rs-actions"><Link className="rs-button" href={useCreatorHref()}>Start creating</Link><Link className="rs-button is-quiet" href="/explore">Explore challenges</Link></Focus>
      </div>
    </section>
  );
}

const LINKS = [
  ["Play", [["Explore challenges", "/explore"], ["Discover", "/discover"], ["Players", "/players"], ["My boards", "/boards"]]],
  ["Create", [["Start a competition", "/create"], ["Creator earnings", "/how-it-works#creator-earnings"], ["Influencer 20", "/influencers"]]],
  ["Earn", [["RYVO Credit", "/ryvo-credit"], ["RYVO Token", "/ryvo-token"], ["Referral rewards", "/referrals"], ["Become a merchant", "/merchant"]]],
  ["RYVO", [["How it works", "/how-it-works"], ["Questions", "/#faq"], ["Create account", "/signup"], ["Sign in", "/signin"]]],
] as const;

export function StageFooter() {
  return (
    <footer className="rs-footer"><div className="rs-wrap">
      <div className="rs-footer-top">
        <div className="rs-footer-brand"><Image src="/ryvo-logo-mark.png" alt="" width={33} height={36} /><p>Create art. Bring players. Earn.</p></div>
        {LINKS.map(([title, links]) => <nav key={title} aria-label={title}><h3>{title}</h3><ul>{links.map(([name, href]) => <li key={name}><Link className="rs-footer-link" href={href}>{name}</Link></li>)}</ul></nav>)}
      </div>
      <Dotted what="name" />
      <div className="rs-footer-end"><p>© 2026 RYVO</p><p>Built on Solana</p></div>
    </div></footer>
  );
}
