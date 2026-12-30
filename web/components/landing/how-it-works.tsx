"use client";

import Image from "next/image";
import type { CSSProperties, ReactNode } from "react";
import { entrySplit } from "@/lib/economics";
import { useAutoStep } from "./hooks";
import { CountUp, Focus, StageHeading, StageIcon, Tag } from "./parts";

const EVERY = 6500;
const after = (seconds: number) => ({ animationDelay: `${seconds}s` }) as CSSProperties;

/* One example round runs through every scene, split by RYVO's real phase 1 rates. */
const EXAMPLE = { entry: 10, players: 20, pieces: 12, winners: 2 };
const RATES = entrySplit(1), TAKEN = EXAMPLE.entry * EXAMPLE.players;
const SHARE = (TAKEN * RATES.creator) / 100, POOL = (TAKEN * RATES.winners) / 100;
const dollars = (n: number) => `$${n.toFixed(2)}`;

const STEPS = [
  { title: "Upload your artwork", copy: "Start with your own art. Choose 10 to 50 pieces, and RYVO cuts it into a board your community can collect." },
  { title: "Set the challenge", copy: "Pick the entry price, the player count and the winner slots. See the exact launch fee, pay it, and registration opens at once." },
  { title: "Players race to finish", copy: "Play starts when your round fills. Players draw pieces, trade their duplicates and have one month to complete a board." },
  { title: "Earn as they join", copy: "You receive 10% of every confirmed paid entry, recorded in USDC in your RYVO Wallet." },
];

/** The example artwork, cut 4 × 3. */
function Pieces({ mode }: { mode: "cut" | "board" }) {
  return (
    <div className={`rs-pieces is-${mode}`}>
      {Array.from({ length: 12 }, (_, i) => {
        const col = i % 4, row = Math.floor(i / 4), order = (i * 5) % 12;
        return <span key={i} className={mode === "board" && i === 6 ? "is-missing" : ""} style={{ backgroundPosition: `${(col / 3) * 100}% ${(row / 2) * 100}%`, "--dx": `${(col - 1.5) * 5}px`, "--dy": `${(row - 1) * 5}px`, animationDelay: `${mode === "board" ? 0.3 + order * 0.22 : 1}s` } as CSSProperties} />;
      })}
    </div>
  );
}

function Row({ icon, children, end, wait }: { icon?: string; children: ReactNode; end?: ReactNode; wait: number }) {
  return <div className="rs-row" style={after(wait)}>{icon && <StageIcon name={icon} />}<b>{children}</b>{end && <span>{end}</span>}</div>;
}

const Cut = () => (
  <div className="rs-window">
    <div className="rs-window-top"><b>New competition</b><span>The Other Side</span></div>
    <Pieces mode="cut" />
    <Row icon="check" wait={0.5} end="Your own work">Artwork uploaded</Row>
    <Row icon="check" wait={1.7} end={`${EXAMPLE.pieces} pieces`}>Cut into a board</Row>
  </div>
);

const Settings = () => (
  <div className="rs-window">
    <div className="rs-window-top"><b className="rs-chip"><i className="rs-live" />Registration open</b><span>Example</span></div>
    <dl className="rs-settings">
      {[["Entry", `$${EXAMPLE.entry}`], ["Players", EXAMPLE.players], ["Pieces", EXAMPLE.pieces], ["Winner slots", EXAMPLE.winners]].map(([name, value], i) => <div key={name} className="rs-row" style={after(0.2 + i * 0.25)}><dt>{name}</dt><dd>{value}</dd></div>)}
    </dl>
    <div className="rs-seats">{Array.from({ length: EXAMPLE.players }, (_, i) => <i key={i} style={after(1.4 + i * 0.16)} />)}</div>
    <Row icon="trophy" wait={4.4} end={dollars(POOL)}>Winners pool when full</Row>
  </div>
);

const Board = () => (
  <div className="rs-window">
    <div className="rs-window-top"><b>Your board</b><span>11 / 12</span></div>
    <Pieces mode="board" />
    <Row icon="swap" wait={2.6} end="Listed for r/">Duplicate piece 04</Row>
    <Row icon="search" wait={3.4} end="In the market">Piece 07 found</Row>
  </div>
);

const Earnings = ({ on }: { on: boolean }) => (
  <div className="rs-window">
    <div className="rs-window-top"><b className="rs-window-brand"><Image src="/ryvo-logo-mark.png" alt="" width={17} height={18} />RYVO Wallet</b><span>Example</span></div>
    <p className="rs-balance-label">Creator earnings</p>
    <p className="rs-balance"><CountUp value={SHARE} on={on} format={dollars} /><small>USDC</small></p>
    <svg className="rs-chart" viewBox="0 0 300 70" preserveAspectRatio="none"><path d="M0 64H34V58H70V50H96V44H140V34H172V28H214V18H246V12H280V6H300" /></svg>
    <Row icon="profile" wait={1} end={`+ ${dollars((EXAMPLE.entry * RATES.creator) / 100)}`}>Player 19 joined</Row>
    <Row icon="profile" wait={1.7} end={`+ ${dollars((EXAMPLE.entry * RATES.creator) / 100)}`}>Player 20 joined</Row>
  </div>
);

const SCENES: ((on: boolean) => ReactNode)[] = [() => <Cut />, () => <Settings />, () => <Board />, (on) => <Earnings on={on} />];

/** Numbered steps beside a panel that acts each one out. Plays by itself until someone picks a step. */
export function HowItWorks() {
  const { ref, near, step, playing, choose } = useAutoStep<HTMLDivElement>(STEPS.length, EVERY);
  return (
    <section className="rs-section is-first" id="how-to-start" aria-labelledby="rs-how">
      <div className="rs-wrap">
        <StageHeading center tag="How it works" title="Your art becomes the game" id="rs-how" />
        <div ref={ref} className="rs-steps">
          <Focus><ol>
            {STEPS.map((item, i) => {
              const on = i === step;
              return (
                <li key={item.title} className={on ? "is-on" : ""}>
                  {i < STEPS.length - 1 && <span aria-hidden="true" className="rs-step-line">{on && playing && <i style={{ animationDuration: `${EVERY}ms` }} />}</span>}
                  <span aria-hidden="true" className="rs-step-number">{i + 1}</span>
                  <div>
                    <button type="button" aria-expanded={on} onClick={() => choose(i)}>{item.title}</button>
                    <div aria-hidden={!on} className={`rs-fold ${on ? "is-open" : ""}`}><div><p>{item.copy}</p></div></div>
                  </div>
                </li>
              );
            })}
          </ol></Focus>
          <Focus><div aria-hidden="true" className="rs-panel rs-stage">
            {SCENES.map((scene, i) => { const on = i === step && near; return <div key={i} className={`rs-scene ${i === step ? "is-on" : ""} ${on ? "is-playing" : ""}`}>{scene(on)}</div>; })}
          </div></Focus>
        </div>
        <Tag className="rs-step-count">Step 0{step + 1} / 0{STEPS.length}</Tag>
      </div>
    </section>
  );
}
