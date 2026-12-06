import Link from "next/link";
import type { ReactNode } from "react";

import { Icon } from "@/components/collection-art";
import { LandingPuzzle } from "@/components/landing-puzzle";

/* Landing sections that explain money, wallets and Solana in plain words.
   Solana is named and linked without its logo. The recommended wallet,
   Phantom, is shown in its own lavender with its ghost mark (nominative use:
   Ryvo recommends Phantom and links to its official download, without
   claiming any affiliation). */

const PHANTOM_DOWNLOAD = "https://phantom.com/download";

/** Phantom’s ghost mark, drawn for the recommendation card. */
export function PhantomMark({ size = 54 }: { size?: number }) {
  return (
    <svg viewBox="0 0 128 128" width={size} height={size} aria-hidden="true" focusable="false">
      <rect width="128" height="128" rx="30" fill="#ab9ff2" />
      <path fill="#fffdf8" d="M26 86c0-31 18-52 42-52 22 0 36 17 36 38 0 16-11 26-25 26-7 0-11-5-17-5-8 0-12 8-22 8-8 0-14-5-14-15z" />
      <ellipse cx="66" cy="64" rx="5.5" ry="9" fill="#3c315b" />
      <ellipse cx="85" cy="64" rx="5.5" ry="9" fill="#3c315b" />
    </svg>
  );
}

const stroke = { fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" } as const;
const Glyph = ({ children }: { children: ReactNode }) => <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">{children}</svg>;
const glyphs = {
  dollar: <Glyph><circle {...stroke} cx="12" cy="12" r="9" /><path {...stroke} d="M14.5 9.2c-.4-1-1.4-1.6-2.5-1.6-1.5 0-2.6.8-2.6 2 0 2.8 5.3 1.4 5.3 4.4 0 1.2-1.2 2.1-2.7 2.1-1.2 0-2.3-.6-2.7-1.7M12 6v1.6M12 16.1v1.9" /></Glyph>,
  bolt: <Glyph><path {...stroke} d="M13 3 5 13.5h6L10 21l8-10.5h-6L13 3Z" /></Glyph>,
  coin: <Glyph><ellipse {...stroke} cx="12" cy="7" rx="7" ry="3" /><path {...stroke} d="M5 7v5c0 1.7 3.1 3 7 3s7-1.3 7-3V7M5 12v5c0 1.7 3.1 3 7 3s7-1.3 7-3v-5" /></Glyph>,
  key: <Glyph><circle {...stroke} cx="8" cy="15" r="4" /><path {...stroke} d="m11 12 8-8m-3 3 2 2m-4 0 1.5 1.5" /></Glyph>,
  wallet: <Glyph><path {...stroke} d="M4 7.5A2.5 2.5 0 0 1 6.5 5H17v3" /><rect {...stroke} x="4" y="8" width="16" height="11" rx="2.5" /><circle cx="16" cy="13.5" r="1.3" fill="currentColor" /></Glyph>,
};

/** Three quiet facts under the hero buttons. */
export function TrustRow() {
  return (
    <ul className="lx-trust" aria-label="Why Ryvo">
      <li><i className="lx-sol-dot" aria-hidden="true" />Built on Solana</li>
      <li>USDC creator earnings</li>
      <li>10% creator share</li>
    </ul>
  );
}

/** Four numbers a first-time visitor wants before anything else. */
export function AtAGlance() {
  const facts = [
    ["10%", "creator share of confirmed paid entries"],
    ["USDC", "the currency of your creator earnings"],
    ["10–50", "pieces from your original artwork"],
    ["1 month", "to play once registration fills"],
  ];
  return (
    <section className="lx-glance" aria-label="Ryvo at a glance">
      {facts.map(([value, label]) => (
        <div key={label}><b>{value}</b><span>{label}</span></div>
      ))}
    </section>
  );
}

export function SolanaSection() {
  const points = [
    { glyph: glyphs.dollar, title: "Earn in digital dollars", text: "Your creator share is recorded in USDC, a digital asset designed to track the US dollar. Follow your earnings in your Ryvo Wallet." },
    { glyph: glyphs.bolt, title: "Bring your community", text: "Share your competition as soon as registration opens. Players join your challenge, collect your artwork and race for its prize pool." },
    { glyph: glyphs.coin, title: "Fees under a cent", text: "Each payment costs a fraction of a cent in network fees, paid in a tiny amount of SOL." },
    { glyph: glyphs.key, title: "Your wallet, your money", text: "You approve every payment in your own wallet. Ryvo never sees your keys or recovery phrase." },
  ];
  return (
    <section className="lx-section lx-solana" id="solana" aria-labelledby="lx-solana-title">
      <div className="lx-solana-copy">
        <p className="lx-kicker"><i className="lx-sol-dot" aria-hidden="true" />POWERED BY SOLANA</p>
        <h2 id="lx-solana-title">YOUR CREATIVITY.<br />EARNINGS YOU CAN USE.</h2>
        <p className="lx-lede">Ryvo runs on Solana, a fast public network for payments. Launch with USDC from your wallet, or choose a participating merchant at checkout for a bank transfer. Your creator earnings stay easy to track in Ryvo.</p>
        <div className="lx-points">
          {points.map((p) => (
            <article key={p.title}>
              <span className="lx-point-icon">{p.glyph}</span>
              <div><h3>{p.title}</h3><p>{p.text}</p></div>
            </article>
          ))}
        </div>
      </div>
      <WalletCard />
    </section>
  );
}

/** Recommends Phantom with its official download page, plus three set-up steps. */
function WalletCard() {
  return (
    <aside className="lx-wallet" aria-labelledby="lx-wallet-title">
      <div className="lx-wallet-head">
        <span className="lx-wallet-icon"><PhantomMark /></span>
        <div>
          <p className="lx-kicker">RECOMMENDED WALLET</p>
          <h3 id="lx-wallet-title">Phantom</h3>
        </div>
      </div>
      <p className="lx-wallet-copy">A free Solana wallet for your phone or browser. It holds your USDC and connects to Ryvo in one tap.</p>
      <ol className="lx-wallet-steps">
        <li><b>Install Phantom</b><span>On iPhone, Android or as a browser extension.</span></li>
        <li><b>Add USDC</b><span>Buy it in the app with a card, or receive it from another wallet. Keep a little SOL for fees.</span></li>
        <li><b>Connect to Ryvo</b><span>Open Ryvo, tap Connect and approve in Phantom.</span></li>
      </ol>
      <a className="lx-wallet-cta" href={PHANTOM_DOWNLOAD} target="_blank" rel="noopener noreferrer">
        Get Phantom
      </a>
      <small>Opens phantom.com. Ryvo merchants and payouts use Phantom.</small>
    </aside>
  );
}

export function StartSteps() {
  const steps = [
    ["01", "Upload your artwork", "Start with your own art and a cover image. Choose 10–50 pieces and give your competition a name your community will remember."],
    ["02", "Set your challenge", "Choose the entry price, player capacity and winner slots. Review the launch fee and pay to open registration immediately."],
    ["03", "Bring your community", "Share your competition link. Each confirmed paid entry contributes to your 10% creator share. Play opens when your player capacity fills."],
    ["04", "Earn as players join", "Track your creator earnings in USDC. Players collect, trade and compete for the winners pool during the one-month round."],
  ];
  return (
    <section className="lx-section lx-steps" id="how-to-start" aria-labelledby="lx-steps-title">
      <div className="ryvo-section-title">
        <h2 id="lx-steps-title">FROM YOUR STUDIO.<br />TO THEIR NEXT CHALLENGE.</h2>
        <p>You make the artwork. Ryvo gives you the competition, player boards and a marketplace for its pieces.</p>
      </div>
      <ol className="lx-step-list">
        {steps.map(([n, title, text]) => (
          <li key={n}><span>{n}</span><h3>{title}</h3><p>{text}</p></li>
        ))}
      </ol>
      <LandingPuzzle />
      <div className="lx-steps-cta">
        <Link className="primary" href="/create">Create a competition <Icon name="arrow" size={18} /></Link>
        <a className="lx-ghost" href={PHANTOM_DOWNLOAD} target="_blank" rel="noopener noreferrer">Get Phantom</a>
      </div>
    </section>
  );
}

export function LandingFaq() {
  const faqs: [string, ReactNode][] = [
    ["How do I earn from my artwork?", "Upload your own artwork, set up a competition and pay its launch fee. Registration opens immediately so you can share it with your community. Creators receive a 10% marketing share of confirmed paid entries, recorded in USDC. Your earnings depend on paid registrations; competition refund rules still apply."],
    ["What does it cost to launch?", "Your launch fee depends on the competition settings, including player capacity, winner slots and pieces in play. Review the exact fee before paying. Launch fees are separate from player entry payments."],
    ["Can I earn SOL or $RYVO?", "Creator revenue is recorded in USDC. Participating P2P merchants publish offers for SOL, USDC and RYVO Credit, with their own prices and limits. $RYVO is a separate pre-launch token reward for qualifying completed boards and other eligible rewards. It is not a cash payment or a currently tradable token."],
    ["Do I need to know crypto?", "No. Pay with USDC from a wallet like Phantom, or choose Bank transfer at checkout and pay an approved Ryvo merchant in your own currency. Ryvo shows every amount in dollars."],
    ["When does a competition start?", "A paid creator launch opens registration immediately. Play begins when that competition fills its own player capacity, and the round lasts one month. Piece purchases and trading stay locked until registration fills."],
    ["How do I win, and how much?", "Be among the first players to complete the board within the month. The winners pool receives 30% of entry payments while Ryvo has up to 10,000 registered players, and 40% from 10,001 players onward. Winner slots determine how many players share that pool, not the allocation percentage. Check each challenge’s pool and rules before joining."],
    ["What is a Universal Piece?", "A wild card that fills any one missing spot on your board. You get one when you join, one for every 5 qualifying referrals, and one for every 2 pieces on a board you didn’t finish when a round ends. Use it on a board, sell it to other players for RYVO Credit, or turn 10 into 1 RYVO Token. Universal Pieces are never exchanged for cash."],
    ["What is RYVO Credit?", "The in-game credit you use to draw pieces and buy from other players. Every paid entry issues 1,000 r/ per $1. You can also buy or sell RYVO Credit through participating P2P merchants. Credit is an in-app balance, separate from RYVO Token."],
    ["How are prizes paid?", "Eligible earnings are recorded in USDC. On P2P, choose a merchant, sell from your earnings or wallet, and receive a bank payment. Ryvo holds the asset until you confirm receipt; wallet deliveries and refunds are sent through the treasury payout queue."],
    ["Is my money safe?", "You keep your own wallet and approve every payment yourself. Ryvo never asks for your recovery phrase — anyone who does is a scammer."],
  ];
  return (
    <section className="lx-section lx-faq" id="faq" aria-labelledby="lx-faq-title">
      <div className="ryvo-section-title"><h2 id="lx-faq-title">GOOD<br />QUESTIONS.</h2></div>
      <div className="lx-faq-list">
        {faqs.map(([q, a]) => (
          <details key={q} className="faq-glow">
            <summary>{q}<span aria-hidden="true" /></summary>
            <p>{a}</p>
          </details>
        ))}
      </div>
    </section>
  );
}
