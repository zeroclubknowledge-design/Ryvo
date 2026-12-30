"use client";

import Image from "next/image";
import Link from "next/link";
import { useAutoStep } from "./hooks";
import { Arrow, Focus, StageHeading, StageIcon, Typed } from "./parts";

const AUDIENCES = [
  { name: "Artists", copy: "Give your work a second life as something people play for. You keep 10% of every confirmed paid entry.", link: ["Start a competition", "/create"], path: ["Your artwork", "Registration opens", "Players join", "Round fills", "USDC earned"], say: "My new board is open. Twelve pieces, one month. Come and finish it." },
  { name: "Players", copy: "Join a round, draw your pieces, trade what you don’t need and be among the first to finish the picture.", link: ["Explore challenges", "/explore"], path: ["Join a round", "Draw pieces", "Trade duplicates", "Full board", "Winner slot"], say: "Anyone holding piece 07? I have two of piece 04 to trade." },
  { name: "Friends who invite", copy: "Share your link. When someone you bring pays to enter, you earn a share of their entry in USDC.", link: ["See referral rewards", "/referrals"], path: ["Your link", "A friend joins", "Entry confirmed", "Your share", "Universal Piece"], say: "Join my squad on RYVO before this round fills up." },
  { name: "Merchants", copy: "Set your own rates and trade RYVO Credit, USDC and SOL with players who pay in local currency.", link: ["Become a merchant", "/merchant"], path: ["Apply", "Set your rates", "Player orders", "Payment verified", "Asset released"], say: "Payment received. Releasing your order now." },
] as const;

/** Where each stop sits, in percent. Every audience walks the same shape of path. */
const PLACES = [[17, 70], [37, 34], [56, 66], [70, 26], [82, 58]] as const;

/** A path drawn star by star. Remount it (with a key) to draw it again. */
function Constellation({ steps }: { steps: readonly string[] }) {
  return (
    <>
      <svg aria-hidden="true">
        {PLACES.slice(1).map(([x, y], i) => <line key={i} pathLength={1} x1={`${PLACES[i][0]}%`} y1={`${PLACES[i][1]}%`} x2={`${x}%`} y2={`${y}%`} style={{ animationDelay: `${0.35 + i * 0.45}s` }} />)}
      </svg>
      <ol>{steps.map((label, i) => <li key={label} style={{ left: `${PLACES[i][0]}%`, top: `${PLACES[i][1]}%`, animationDelay: `${0.1 + i * 0.45}s` }}><i aria-hidden="true" /><span>{label}</span></li>)}</ol>
    </>
  );
}

/** A list that opens one entry at a time, beside the path that entry leads along. */
export function Audiences() {
  const { ref, near, step, choose } = useAutoStep<HTMLDivElement>(AUDIENCES.length, 7500);
  const current = AUDIENCES[step];
  return (
    <section className="rs-section" aria-labelledby="rs-who">
      <div className="rs-wrap">
        <StageHeading center tag="Who it’s for" title="A part for everyone in the round" id="rs-who" />
        <div ref={ref} className="rs-paths">
          <Focus className="rs-path-list">
            {AUDIENCES.map((item, i) => {
              const on = i === step;
              return (
                <div key={item.name} className={on ? "is-on" : ""}>
                  <button type="button" aria-expanded={on} onClick={() => choose(i)}>{item.name}</button>
                  <div inert={!on} className={`rs-fold ${on ? "is-open" : ""}`}><div><p>{item.copy}</p><Link className="rs-link" href={item.link[1]}>{item.link[0]} <Arrow /></Link></div></div>
                </div>
              );
            })}
          </Focus>
          <Focus className="rs-panel rs-path">
            <div className="rs-sky">{near && <Constellation key={step} steps={current.path} />}</div>
            <div aria-hidden="true" className="rs-window rs-say"><Image src="/ryvo-logo-mark.png" alt="" width={19} height={20} /><p><Typed key={step} text={current.say} on={near} /></p><span><StageIcon name="share" size={15} /></span></div>
          </Focus>
        </div>
      </div>
    </section>
  );
}
