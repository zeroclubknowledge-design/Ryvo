import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";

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
      <li>Paid in USDC</li>
      <li>From $2</li>
    </ul>
  );
}

/** Four numbers a first-time visitor wants before anything else. */
export function AtAGlance() {
  const facts = [
    ["$2–$20", "to enter a challenge"],
    ["1,000 r/", "RYVO Credit for every $1"],
    ["1 month", "to complete your board"],
    ["< 1¢", "network fee per payment"],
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
    { glyph: glyphs.dollar, title: "Pay in digital dollars", text: "Entries and prizes use USDC. USDC is designed to track the US dollar. Wallet payments run on Solana." },
    { glyph: glyphs.bolt, title: "Done in seconds", text: "Payments confirm on Solana in a few seconds, any time of day. No bank queues, no waiting." },
    { glyph: glyphs.coin, title: "Fees under a cent", text: "Each payment costs a fraction of a cent in network fees, paid in a tiny amount of SOL." },
    { glyph: glyphs.key, title: "Your wallet, your money", text: "You approve every payment in your own wallet. Ryvo never sees your keys or recovery phrase." },
  ];
  return (
    <section className="lx-section lx-solana" id="solana" aria-labelledby="lx-solana-title">
      <div className="lx-solana-copy">
        <p className="lx-kicker"><i className="lx-sol-dot" aria-hidden="true" />POWERED BY SOLANA</p>
        <h2 id="lx-solana-title">REAL MONEY.<br />REAL FAST. YOURS.</h2>
        <p className="lx-lede">Ryvo runs on Solana, a fast public network for payments. You play with dollars you hold in your own wallet — and every payment is recorded publicly, so anyone can check it.</p>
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
    ["01", "Get a wallet", "Install Phantom, then tap Connect on Ryvo and approve it in Phantom to link your wallet. Add a few dollars of USDC and you’re ready — about two minutes."],
    ["02", "Pick a challenge", "Choose an artwork and pay its $2, $5, $10 or $20 entry. You get RYVO Credit straight away — 1,000 r/ for every $1."],
    ["03", "Collect and trade", "When every place fills, the race begins. Draw random pieces with your credit and swap extras with other players."],
    ["04", "Finish first, win", "Complete your board within the month to claim a winner slot and a share of the prize pool."],
  ];
  return (
    <section className="lx-section lx-steps" id="how-to-start" aria-labelledby="lx-steps-title">
      <div className="ryvo-section-title">
        <h2 id="lx-steps-title">FOUR STEPS.<br />ONE COMPLETE BOARD.</h2>
        <p>No experience with crypto needed. If you can use a payment app, you can play Ryvo.</p>
      </div>
      <ol className="lx-step-list">
        {steps.map(([n, title, text]) => (
          <li key={n}><span>{n}</span><h3>{title}</h3><p>{text}</p></li>
        ))}
      </ol>
      <LandingPuzzle />
      <div className="lx-steps-cta">
        <Link className="primary" href="/explore">Find a challenge <Icon name="arrow" size={18} /></Link>
        <a className="lx-ghost" href={PHANTOM_DOWNLOAD} target="_blank" rel="noopener noreferrer">Get Phantom</a>
      </div>
    </section>
  );
}

export function LandingFaq() {
  const faqs: [string, ReactNode][] = [
    ["Do I need to know crypto?", "No. Pay with USDC from a wallet like Phantom, or choose Bank transfer at checkout and pay an approved Ryvo merchant in your own currency. Ryvo shows every amount in dollars."],
    ["What is USDC?", "USDC is a digital asset designed to track the US dollar. Ryvo uses USDC on Solana for entries and eligible earnings. You approve wallet transactions in Phantom."],
    ["What is RYVO Credit?", "The in-game credit you use to draw pieces and buy from other players. Every paid entry issues 1,000 r/ per $1. You can also buy or sell RYVO Credit through participating P2P merchants. Credit is an in-app balance, separate from RYVO Token."],
    ["How do I win, and how much?", "Be among the first players to complete the board within the month. The winners pool receives 30% of entry payments while Ryvo has up to 10,000 registered players, and 40% from 10,001 players onward. Winner slots determine how many players share that pool, not the allocation percentage. Check each challenge’s pool and rules before joining."],
    ["How are prizes paid?", "Eligible earnings are recorded in USDC. On P2P, choose a merchant, sell from your earnings or wallet, and receive a bank payment. Ryvo holds the asset until you confirm receipt; wallet deliveries and refunds are sent through the treasury payout queue."],
    ["What does it cost to create a challenge?", "A one-off launch fee set by the size of your game — from about $1 for a small one. The creator marketing fee is 10% of each confirmed entry, credited to the creator’s USDC earnings. The launch fee is separate."],
    ["How do referral rewards change as Ryvo grows?", "Referrals receive 50% of the full entry payment at 1–1,000 platform players, 40% at 1,001–10,000, 30% at 10,001–100,000, 20% at 100,001–1,000,000, then 10%. The phase at confirmed payment determines the rate. Without an eligible referrer, that allocation goes to RYVO."],
    ["Can I buy and sell on P2P?", "Yes. Select Buy or Sell, choose USDC, SOL or RYVO Credit, then compare approved merchants’ prices, limits and payment instructions. Offers depend on merchant availability. USDC and SOL go to your connected wallet; RYVO Credit goes to your in-app balance. Bank transfers are verified manually."],
    ["Can I follow other players?", "Open Find players from your profile, visit a player and tap Follow. Their confirmed competition joins and launches appear in your in-app notifications. Following does not expose their email, bank details or wallet balances."],
    ["When does a competition start?", "A paid creator launch opens registration immediately. Play begins when that competition fills its own player capacity, and the round lasts one month. Piece purchases and trading stay locked until registration fills."],
    ["Can I instantly swap RYVO Credit to USDC?", "Instant Swap is not available. Use a participating P2P merchant to buy or sell credit at their published price. RYVO Token is separate and remains pre-launch."],
    ["Is my money safe?", "You keep your own wallet and approve every payment yourself. Ryvo never asks for your recovery phrase — anyone who does is a scammer."],
  ];
  return (
    <section className="lx-section lx-faq" id="faq" aria-labelledby="lx-faq-title">
      <div className="ryvo-section-title"><h2 id="lx-faq-title">GOOD<br />QUESTIONS.</h2></div>
      <div className="lx-faq-list">
        {faqs.map(([q, a], i) => (
          <details key={q} className="glow-card" style={{ "--faq-i": i } as CSSProperties}>
            <summary>{q}<span aria-hidden="true" /></summary>
            <p>{a}</p>
          </details>
        ))}
      </div>
    </section>
  );
}
