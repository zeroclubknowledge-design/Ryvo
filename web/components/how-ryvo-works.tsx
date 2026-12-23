import Link from "next/link";
import { Artwork, Icon } from "@/components/collection-art";
import { GuideReveal } from "@/components/motion/guide-reveal";
import { UniversalPiece3D } from "@/components/universal-piece-3d";

const playerSteps = [
  ["01", "Choose an artwork", "Each collection is its own competition, with an entry price, player capacity, piece count and winner slots. Review its rules and prize pool before you join."],
  ["02", "Register and get your credit", "Pay the entry fee to join. Every $1 of paid registration gives you 1,000 r/ in RYVO Credit for piece purchases. Your board starts empty; drawing and trading unlock when registration fills."],
  ["03", "Build the complete picture", "Draw random pieces with your credit. Draws can contain duplicates, so list spare copies in the collection’s marketplace and buy missing pieces from other players."],
  ["04", "Race for a winner slot", "Once registration fills, everyone has one month to play. Be among the first eligible players to complete the artwork within the winner limit to share the prize pool."],
];
const creatorSteps = [
  ["01", "Make it yours", "Upload artwork you own and a cover image. Add a title and description that tell players the story behind it."],
  ["02", "Design the competition", "Choose 10–50 pieces, the entry price, player count and winner slots. Ryvo shows the launch fee before you pay."],
  ["03", "Launch and share", "Once launch payment is confirmed, registration opens immediately. Share your competition link with your audience and invite them to play."],
  ["04", "Earn your creator share", "Receive a 10% marketing share of confirmed paid entries, recorded in USDC. Track it in your Ryvo Wallet and use the available withdrawal or merchant cash-out options."],
];

export function HowRyvoWorks() {
  return <><GuideReveal/>
    <section className="guide-heading">
      <div>
        <p className="eyebrow">ABOUT RYVO</p>
        <h1>Your <span className="section-keyword-pink">art.</span><br/><span className="heading-phrase">Their next <em className="section-keyword-green">game.</em></span></h1>
        <p>Ryvo is an artwork collecting game where creatives turn their original art into competitions and earn a share of paid registrations.</p>
        <p>Players collect fragments, trade extra copies and race to complete the picture for a share of the prize pool. One artwork brings a creator and a community into the same game.</p>
        <a className="primary" href="#creator-earnings">How creators earn <Icon name="arrow"/></a>
      </div>
      <div className="guide-puzzle"><Artwork theme="explorer"/><div>{Array.from({length:12},(_,i)=><span className={[2,5,10].includes(i)?"empty":""} key={i}>{[2,5,10].includes(i)?"+":<Icon name="check" size={18}/>}</span>)}</div><b>YOUR ARTWORK. THEIR NEXT CHALLENGE.</b></div>
    </section>

    <section className="guide-explainer" aria-labelledby="how-competition-works">
      <div className="guide-section-title"><p className="eyebrow">HOW IT WORKS</p><h2 id="how-competition-works" className="guide-explainer-title"><span className="guide-title-line">One <span className="section-keyword-pink">artwork.</span></span><span className="guide-title-line">A race to <span className="section-keyword-green">complete it.</span></span></h2><p>Every competition has its own boards, marketplace and leaderboard.</p></div>
      <div className="guide-playbook">{playerSteps.map(([number,title,description])=><article key={number}><span>{number}</span><div><h3>{title}</h3><p>{description}</p></div></article>)}</div>
    </section>

    <section className="guide-explainer" id="creator-earnings" aria-labelledby="creator-earnings-title">
      <div className="guide-section-title"><p className="eyebrow">FOR CREATIVES</p><h2 id="creator-earnings-title" className="guide-explainer-title"><span className="guide-title-line">Create the <span className="section-keyword-pink">art.</span></span><span className="guide-title-line">Earn from the <span className="section-keyword-green">game.</span></span></h2><p>You bring your artwork and your community. Ryvo provides the competition and keeps track of your creator share.</p></div>
      <div className="guide-playbook">{creatorSteps.map(([number,title,description])=><article key={number}><span>{number}</span><div><h3>{title}</h3><p>{description}</p></div></article>)}</div>
      <aside className="guide-creator-example" aria-label="Example creator earnings">
        <div><p className="eyebrow">YOUR CREATOR SHARE</p><h3><span className="section-keyword-green">10%</span> in every growth phase.</h3><p>For example, 100 confirmed paid entries at $10 total $1,000. The creator share is $100 in USDC.</p><small>This is an illustration. Actual earnings depend on confirmed paid entries and the competition’s refund rules. The creator launch fee is separate.</small></div>
        <div className="guide-creator-amount"><b>$100</b><span>USDC creator share</span></div>
      </aside>
    </section>

    <section className="guide-rule-grid">
      <article><Icon name="time" size={27}/><h3>Registration opens right away.</h3><p>No launch queue. Registration opens after launch payment is confirmed. The one-month game clock starts when all player places fill.</p></article>
      <article><Icon name="wallet" size={27}/><h3>USDC, SOL and $RYVO.</h3><p>Creator earnings and prizes are recorded in USDC. Participating P2P merchants offer SOL and other supported assets. $RYVO is a separate pre-launch reward, not a cash payout.</p></article>
      <article><Icon name="spark" size={27}/><h3>Know the refund rule.</h3><p>If nobody completes a board during the one-month round, entry payments and the creator launch fee are refunded under the competition rules.</p></article>
    </section>
    <section className="guide-universal"><UniversalPiece3D size={88} className="guide-universal-3d"/><div><p className="eyebrow">ANOTHER WAY TO PLAY</p><h2>Meet the <span className="section-keyword-pink">Universal Piece.</span></h2><p>Players can use Universal Pieces on eligible live boards. Check the Pieces tab for the available actions and rewards.</p></div><Link className="pill-link" href="/discover">Explore competitions</Link></section>
  </>;
}
