# Ryvo design system

## Direction

Reference: https://fantrade.vercel.app, inspected on its landing, dashboard, exchange and wallet pages. Apply its black canvas, centered landing statement, bold Montserrat headings, compact product structure, neutral cards and pill controls to Ryvo. This supersedes the previous olive card-heavy play-room design.

Keep Ryvo’s supplied logo, Montserrat, green primary actions and purple selected Create state. Preserve all game mechanics and explicit demo boundaries. No Fantrade assets, football claims, prices or product functions are copied.

## Layout

- Landing: horizontal desktop navigation; mobile menu drawer with outside-tap dismissal. Centered hero, large game artwork, board/trading demonstrations, creator and referral panels, three-step rules and final start action.
- App: centered content with a 1,052px maximum width, compact header, and existing floating navigation with its fixed blur and safe-area treatment.
- Home: actual RYVO balance and creator panel next to the current open competition. Follow with real board progress, referrals, search/category filters and compact challenge rows.
- Challenge rows show readable titles, artwork thumbnails, creator, registration capacity, naira entry cost, issued credit and winner availability. All category, search, save and sort behavior remains functional.
- Wallet: open balance typography on the canvas, compact action controls, separate neutral earnings card and secondary bank/funding sections. Do not restore the removed demo-cash card.
- Collection details, boards, creator tools, referrals, account, onboarding and authentication use the same neutral surfaces and heading/control grammar.

## Tokens and typography

Canvas #050505; surface #111211; raised surface #191a19; foreground #f5f5f3; secondary text #a0a29e. Green #60b800 is the action and selected-nav accent. Purple #6338bc identifies selected Create; secondary creator surfaces use deep purple. Avoid full-card pink wallet fills.

Use Montserrat throughout, headings at 750–850 weight and tracking no tighter than -0.04em. App headings are compact, 30–44px; display statements use responsive uppercase type. Keep 20px phone gutters and 24px app gutters, with 16–24px related-item spacing. Cards use 18–22px corners and controls use pills. Separate groups with space; avoid decorative underlines and rules.

## Interaction and verification

Keep visible focus, labelled icon buttons, readable disabled reasons, keyboard tabs, empty/error states, and reduced-motion support. Hover changes are brief and gated to fine pointers. Mobile menu closes on outside tap and Escape. Navigation remains responsive and scrollable; fixed blur layers cannot intercept taps.

Build, demo regression checks and browser checks cover landing, mobile menu, discovery filters, collection-to-board navigation, piece actions, wallet controls and account entry. Check 390px, tablet and desktop widths, plus 320px for overflow. Preserve unrelated user edits when committing.

## Product rules

Register in dollars and receive 1,000 r/ per $1 (see Dollar pricing). Boards start empty; draws and trades unlock when capacity fills. A competition lasts one month. Supply equals capacity × piece types; random draws can duplicate. Listing moves one copy, and a unique slot stays filled if another copy remains owned. New player listings use RYVO; seller proceeds and simulated prizes enter naira earnings. Browser-local demo state does not authorize real payments.

## Loading feedback

Collection, board and app route fallbacks use the actual Ryvo logo centered on a dark ambient pink/green background. Ink fills pink left-to-right, charcoal right-to-left, then green left-to-right in a 720ms pass within a 1,080ms cycle. Use CSS clip-path animation with a static full logo for reduced motion. Announce a descriptive loading status to assistive technology without visible opening text. Use the optimized logo source, and keep non-collection navigation immediate. Collection and board entries now show a single 950ms opening overlay after the optimized logo is ready so the requested logo pass is visible even after prefetch; reduced-motion users skip that hold.

## Surface refinements

Product boxes and text inputs are borderless; focus uses tonal keyboard feedback, with no green ring around amount fields; selected digits use a muted purple highlight. P2P does not show demo-cash balances. How-to-play is a pill, the landing drawer has room after the logo and before Get started, and the guide playbook uses open rows. Notifications use a grouped, borderless feed with actual activity, read filters and reversible clearing saved per browser account.

## Dropdowns and back navigation

All product selects use the shared `RyvoSelect` component, built on Base UI. Use borderless dark rounded popup cards, a tonal selected row, green check mark, keyboard/typeahead support, Escape/outside-tap dismissal and viewport-aware placement. Inside native wallet dialogs, portal the menu into that dialog so it stays in the top layer. Never introduce a device-native visible select in player, merchant or future admin screens.

All back controls use a soft pink tint from Ryvo’s palette. Onboarding is for new players only: when the browser holds a session, landing start links go to /explore and /onboarding redirects there (`lib/session-hint.ts`). Onboarding has one footer Back control beneath its primary action on each step; remove the duplicate above the progress indicator. Signup and signin also keep Back in the footer, below their form. Other app back controls keep their existing locations.

## RYVO Token and profile refinements

RYVO Token has its own public `/ryvo-token` page, linked below RYVO Credit. Keep Token separate from spendable Credit and naira. Supply is 10,000,000: 8,000,000 community and 2,000,000 team. A registered player’s signup ordinal sets their reward on each eligible winning collection: 1–1,000 = 100; 1,001–10,000 = 50; 10,001–100,000 = 10; 100,001–1,000,000 = 5; later = 1. Pay once per player/competition, including migration of recorded wins. Cap community awards at 8,000,000, reducing the final award when necessary. The glowing circular Launching soon control explains that milestone; never claim the demo has minted or launched a live token.

Wallet shows earned tokens, the player’s tier and community distribution progress. Counts are derived from browser-local demo award records and labelled accordingly. Production global signup ordering, distribution, minting and launch need shared authenticated services.

Landing drawer exit takes 380ms and delays visibility hiding until the slide completes. Demo buttons in its drawer, header and footer use pink. Profile has one Edit control by the avatar, compact icon badges under the username, and Log out in the banner menu. The lower View my boards action stands alone. Wallet and profile activity rows keep inset horizontal padding.

## Immediate creator registrations and prize pools

A paid creator launch opens its own registration immediately. Multiple competitions can register players at the same time. Previously queued records migrate to open registration without resetting payment or join counts. Each competition’s one-month play clock still starts only when its own capacity fills. No queue or next-registration handoff remains in the player/creator copy. Demo fill controls target an individual competition. Creation confirmation offers a copyable collection link, labelled as browser-local demo sharing.

The home creator panel uses the exact selected Create purple (#6338bc), with light text and a dark purple action. Featured art shows the full shared winner prize pool at top right; compact challenge rows show it beside View challenge. Amounts come from each competition’s prize field, not registration revenue or a made-up figure.

## Supabase transition

Public copy uses Start playing and removes browser-simulation claims. Hero: Your race to in soft Ryvo pink, Complete it in green. Supabase owns identity; published competitions, wallet balances, entries and boards come from protected database reads. Never import local prototype balances or progress into real accounts. Payment and game mutations stay unavailable until verified server operations exist. Missing data renders an explicit retry state, not a sample balance.

## Merchant and admin surfaces

Merchant studio lives at `/merchant`, with Orders, Credit stock and Your offer. The admin control room lives at `/admin`, with merchant approval, payment review, wholesale, competitions, players, audit and settings. Both are Operate surfaces inheriting the player design system: Montserrat, black canvas, neutral borderless panels, pink secondary banner actions, green merchant selection and purple admin selection. Desktop uses compact horizontal navigation; mobile uses a floating taskbar with a custom More menu for additional admin pages. No sidebar is introduced.

Use actual scoped Supabase records. Empty and inaccessible workspaces remain designed states, with no fictional transaction or revenue charts. Bank receipt confirmation has a distinct verification form and explicit amount/reference requirements. Stock and player credit balances remain separate.

Restore decorative artwork banners on player Explore, Boards, Wallet, P2P and Notifications with the existing explorer, bloom and chrome artwork. Keep competition data and competition cards independent of these banners. Share the SceneBanner component with operational entry and overview pages. Keep text sharp over a local dark artwork scrim, and blur only the fixed navigation backdrop.

## Player identity and stable loading

Profile uses a fixed-ratio shared cover rather than a personal banner. Covers live in `profile-media.ts`; additional supplied banners rotate by UTC day for every player, keeping the same geometry. Identity sits below the art, with an overlapping round photo, a pink upload control, one Edit action and a borderless custom logout menu. Players upload their own JPG/PNG/WebP photo to their account's Supabase Storage folder; never accept an arbitrary avatar URL.

Boards uses a prominent 36–48px `Boards` title. Explore's list heading is `Pick your` / `challenge` on exactly two lines. Footer How to play links use the pink pill treatment.

Load Montserrat through Next.js local fonts with preload and metric-adjusted fallback. Keep static page framing present while fetching data; do not replace the whole page with a short temporary loading panel. Banner entrances and navigation press scaling are removed. Data error messages float above the taskbar instead of pushing the layout down. Preserve the deliberately requested ink logo on collection/board openings.

## Premium surfaces

Three restrained material effects lift the product without changing its grammar. Liquid glass (`LiquidGlass`, after dashersw/liquid-glass-js) bakes a rounded-rect bezel height field into an SVG displacement map with slight RGB dispersion and applies it as a backdrop filter, so it refracts live content including WebGL artwork. It is used on the landing hero caption, the closing Explore pill and the app floating taskbar. Chromium refracts; other engines and reduced-transparency users get frosted glass.

The landing close is a stage: a slow brand water-plane gradient (the ruucm/shadergradient look, written as a react-three-fiber shader because the published bundle targets an older three.js and rewrites its global shader chunks) behind the Ryvo mark rendered in Paper's liquid-metal shader (paper-design/liquid-logo). Both load with next/dynamic and mount only while the section is near the viewport, so the page never holds the hero artwork context and the stage at once. Reduced motion freezes both; a static mark shows until the shader is ready.

## In-app chrome trims

Player, merchant and admin pages have no footer; the floating taskbar is the page end, and content keeps clear of it with bottom padding. Explore's heading stands alone (How to play lives in the banner action) and the balance appears only in the header, not as a separate RYVO Credit block. Create uses the same short heading grammar as Explore: `Launch.`

## Wallet (Solana)

Modelled on a wallet app's portfolio screen, in Ryvo's palette. The page opens on the balance card, with no artwork banner. Disconnected, the card shows a Ryvo avatar, "Not connected", the network chip, a "Connect a Solana wallet." headline and wallet rows (wallet icon, name, status, chevron). Android's mobile adapter shows a wallet glyph, labelled "Open my wallet app". Connected, the card shows an address-derived avatar, the wallet name with a copyable short address, a ⋮ menu (Receive, Copy address, View on Solscan, Disconnect), the BALANCE eyebrow and a dollar total of USDC plus SOL. An eye toggle hides every amount on the page and is remembered per browser. Long totals step down in size so they never overflow.

Below it: Move money rows (Add funds opens a Receive sheet with the full address and a network warning, Cash out with P2P, and Swap and Fund RYVO Credit marked Soon), Your assets rows (RYVO Credit, USD Coin, Solana with their values), an Available to withdraw card (USDC earnings at 1 USDC = $1), the Token card, then Activity. Rows use #111211 on the canvas with tinted green, pink and purple icon tiles. On desktop, actions and assets sit side by side.

Balances come from `/api/solana/balances`, because Solana's public RPC rejects browser-origin requests with 403. The route reads public chain data server-side, with a 60-second SOL price from Jupiter. Set `SOLANA_RPC_URL` to a dedicated RPC for production traffic. Naira is retired from the wallet; old cash entries in Activity display in dollars.

## Dollar pricing

Players see US dollars everywhere except P2P merchant trades. RYVO Credit is 1,000 r/ per $1. Fees, prizes, earnings and listings are still stored in legacy naira units and shown in dollars at a fixed ₦100 = $1 (`money()` in `lib/demo.ts`), so every credit amount stays the same: a stored 1,000 is a $10 entry that issues 10,000 r/. Withdrawals are paid in USDC to the connected Solana wallet.

P2P merchants keep their local currency because players pay them by local bank transfer: merchant offers, orders, stock and wholesale quotes use `localMoney()` and read in naira. Old naira earnings cannot be cashed out as USDC (enforced in the cash-out migration).

## Installable app (PWA)

Ryvo is installable: `app/manifest.ts` (standalone, portrait, #050505, opens on Explore, shortcuts to Explore, Boards and Wallet), icons generated from the logo on the black canvas (192, 512, maskable 512, Apple touch 180), and `public/sw.js`. The service worker caches only hashed `/_next/static` files, fonts, icons and `offline.html`; pages always come from the network and fall back to the branded offline screen, and API, Supabase and Solana requests are never intercepted. Bump `VERSION` in `sw.js` when its caching rules change.

`PwaSetup` registers the worker in production and shows a dismissible "Get the Ryvo app" card (above the taskbar on app screens): Chrome, Edge and Samsung Internet use the native install prompt, which installs Ryvo as an Android app; iPhone Safari gets Share → Add to Home Screen instructions. Dismissal is remembered for 14 days per browser.

## Create and join with USDC

Create (`LiveCreate`) is a three-step flow beside a live board preview: Artwork (artwork upload, optional cover, title, story), Rules (10–50 pieces, players, winner slots, $5/$10/$20 entry, with a live launch-fee line) and Review (entry, projected entries, current-phase prize pool, the creator's fixed 10% share, and an itemised launch fee). It ends with one "Pay $X & launch" button. Player and winner boxes are digit-only text fields that may be emptied while typing; they are checked on Continue.

The launch fee is set by the size of the game, never chosen by the creator: $1.00 base + $0.01 per player + $0.10 per winner slot + $0.0005 per piece in play (players × pieces), rounded up to the cent. For example, 2 players, 1 winner and 12 pieces cost $1.14; 200 players, 20 winners and 15 pieces cost $6.50; 10,000 players, 1,000 winners and 50 pieces cost $451. The formula lives in `web/lib/launch-fee.ts` and, identically, in `ryvo_prepare_competition_payment` (migration 202611190006). Signed-out creators see a sign-in gate. A paid launch opens registration immediately and appears under Your competitions. Artwork goes to the public `competition-art` Supabase bucket in the creator's own folder and renders through the `art:<path>` theme.

The collection page shows a join panel (`JoinCompetition`) with the entry price, the RYVO Credit it issues, places left and a fill meter. It then shows sign in, connect a wallet, or "Pay $X & join". After joining it shows "You're in" with Open your board. Closed or full competitions say so plainly.

Payments go to Ryvo's treasury (`9PnBeTXp…R75mV`; override with `SOLANA_TREASURY_ADDRESS`). `/api/competitions/pay` works in three steps:
- **prepare:** the database validates and opens a 15-minute payment, and the server builds a USDC transfer with a one-off reference key. The wallet only signs.
- **submit:** the signed transaction must match exactly. The server sends it, confirms it, then records the launch or entry, issuing credits, the board and the place.
- **check:** recovers a missed confirmation by its reference.

A payment that lands after the last place is taken is kept as `refund_due` and never over-fills a competition. Filling the last place starts the one-month round. Run `supabase/migrations/202611190005_usdc_competitions.sql` in the SQL Editor; `npm run test:competitions` checks it in PGlite. The server also needs `SUPABASE_SERVICE_ROLE_KEY`.

Wallets reconnect automatically: the provider remembers the last approved wallet (`localStorage` key `ryvo-wallet`), and Disconnect clears it.

An unfinished launch is saved per account as you type (`ryvo-create-draft:<user>`: step, text, rules and uploaded artwork paths) for seven days, and restores when Create reopens. A launch that was paid while the app was in the background opens on its success screen. In the installed app, a relaunch at the start URL returns to the last in-app page visited within 30 minutes (`ryvo-resume`; sign-in and landing pages are never resumed).
One Solana connection serves the whole app: `SolanaProvider` wraps the root layout, so moving between pages never drops the wallet, and the picker shows "Reconnecting your wallet…" while the last approved wallet restores itself.

## Landing: money, wallet and Solana

The landing explains, in order: the hero (enter from $2, race to collect every piece, finish first and share the prize, paid in digital dollars on Solana) with a trust row; an At a glance strip ($2–$20 entry, 1,000 r/ per $1, one month, under 1¢ fees); "Real money. Real fast. Yours." with four plain points (USDC, seconds, sub-cent fees, your own wallet) beside a recommended-wallet card for Phantom with three set-up steps and the official phantom.com/download link; the play features; four start steps (get a wallet, pick a challenge, collect and trade, finish first); a seven-question FAQ; and the closing stage. Solana is named and linked without its logo; Phantom is shown with its own mark. Ryvo recommends Phantom without claiming affiliation. The FAQ says earnings are cashed out through an approved merchant on P2P.

## Installed-app splash

In the installed app only, signed-in players see a splash: the Ryvo ink-pass logo (the same pink → charcoal → green animation as the loader) over a fluid background of slowly drifting, morphing pink, green and purple glows. It exits by surging the colour outward and opening from the centre into the app (700ms). The sequence plays once, in order, from a blank screen (no outline preview): one ink pass (pink, charcoal, green; 720ms) ending fully inked, then the logo settles, and only then does the "Ryvo" word rise in. After a short hold the reveal begins. It waits for the logo image before starting, and the exit waits for the word to finish and the page to load (capped at 5s). It plays on a fresh launch (`SPLASH_BOOT` in `<head>` sets `html[data-splash]` before first paint, once per app session) and again on return after 10+ minutes away. Browser tabs, signed-out visitors and reloads within a session skip it. Reduced motion keeps the logo static and fades out.

## Competition economy

Every confirmed entry uses the registered platform population (migration `202611280015`, mirrored in `web/lib/economics.ts`). All percentages apply to the full entry payment:

| Platform users | Referrals | Winners | Creator marketing | RYVO |
|---|---:|---:|---:|---:|
| 1–1,000 | 50% | 30% | 10% | 10% |
| 1,001–10,000 | 40% | 30% | 10% | 20% |
| 10,001–100,000 | 30% | 40% | 10% | 20% |
| 100,001–1,000,000 | 20% | 40% | 10% | 30% |
| 1,000,001+ | 10% | 40% | 10% | 40% |

Default policies: use the phase at confirmed payment; add the referral allocation to RYVO when no eligible referrer exists. The protected policy table supports launch-phase locking or alternative unassigned allocations if explicitly chosen. Settled historical entries retain their original splits. Creator marketing fees credit creator USDC earnings on each new paid entry. Launch fees are separate. New entries have no separate token launch pool allocation; the historical pool remains visible in reporting. Open competition prize projections combine recorded winner contributions and remaining entries at the current phase; the full competition pool equals the actual funded total.

Each split is recorded in `ryvo_entry_splits`. Universal pieces never become USDC. They can be turned into RYVO Token or listed in a joined competition's marketplace:
- **To tokens:** 10 Universal pieces make 1 RYVO Token, at a fixed rate, whenever the player chooses (soonest-expiring, unlisted pieces first). The old demand target is no longer used (migration `202612010017`).
- **Listed:** bought with RYVO Credit; the seller receives the RYVO Credit the buyer paid (migration `202612020019`).

Admin → Economy shows the current phase, five-phase table, referral reserve, historical launch pool, launch fees, refunds due, Universal activity and these settings. Tests: `npm run test:economy`.

## Referral tracking

Invite links (`/onboarding?ref=<username>`) are remembered on the device for 30 days, from any page, and the first invite wins. Sign-up sends the inviter as `referred_by`. The database links the new account to that player once, at creation (trigger `ryvo_link_referral`, migration 202611190008). Later edits can't move a referral, and self-referrals and unknown usernames are ignored.

Each paid entry by a referred player pays that phase’s referral percentage of the full entry straight to their USDC earnings and records it on the split. The five population phases above replace the former percentage-of-RYVO-share rule. The old level choice is ignored. A referral qualifies on the referred player’s first paid entry, and every fifth qualifying referral issues a Universal piece. The Invite page shows Signed up, Qualifying and Earned from `ryvo_my_referrals`. Tests: `npm run test:referrals` and `npm run test:phases`.

## One brand palette

Every accent derives from the tokens in `ryvo-system.css :root`:
- `--ryvo-green` #a8e36a, the friendly light green, which replaced the deep #60b800. Use `--ryvo-green-ink` #112206 for text on green.
- `--ryvo-pink` #f828f8 and `--ryvo-pink-soft` #e5b7ed.
- `--ryvo-create` #6338bc (purple) and `--ryvo-purple-soft`, a light purple mixed from it.

Never hard-code a green, pink or purple. Use the token for vivid accents, `color-mix(in srgb, var(--token) N%, #050505)` for tinted dark surfaces, and `color-mix(..., #f5f5f3)` for tinted light text. The only exceptions are neutral greys, red error text, artwork images, the USDC and SOL token icons, and partner brands shown as themselves: the Phantom card keeps Phantom's lavender (#ab9ff2).

The landing page uses all three brand colours together, not one: green for actions and completion, soft pink for money and rewards, purple for the game and platform. The at-a-glance figures, trust chips and four steps each carry a different colour, and the FAQ cycles green, pink and purple question by question.

## Landing practice board

Inside "Four steps. One complete board." (`LandingPuzzle`), the hero artwork (`/other-side-puzzle.webp`, 960×720) is cut into 12 glass pieces (4 × 3) that drift beside or below a board showing a faint ghost of the picture. Players drag a piece into place, tap a piece and then its spot, or use Enter on a piece and then on a slot. Correct drops snap in with a sheen; wrong drops shake and return, and two misses light up the right spot. Completing the board shows a win card with an example reward from Ryvo's real rules: a $10, 100-player, 10-winner challenge gives a $30 prize share (phase 1: 30% pool ÷ 10), plus 100 RYVO tokens for early players. It is labelled "Practice board — no real money" and offers Play for real and Play again. Reduced motion stops the drift.

Android builds its launch screen from the manifest's `any` icons, so those are plain canvas-black tiles (`icon-launch-*.png`). The system screen reveals nothing and flows into Ryvo's splash, where the ink pass draws the logo. The logo lives in the `maskable` icons (Android home screen), the favicon and the Apple touch icon. Trade-off: places that use the `any` icon, such as a desktop install, show the plain tile.

## Recommended wallet: Phantom

The landing page's wallet card recommends **Phantom**, in Phantom's own lavender (#ab9ff2) with its ghost mark, linking to phantom.com/download. The set-up steps, the four start steps and the FAQ name Phantom. Ryvo recommends Phantom only: Solflare isn't mentioned anywhere in the app.

## Merchant market (float held by Ryvo)

Merchants work through a USDC float that Ryvo holds in the treasury (the same address entry payments go to). Migration 202611270011 (`ryvo_merchant_market`); USDC in and out of the treasury goes through `/api/treasury`, which builds and checks every transfer. Tests: `npm run test:merchants`.
- **Float:** in the studio's **USDC desk**, a merchant adds USDC from Phantom. It shows as their float once it confirms on Solana. They set their currency, what players pay per $1, what they pay players per $1, the most they'll buy per order, their Phantom username and the Phantom wallet address Ryvo pays them at, and go online. Float withdrawals are queued for an admin.
- **Buying (checkout):** joining or launching offers USDC wallet or Bank transfer. Bank transfer lists online merchants whose free float covers the amount. Choosing one reserves the float and opens a 30-minute order with the merchant's bank details and a transfer note. The player taps I've sent it; the merchant confirms the money arrived, and the float pays the competition. If the competition filled meanwhile, the amount goes to the player's Ryvo earnings.
- **Selling (P2P):** `/wallet/p2p` is sell-only. A player sells from Ryvo earnings or from their Phantom wallet (sent to the treasury first), $2 minimum, to an approved merchant, and adds their bank details. The merchant pays them and taps I've sent it; the player confirms they were paid, and the USDC is queued for an admin to send to the merchant's Phantom wallet. Declines, cancellations and unpaid orders after 60 minutes give the USDC back (earnings return; wallet USDC is queued back to the wallet).
- **Rewards:** each counted transaction earns the merchant 0.5 RYVO Token. Every 100th adds $10, withdrawable once it reaches $10; the count then starts again. Counted means completed, $2 or more, not the merchant's own account, wallet or bank, and at most 3 per player per merchant a day. Orders an admin completes after an appeal don't count.
- **Appeals and payouts (admin Treasury):** admins resolve appeals (complete or cancel/refund) and send queued payouts from the treasury wallet — connected here and approved in Phantom, or sent in the Phantom app and recorded by transaction signature, which is checked on Solana.
- The old wallet-to-wallet P2P market (migration 202611210009) is retired; its ads are switched off.

Competition payments go to the treasury `9PnBeTXp…R75mV`.


## Multi-asset P2P and player following

P2P now uses the same black canvas, Montserrat, neutral borderless cards and rounded controls as the wallet. A Buy/Sell pill comes first (green Buy, soft pink Sell), followed by USDC, SOL and RYVO Credit asset chips, an amount/currency/search filter, and merchant cards with price, limits, availability and a clear trade action. Currency uses the custom dropdown. On narrow phones the price has its own full-width row so amounts never split into digits. Review opens inline, with the quote and bank/wallet destination before order creation. Only actual approved merchant offers appear; missing markets and errors have explicit states. The merchant desk uses the same asset and player-direction labels.

Profile links to Players, with Discover, Following and Followers filters. Public player cards lead to a shared-cover profile with a Follow/Following control and counts. Public data is limited to name, username, bio and an owned photo. The Notifications page includes a dedicated following feed linking to the player and competition, with unread indicators and mark-read controls. The header bell shows the unread count. Following persists in Supabase; confirmed join and launch events generate notifications atomically.

## Live board

`/board/<id>` is the live game board (`components/live-board.tsx`). Every rule runs in the database through `ryvo_board` (migration 202611300016); tests in `npm run test:board`.
- **Supply:** each piece has as many copies as the competition has places. A draw takes a random copy from what's left, so the pool can run out but never goes negative.
- **Draws:** open when every place is filled and close when the month ends. Price in RYVO Credit: one full set of draws (one per piece) costs exactly the entry's credit (fee × 10 r/). A repeated request is never charged twice.
- **Board:** owned pieces reveal the artwork; missing ones stay covered. Duplicates are kept for trading, which is the next step (player-to-player piece trading is not live yet).
- **Universal pieces:** select a missing piece, then use a Universal piece to fill it.
- **Finish:** the first players to own every piece take the winner slots, in order; later finishers are recorded too. The leaderboard shows places, then progress.
- While registration is open the board says how many places are left and checks every 20 seconds, so it opens by itself when the round goes live.


## Unfinished boards

When a round ends, every registered player who did not complete their board gets 1 Universal piece for every 2 different pieces on it: 13 of 16 pieces make 6, and the odd piece is lost. Duplicates don't count, and players who completed are left out. The board keeps its pieces as a record and shows "Your 13 pieces became 6 Universal pieces" with a link to the wallet; the draw card states the rule during play. These pieces expire 30 days after issue, like every Universal piece, and can fill a slot on another board, be sold or listed, or be turned into tokens (10 = 1 RYVO Token).

Settlement runs once per competition (`ryvo_board_settle`, recorded in `ryvo_board_settlements`): on any board or Universal-piece call, from the app on load (`ryvo_board_settle_due`), and every minute through pg_cron where enabled. Tests: `npm run test:unfinished`.

## Paid competition entry

A player sees **Register & pay [amount]** before checkout. Checkout offers USDC wallet and manually verified bank transfer; only a confirmed entry reveals **Open your board**. Creator launch payments are a different purpose and never count as player registrations. Wallet recovery filters both account and purpose; merchant order recovery checks the linked payment purpose too. The board list is built from paid competition entries, not standalone board rows. A direct board URL shows registration until entry is confirmed. Key the entry/board surfaces by competition and account so success cannot carry between players or games. Verify with `npm run test:registration`, `npm run test:competitions`, `npm run test:board` and `npm run test:merchants`.

## RYVO PRO early access

1,000 seats at $10 USDC, paid to the Ryvo treasury like an entry (`/api/pro`, migration `202612010018`). Access lasts 90 days: the paid month plus 2 free months. Members get:
- **A RYVO username** (3–20 of a–z, 0–9, `.`, `_`; unique, and never another player's profile name) to send and receive USDC with other active members. Sends go wallet to wallet on Solana: the server builds the exact transfer to the recipient's wallet (the wallet they paid PRO from), the sender's Phantom signs, and the transfer is recorded once found on-chain by its reference. Ryvo never holds the money.
- **100 RYVO tokens** on joining, counted against the community allocation.
- **20,000 RYVO Credit** at the start of each 30-day month, 3 times.
- **An equal share of 5% of Ryvo's revenue** (its share of every paid entry plus launch fees) for each calendar month (UTC) they were active, paid to USDC earnings when the month ends.

Grants and month-ends run on any PRO call, on app load and every 10 minutes through pg_cron where enabled. A payment that lands after the last seat is kept as `refund_due`. If the chosen username is claimed while a payment confirms, the member picks another on `/pro`.

The PRO card (`components/ryvo-pro.tsx`) is 18px-rounded with a band of light travelling around its edge (`.glow-card` in `app/pro.css`: a rotating conic gradient cut to the border, plus a soft halo). It pops up once per sign-in session for non-members while seats remain; "Not now" hides it for 3 days. The landing FAQ cards use the same light, each in its own tone and pace. Reduced motion holds the light still.

**Referral codes:** sign-up has an optional referral code field, filled in from an invite link. After sign-up, the Invite page shows a referral code box until the player's first paid entry (`ryvo_apply_referral`), and a remembered invite link is applied automatically once the player signs in. The first code linked stays. Tests: `npm run test:pro`.

## RYVO Wallet

The wallet card is the **RYVO Wallet**: a USDC balance Ryvo holds for the player (`ryvo_usdc_earnings.available_micro`, migration `202612020019`), with the Ryvo logo, "RYVO Wallet", the player's `@username` when they're a PRO member, and four actions:
- **Add:** moves USDC from the connected Phantom wallet to the Ryvo treasury (treasury deposit kind `wallet`) and credits the RYVO Wallet once Solana confirms it. The sheet shows Phantom's USDC and SOL so players know how much they can add. Minimum 1 USDC.
- **P2P:** opens the merchant market.
- **Swap:** RYVO Wallet USDC → RYVO Credit at 1,000 r/ per $1, instant, one way.
- **Withdraw:** to any Solana address (the connected Phantom by default). The amount leaves the balance at once and joins the treasury payouts queue for an admin to send.

Under the actions, a Phantom strip shows the connected wallet's USDC and SOL, or a Connect button. Entries, launches and RYVO PRO can all be paid from the RYVO Wallet (a "RYVO Wallet" tab, first and default, beside Phantom and Bank transfer): instant, no network fee, recorded and split like any other payment, refused before anything moves once a competition is full. PRO members send by username from RYVO Wallet to RYVO Wallet, instantly and free, or from Phantom on Solana. Prize shares, referral earnings and P2P sale proceeds land in the same balance. Tests: `npm run test:ryvo-wallet`.

## Player profile

`PlayerProfile` (`components/player-profile.tsx`, `pp-` styles in `app/player-profile.css`): a rounded banner with Back and an options menu (Change banner, Change photo, Edit profile, Log out) and a Change banner button; the profile photo overlaps the banner's lower edge with its own camera button, beside Edit profile. Below: name, @username and level badge, bio, three stat tiles (Boards, Completed, RYVO tokens), a level progress card, and shortcuts to My boards, RYVO Wallet, Find players and Merchant studio.

Players upload their own banner: cropped from the centre to 1600×600 JPEG, stored as `<user id>/banner-<uuid>.jpg` in the public `profile-photos` bucket, saved as `banner_path` in account metadata, and the previous banner deleted (migration `202612020020` widens the upload rule and adds `banner_path` to public player profiles). Without one, the shared Ryvo cover shows. Other players see the banner on that player's profile.

## Creator edits and entry-fee options
- Creators edit their own competition from **Create → Your competitions → Edit**: title, story, entry fee, players and winner slots. Artwork and pieces stay fixed.
- Edits are allowed only while the competition is open, no player has paid, and no player is mid-checkout (an entry payment opened in the last 20 minutes, or an open merchant funding order). After that the details are locked. A competition can be edited up to 10 times.
- Cost: free for active RYVO PRO members (3 free edits per competition by default); otherwise the edit fee in RYVO Credit (500 r/ by default). The sheet prices the edit as the creator types (`ryvo_competition_edit` quote) and saves with the expected cost, so a changed price is never charged silently.
- The launch fee follows the new size: a cheaper game refunds the difference to the creator's RYVO Wallet; a bigger one takes it from there. The prize pool is recalculated.
- Safety: a payment made at a price the creator has since changed never joins (`ryvo_settle_competition_payment` marks it `refund_due`, like a payment that lands after a competition fills). Pending checkouts at the old price are expired on save.
- Admin (Operations → Economy → Competition rules) chooses the entry fees creators can pick (1–8 fees between $1 and $100), the edit fee and the free PRO edits. A competition keeps its current fee even if it's no longer offered. Database: `202612030021_competition_edits.sql`; checks: `npm run test:competition-edits`.

## RYVO Influencer 20

- `/influencers`: a creator checks their X username, proves the account is theirs by posting a short message with a code (`RYVO-XXXX`), and pastes the post's link. The RYVO team reviews it by hand in Admin → Influencer 20, against the criteria in `web/lib/influencers.ts`.
- Approving holds one of the 20 seats; the creator activates their special link (`/i/<ryvo username>`, which forwards to sign-up with their referral code). Removing a member frees the seat.
- 20 creators share 20% of RYVO's revenue for 3 months, plus their normal referral earnings. Paying out the pool is not built yet.
- Database: `supabase/migrations/202612030022_influencer_20.sql`, tested by `npm run test:influencers`.

## Short competition links

- Every competition has a short name made from its title (`definition->>'slug'`, e.g. "The Fisherman" → `thefisherman`), unique and fixed at creation so shared links survive edits. Duplicates get a number (`thefisherman2`); names of app pages are never used.
- `ryvoplayers.com/<competition>/<username>` (`web/app/[slug]/[username]`) opens the competition with the sharer's referral code. The share box uses it for signed-in players; `/j/<username>/<competition id>` remains as a fallback.
- Database: `supabase/migrations/202612030023_competition_slugs.sql`, tested by `npm run test:competition-slugs`.


## Board library and visible editing

Boards use full artwork cards with a 4:3 cover, title, lifecycle label, unique-piece progress and a View board pill. Duplicate copies do not inflate completion. Build the library from entries intersected with the published catalog; deleted/unpublished competitions never produce fallback cards. Refresh the board library while visible and on returning focus. Collection and board headings expose a pink Edit competition action to the creator or admin, opening the existing quoted edit sheet for title and description edits. Keep all database permissions and edit fees in place. Boards and competition headings have a repeating pink/green text reveal; reduced motion uses a static accent, with no page resizing or entrance scaling.


## Explore on entry and piece exchange

Authentication enters `/explore` for email and wallet accounts. An app return after 30 minutes or more also opens Explore; short wallet handoffs keep their current page, and short installed-app restarts can resume their saved page. The profile level badge uses compact 10px text and 4px/8px padding. Keep the current title/description spacing. The wallet hero logo has no surrounding circle and its USDC badge uses a solid surface.

The taskbar labels the board library My Board. Each competition has My Board and Marketplace destinations, with a dedicated `/marketplace/[id]` route. Marketplace shows selected-piece artwork, active-ask average (Market price), lowest ask, highest funded bid, asks/bids, recent real trades and existing spare listing controls. An empty ask book has no quoted price. Use RYVO Credit throughout; average listing price is a reference rather than an execution guarantee. A bid holds the exact credit for one spare copy until a seller fills it, it is cancelled, or 24 hours/round end is reached. Pending bids on deleted competitions or completed buyer boards return credit on the next account refresh. Database update 202612050029 enforces these rules, ownership, replay safety and atomic piece/credit settlement.


## Profile controls and motion

Keep the profile banner free of camera and overflow controls; banner upload belongs on Edit Profile. Log Out follows the Influencer 20 promo. Board library covers use a compact 2:1 ratio. App page headings share the pink/green text reveal and selected taskbar icons bounce on navigation, respecting reduced motion. Version the service-worker static cache and public catalog when replacing an older app presentation.


Profile editing uses a media card for banner/photo and a separate two-column details card that stacks on mobile. Profile Log Out spans the available width with centered text. AnimatedGameTitle uses a continuous 2.4-second pink/green gradient flow rather than a delayed overlay; RYVO Credit marks repeat a gentle pulse/tilt. Reduced motion keeps both static. Long competition stories use compact 14px left-aligned text with 1.75 line spacing.


Wallet asset rows use unframed layered 3D marks: the supplied Ryvo logo for Wallet and an extruded r/ glyph for Credit. Reuse Universal Piece float/turn timings and preserve reduced-motion depth without movement. Credit-symbol text shares the continuous heading gradient flow, while its container stays still.


## Motion libraries (web/components/motion, web/app/motion.css)

Each library has one job, loads only when that job starts, and has a still version for reduced motion. Do not add a second use without a reason; use CSS first.

| Library | Job |
| --- | --- |
| Theatre.js core | Timing of the winning moment (`lib/win-timeline.ts`; change times there) |
| PixiJS | Draws the winning moment: pieces fly in, lock, jigsaw confetti |
| Paper.js | Cuts real interlocking pieces (`lib/jigsaw.ts`) for the winning moment and the piece tray |
| Matter.js | Landing wide frame: pick up and throw artwork pieces |
| Motion | Sliding section-tab pill, drawn-piece turn, counting board numbers |
| Anime.js | Wave through the board from the piece that just landed |
| Swiper | Deck for competitions with 2 or 3 artworks |
| Lottie | Tick after joining a competition |
| Typed.js | Title ideas in the empty Create title field |
| GSAP ScrollTrigger | Landing wide frame opening to full width as it is reached |
| Lenis | Wheel scrolling on public pages, mouse and trackpad only |
| AOS | Guide steps rising in |
| p5.js | 80/20 dots around the token (desktop only) |
| three.js, react-three-fiber | Artwork scenes and the solid RYVO mark at the landing close |

Barba.js is not used: it swaps page HTML itself, which breaks React and the Next router, and Ryvo navigation stays immediate. Keep Typed.js on 2.x (3.x is GPL) and never ship `@theatre/studio` (AGPL).

The winning moment plays once, when a board loaded as unfinished comes back with a winner slot, and can be replayed from the board note. It closes with Escape, a tap or its button at any time. Draw feedback never blocks the next draw.

Icons are Spyda's Solar line-duotone set only. Add one through `web/scripts/build-solar-icons.mjs`; never use text symbols as icons.

## Landing stage (web/components/landing, web/app/stage.css)

The landing page uses Zero Club's stage design in RYVO's colours. This section replaces every earlier landing-page rule in this file; the signed-in app keeps its own system above.

- One near-black room (#050505), lit from both sides in the logo's colours: pink on one side, green on the other, the dark between them. `LightRing` is plain WebGL with a CSS stand-in; keep the colours meeting where the ring is dimmest so they never mix to grey.
- Type is Montserrat at weight 500 for headings, sentence case, tight tracking. No uppercase headings and no coloured keywords; only the headline's second line is lit green. Small uppercase tags are 10.5px.
- Three shapes: labels 5px, controls 7px, panels 10px. Surfaces are tints (`rs-panel`, `rs-window`), never borders.
- Text comes into focus (`data-focus`: blur, fade, 14px rise), once, and only after the page is running, so server HTML is always visible.
- The entrance stays put while the ring opens and the logo travels into the header (`logoSlot`). Steps and audiences play by themselves until someone picks one, then stop for good.
- `Dotted` draws any RYVO icon, the mark, the Universal Piece or the name as points of light that part around a pointer or finger.
- Section order: entrance, how it works, artwork strip, who it is for, toolkit, practice board, three stories, wide frame, entry split, wallet, questions, close, footer. Example amounts come from one $10, 20-player round and `lib/economics.ts`; label them as examples.
- `StageHeader` and `StageFooter` are shared with Discover, How it works, RYVO Credit and RYVO Token through `LandingFrame`.
- Everything has a still version for reduced motion, and corner labels show only on landscape screens.
