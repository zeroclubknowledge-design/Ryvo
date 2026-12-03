"use client";
import Link from "next/link";

import Image from "next/image";
import { useEffect, useState } from "react";

import { useEconomics } from "@/lib/use-economics";
import { Icon } from "@/components/collection-art";
import { POPULATION_TIERS, populationTierFor } from "@/lib/levels";
import { supabase } from "@/lib/supabase";
import { ReferralCodeBox } from "@/components/referral-code-box";
import { UniversalPiece3D } from "@/components/universal-piece-3d";

/** The player's real referral numbers, from the database. */
function ReferralStats() {
  const [stats, setStats] = useState<{ joined: number; qualifying: number; earnedMicro: number } | null>(null);
  useEffect(() => {
    let active = true;
    supabase().rpc("ryvo_my_referrals").then(({ data }) => { if (active && data) setStats(data as { joined: number; qualifying: number; earnedMicro: number }); });
    return () => { active = false; };
  }, []);
  if (!stats) return null;
  return (
    <dl className="squad-stats" aria-label="Your referrals">
      <div><dt>Signed up</dt><dd>{stats.joined.toLocaleString()}</dd></div>
      <div><dt>Qualifying</dt><dd>{stats.qualifying.toLocaleString()}</dd></div>
      <div><dt>Earned</dt><dd>{referralMoney(stats.earnedMicro / 1e6)}</dd></div>
    </dl>
  );
}

const referralMoney = (value: number) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);

/**
 * One referral programme for everyone: the rate follows Ryvo's total player
 * count, starting high while the platform is small and stepping down as it
 * grows. Commission is that percentage of the full entry payment.
 */
export function ReferralsPage({ username, players, ready = true }: { username: string; players: number; ready?: boolean }) {
  const [origin, setOrigin] = useState("");
  const [copied, setCopied] = useState("");
  const [entry, setEntry] = useState("10");
  const [count, setCount] = useState("5");

  useEffect(() => {
    const timer = setTimeout(() => setOrigin(window.location.origin), 0);
    return () => clearTimeout(timer);
  }, []);

  const link = origin && username ? `${origin}/onboarding?ref=${encodeURIComponent(username)}` : "";
  const {current:economics,error:economicsError}=useEconomics();
  const tier = populationTierFor(economics?.users ?? players);
  const rate = tier.rate;
  const next = POPULATION_TIERS.find((t) => t.from > tier.from);

  const amount = Number(entry);
  const referrals = Number(count);
  const valid = Number.isSafeInteger(amount) && amount > 0 && amount <= 10000 && Number.isSafeInteger(referrals) && referrals >= 1 && referrals <= 10000;
  const reward = valid ? (amount * referrals * rate) / 100 : 0;

  // Wait for the account and the current phase instead of showing a preview
  // rate and a signed-out invite box that then change in front of the player.
  if (!ready || !economics) return (
    <div className="squad-page" aria-busy="true">
      <div className="page-heading"><div><p className="eyebrow">BUILD YOUR SQUAD. BOOST YOUR REWARDS.</p><h1>Bring your squad<span>.</span></h1><p className="subheading">More players in the game. More rewards for you.</p></div></div>
      {economicsError ? <p className="error" role="alert">{economicsError}</p> : <p className="visually-hidden" role="status">Loading your invite page…</p>}
      <div className="squad-skeleton" aria-hidden="true"><span /><span /><span /></div>
    </div>
  );

  return (
    <div className="squad-page">
      <div className="page-heading">
        <div>
          <p className="eyebrow">BUILD YOUR SQUAD. BOOST YOUR REWARDS.</p>
          <h1>
            Bring your squad<span>.</span>
          </h1>
          <p className="subheading">More players in the game. More rewards for you.</p>
        </div>
        <span className="squad-phase">Phase {economics.phase} · {rate}%</span>
      </div>

      {economicsError&&<p className="error" role="alert">{economicsError}</p>}
      {username && <ReferralCodeBox username={username} />}
      <Link href="/influencers" className="inf-promo">
        <span className="inf-promo-icon"><Icon name="spark" size={18} /></span>
        <span><b>Creator on X? Join the Influencer 20</b><small>20 creators share 20% of RYVO’s revenue for 3 months. Check if you’re eligible.</small></span>
        <span aria-hidden className="inf-promo-go">›</span>
      </Link>
      <section className="squad-hero">
        <div>
          <p className="eyebrow">YOUR REFERRAL RATE</p>
          <h2>
            They join the game.
            <br />
            You earn <em>{rate}%.</em>
          </h2>
          <p>
            Your rate follows Ryvo’s total player count. In the {tier.label.toLowerCase()} phase, you earn {rate}% of the full competition entry payment from players you invite.
            {next ? ` It becomes ${next.rate}% when Ryvo reaches ${next.from.toLocaleString()} players, so early invites earn the most.` : ""}
          </p>
          <span>Example: a $10 entry → {referralMoney((10 * rate) / 100)} for you, paid in USDC to your earnings.</span>
          <ReferralStats />
        </div>
        <div className="squad-hero-art">
          <Image className="squad-ryvo-logo" src="/ryvo-logo.png" alt="" width={220} height={220} />
          <b>
            {rate}
            <small>%</small>
          </b>
          <p>
            YOUR REFERRAL
            <br />
            RATE NOW
          </p>
        </div>
      </section>

      <section className="squad-invite">
        <div>
          <p className="eyebrow">YOUR SQUAD STARTS WITH A LINK</p>
          <h2>Pass the invite.</h2>
          <p>Share your invite link with your next teammate.</p>
        </div>
        <div>
          <label htmlFor="referral-link">Your invite link</label>
          <div className="squad-link">
            <input id="referral-link" readOnly value={link} placeholder="Preparing your link…" onFocus={e => e.target.select()} />
            <button
              disabled={!link}
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(link);
                  setCopied("Invite link copied. Send it to your squad.");
                } catch {
                  setCopied("Select the link and copy it to share.");
                }
              }}
            >
              <Icon name="referrals" size={16} />
              Copy link
            </button>
          </div>
          <p role="status">{copied || `Player code: ${username || "Sign in to get your code"}`}</p>
        </div>
      </section>

      <div className="squad-reward-grid">
        <section className="squad-universal">
          <UniversalPiece3D size={92} className="squad-universal-3d" />
          <p className="eyebrow">ANOTHER WAY TO EARN</p>
          <h2>
            Five players.
            <br />
            One Universal Piece.
          </h2>
          <p>Every five qualifying referrals earns one Universal Piece, on top of your commission. The milestones keep stacking.</p>
          <div className="squad-milestones">
            {[["5", "1"], ["10", "2"], ["15", "3"]].map(([people, pieces]) => (
              <div key={people}>
                <b>{people}</b>
                <span>qualifying referrals</span>
                <strong>{pieces} <UniversalPiece3D size={24} /></strong>
              </div>
            ))}
          </div>
          <small>Cumulative rewards: 5 = 1, 10 = 2, 15 = 3 Universal Pieces.</small>
        </section>

        <section className="squad-calculator">
          <p className="eyebrow">PLAN YOUR NEXT INVITE</p>
          <h2>What could your squad earn?</h2>
          <p>Estimate your reward at today’s {rate}% rate. This does not add funds or pieces to your wallet.</p>
          <div className="squad-calculator-inputs">
            <label>
              Entry value per player ($)
              <input aria-label="Entry value per player in dollars" type="number" min={1} max={10000} step={1} value={entry} onChange={e => setEntry(e.target.value)} />
            </label>
            <label>
              Qualifying referrals
              <input aria-label="Qualifying referrals to estimate" type="number" min={1} max={10000} step={1} value={count} onChange={e => setCount(e.target.value)} />
            </label>
          </div>
          {valid ? (
            <div className="squad-estimate" aria-live="polite">
              <div>
                <span>Estimated commission · {rate}%</span>
                <b>{referralMoney(reward)}</b>
              </div>
              <div>
                <span>Universal Piece milestone reward</span>
                <b className="squad-estimate-pieces">{Math.floor(referrals / 5)} <UniversalPiece3D size={26} /></b>
              </div>
            </div>
          ) : (
            <p className="error">Enter whole dollar amounts from 1 to 10,000 and a referral count from 1 to 10,000.</p>
          )}
          <small>Entry values are shown in US dollars. Registration provides RYVO Credit for piece purchases.</small>
        </section>
      </div>

      <section className="squad-tiers">
        <div>
          <p className="eyebrow">AS RYVO GROWS</p>
          <h2>
            The game grows.
            <br />
            The rate changes.
          </h2>
          <p>The threshold is Ryvo’s total player count — not your payment total or the number of players you personally invite. Invite early to earn the highest rate.</p>
        </div>
        <div>
          {POPULATION_TIERS.map(t => (
            <article className={tier.from === t.from ? "current" : ""} key={t.from}>
              <span>
                <b>{t.label}</b>
                {tier.from === t.from && <small>CURRENT PHASE</small>}
              </span>
              <strong>{t.rate}%</strong>
            </article>
          ))}
        </div>
      </section>

      <section className="squad-rules">
        <h2>Know your rewards.</h2>
        <div>
          <article>
            <Icon name="check" />
            <h3>Eligible entry payments</h3>
            <p>Commission follows paid competition entries from players you invite. Wallet funding, swaps and marketplace resales aren’t counted again as entry revenue.</p>
          </article>
          <article>
            <Icon name="time" />
            <h3>Your rate follows Ryvo’s growth</h3>
            <p>Each entry earns the rate of the phase Ryvo is in when it’s paid. As the player count passes each milestone, the rate for new entries steps down.</p>
          </article>
          <article>
            <Icon name="referrals" />
            <h3>Real players. Fair play.</h3>
            <p>Only qualifying referrals count. Self-referrals, duplicate accounts and ineligible activity don’t earn commission or milestone rewards.</p>
          </article>
        </div>
      </section>
    </div>
  );
}
