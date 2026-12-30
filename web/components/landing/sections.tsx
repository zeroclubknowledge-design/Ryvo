"use client";

import Image from "next/image";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { LandingPuzzle } from "@/components/landing-puzzle";
import { PieceTray } from "@/components/motion/piece-pit";
import { ECONOMIC_PHASES } from "@/lib/economics";
import { Dotted } from "./dotted";
import { useNear } from "./hooks";
import { Arrow, Focus, StageHeading, Tag } from "./parts";

const PHANTOM_DOWNLOAD = "https://phantom.com/download";

const ART = [["Scribble Motion", 1], ["Bloom Dance", 2], ["Surreal Wall", 3], ["Joyride", 4], ["Pop Portrait", 5], ["Desert Skate", 6]] as const;

/** Artwork passing by. The list is there twice and slides one copy's width, so the loop can't be seen. */
export function ArtStrip() {
  const [ref, near] = useNear<HTMLDivElement>("0px");
  return (
    <Focus className="rs-strip">
      <Tag>Any style. Made to be played.</Tag>
      <div ref={ref} className="rs-strip-window"><div className={near ? "is-moving" : ""}>
        {[0, 1].map((copy) => <ul key={copy} aria-hidden={copy === 1}>{ART.map(([title, n]) => <li key={n}><Image src={`/hero-art/art-${n}.webp`} alt={copy ? "" : title} fill sizes="170px" draggable={false} /></li>)}</ul>)}
      </div></div>
    </Focus>
  );
}

const TOOLS = [
  { what: "boards", title: "Personal boards", copy: "Every player builds their own copy of the artwork, one numbered piece at a time." },
  { what: "marketplace", title: "Piece market", copy: "Each competition has its own market for listing duplicates and finding missing pieces." },
  { what: "piece", title: "Universal Piece", copy: "Fills any missing spot on a board. New players start with one, and five qualifying referrals earn another." },
  { what: "mark", title: "One to three artworks", copy: "Launch a single picture or up to three. The first players to finish any one of them win." },
  { what: "wallet", title: "RYVO Wallet", copy: "Your r/ balance, your USDC earnings and your connected Solana wallet, side by side." },
  { what: "trophy", title: "Winner slots", copy: "You set how many finishers share the winners pool. Slots fill in the order boards are completed." },
];

export function Toolkit() {
  return (
    <section className="rs-section" id="features" aria-labelledby="rs-tools">
      <div className="rs-wrap">
        <StageHeading title="Everything a round needs" id="rs-tools" />
        <div className="rs-tools">
          <div aria-hidden="true" className="rs-drift">{TOOLS.map(({ what }) => <div key={what}><Dotted what={what} /></div>)}</div>
          <dl>{TOOLS.map(({ title, copy }) => <div key={title}><dt><Focus>{title}</Focus></dt><dd><Focus>{copy}</Focus></dd></div>)}</dl>
        </div>
      </div>
    </section>
  );
}

export function TryBoard() {
  return <section className="rs-section is-tight"><div className="rs-wrap"><Focus className="rs-panel rs-try"><LandingPuzzle /></Focus></div></section>;
}

function Moving({ children, art }: { children: ReactNode; art: number }) {
  const [ref, near] = useNear<HTMLDivElement>("0px");
  return <div ref={ref} className={`rs-media ${near ? "is-playing" : ""}`} aria-hidden="true"><Image src={`/hero-art/art-${art}.webp`} alt="" fill sizes="(max-width: 767px) 100vw, 400px" />{children}</div>;
}

const STORIES = [
  { tag: "Draw / Place / Repeat", title: "Art they can play", copy: "Each draw reveals another part of your picture. Finishing it is the whole point.", href: "/how-it-works", link: "How it works", art: 2,
    media: <div className="rs-tiles">{Array.from({ length: 12 }, (_, i) => <i key={i} style={{ animationDelay: `${((i * 5) % 12) * -0.75}s` }} />)}</div> },
  { tag: "List / Offer / Trade", title: "A market for every piece", copy: "Two of one, none of another? Players sort it out between themselves, inside your competition.", href: "/discover", link: "See the boards", art: 4,
    media: <div className="rs-listings">{[["Piece 04", "Duplicate"], ["Piece 07", "Wanted"], ["Piece 11", "Last copy"]].map(([name, note], i) => <p key={name} style={{ animationDelay: `${i * 0.35}s` }}><b>{name}</b><span>{note}</span></p>)}</div> },
  { tag: "Share / Join / Earn", title: "Bring your squad", copy: "Earn 50% of eligible referred entries while RYVO has up to 1,000 players. The rate steps down as we grow.", href: "/referrals", link: "See referral rewards", art: 6,
    media: <div className="rs-squad"><span /><span /><span /><b>+ $5.00<small>from a $10 entry</small></b></div> },
];

export function Stories() {
  return (
    <section className="rs-section" aria-labelledby="rs-stories">
      <div className="rs-wrap">
        <StageHeading center title="What happens in a round" id="rs-stories" />
        <div className="rs-stories">
          {STORIES.map((story, i) => (
            <Focus key={story.title} wait={i * 110}><article><Link href={story.href}>
              <Moving art={story.art}>{story.media}</Moving>
              <Tag>{story.tag}</Tag><h3>{story.title}</h3><p>{story.copy}</p><span className="rs-link">{story.link} <Arrow /></span>
            </Link></article></Focus>
          ))}
        </div>
      </div>
    </section>
  );
}

/** The wide frame. It opens to full width as it is scrolled to (`data-grow`). */
export function HandsFrame() {
  return (
    <section className="rs-frame-section" aria-labelledby="rs-hands">
      <div data-grow="" className="rs-frame">
        <h2 id="rs-hands">Every piece belongs to a real artwork</h2>
        <p>Pick one up. Throw it. Then go and collect the rest.</p>
        <Link className="rs-button is-light" href="/explore">Explore challenges</Link>
        <PieceTray />
      </div>
    </section>
  );
}

const PARTS = [["referrals", "Referrer"], ["winners", "Winners pool"], ["creator", "Creator"], ["ryvo", "RYVO"]] as const;

export function EntrySplit() {
  const [phase, setPhase] = useState(0);
  const now = ECONOMIC_PHASES[phase];
  return (
    <section className="rs-section" aria-labelledby="rs-split">
      <div className="rs-wrap rs-two">
        <div>
          <StageHeading title="Where every entry goes" copy="The creator share stays at 10% in every phase. The other shares move as RYVO grows, and the phase is set when a payment is confirmed." id="rs-split" />
          <Focus><p className="rs-small">With no eligible referrer, that share goes to RYVO. Launch fees are separate, and settled payments keep the split they were made under.</p></Focus>
        </div>
        <Focus className="rs-panel rs-split">
          <div role="group" aria-label="RYVO’s size" className="rs-phases">{ECONOMIC_PHASES.map((item, i) => <button key={item.phase} type="button" aria-pressed={i === phase} aria-label={`Phase ${item.phase}: ${item.label}`} onClick={() => setPhase(i)}>{item.phase}</button>)}</div>
          <p className="rs-phase-name">Phase {now.phase}<span>{now.label}</span></p>
          <div className="rs-split-bar" aria-hidden="true">{PARTS.map(([key]) => <i key={key} className={`is-${key}`} style={{ flexGrow: now[key] }} />)}</div>
          <dl aria-live="polite">{PARTS.map(([key, name]) => <div key={key}><dt><i className={`is-${key}`} aria-hidden="true" />{name}</dt><dd>{now[key]}%<small>${(now[key] / 10).toFixed(2)} of a $10 entry</small></dd></div>)}</dl>
        </Focus>
      </div>
    </section>
  );
}

const WALLET = [
  ["Install Phantom", "On iPhone, Android or as a browser extension."],
  ["Add USDC", "Buy it in the app with a card or receive it from another wallet. Keep a little SOL for network fees."],
  ["Connect to RYVO", "Tap Connect in RYVO and approve in Phantom. RYVO never sees your keys or recovery phrase."],
];

export function WalletSection() {
  return (
    <section className="rs-section is-tight" id="solana" aria-labelledby="rs-wallet">
      <div className="rs-wrap rs-two">
        <div>
          <StageHeading title="No payment moves without you" copy="RYVO runs on Solana, where network fees are a fraction of a cent. You approve every payment yourself, and creator earnings are recorded in USDC, a digital dollar." id="rs-wallet" />
          <Focus><p className="rs-small">New to crypto? Choose Bank transfer at checkout and pay an approved merchant in your own currency.</p></Focus>
        </div>
        <Focus className="rs-panel rs-wallet">
          <div className="rs-wallet-top"><PhantomMark /><p>Phantom<span>The wallet we recommend</span></p></div>
          <ol>{WALLET.map(([title, copy], i) => <li key={title}><span aria-hidden="true">{i + 1}</span><div><b>{title}</b><p>{copy}</p></div></li>)}</ol>
          <a className="rs-button is-quiet" href={PHANTOM_DOWNLOAD} target="_blank" rel="noopener noreferrer">Get Phantom</a>
        </Focus>
      </div>
    </section>
  );
}

/** Phantom's ghost mark, for recommending it by name. */
function PhantomMark() {
  return (
    <svg viewBox="0 0 128 128" width={46} height={46} aria-hidden="true">
      <rect width="128" height="128" rx="26" fill="#ab9ff2" />
      <path fill="#fffdf8" d="M26 86c0-31 18-52 42-52 22 0 36 17 36 38 0 16-11 26-25 26-7 0-11-5-17-5-8 0-12 8-22 8-8 0-14-5-14-15z" />
      <ellipse cx="66" cy="64" rx="5.5" ry="9" fill="#3c315b" /><ellipse cx="85" cy="64" rx="5.5" ry="9" fill="#3c315b" />
    </svg>
  );
}

const FAQS = [
  ["How do I earn from my artwork?", "Upload your own artwork, set up a competition and pay its launch fee. Registration opens immediately so you can share it with your community. Creators receive a 10% marketing share of confirmed paid entries, recorded in USDC. Your earnings depend on paid registrations; competition refund rules still apply."],
  ["What does it cost to launch?", "Your launch fee depends on the competition settings, including player capacity, winner slots and pieces in play. Review the exact fee before paying. Launch fees are separate from player entry payments."],
  ["Do I need to know crypto?", "No. Pay with USDC from a wallet like Phantom, or choose Bank transfer at checkout and pay an approved RYVO merchant in your own currency. RYVO shows every amount in dollars."],
  ["When does a competition start?", "A paid creator launch opens registration immediately. Play begins when that competition fills its own player capacity, and the round lasts one month. Piece purchases and trading stay locked until registration fills."],
  ["How do I win, and how much?", "Be among the first players to complete a board within the month. The winners pool receives 30% of entry payments while RYVO has up to 10,000 registered players, and 40% from 10,001 players onward. Winner slots determine how many players share that pool, not the allocation percentage. Check each challenge’s pool and rules before joining."],
  ["How are prizes paid?", "Eligible earnings are recorded in USDC. On P2P, choose a merchant, sell from your earnings or wallet, and receive a bank payment. RYVO holds the asset until you confirm receipt; wallet deliveries and refunds are sent through the treasury payout queue."],
];

export function Faq() {
  const [open, setOpen] = useState<number | null>(null);
  return (
    <section className="rs-section" id="faq" aria-labelledby="rs-faq">
      <div className="rs-wrap rs-two is-top">
        <StageHeading title="Everything you’re wondering about RYVO" id="rs-faq" />
        <div className="rs-faq">
          {FAQS.map(([question, answer], i) => {
            const on = open === i;
            return (
              <Focus key={question} wait={i * 60}><div>
                <h3><button type="button" aria-expanded={on} aria-controls={`rs-faq-${i}`} onClick={() => setOpen(on ? null : i)}>{question}<span aria-hidden="true" className={`rs-plus ${on ? "is-open" : ""}`} /></button></h3>
                <div id={`rs-faq-${i}`} inert={!on} className={`rs-fold ${on ? "is-open" : ""}`}><div><p>{answer}</p></div></div>
              </div></Focus>
            );
          })}
        </div>
      </div>
    </section>
  );
}

