# Supabase setup

1. Run `supabase/migrations/202611160001_ryvo_foundation.sql` in your project's SQL Editor. Its verification query must return five tables with row security enabled. Running it again preserves account data.
2. Add `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` to Vercel's Production and Preview environment settings, using the public project URL and anon key you supplied. Redeploy after saving. The local `.env.local` is intentionally excluded from Git.
3. In Supabase Authentication → URL Configuration, set the Site URL to `https://ryvo2.vercel.app` and allow `https://ryvo2.vercel.app/signin` (plus localhost sign-in URLs for local development). Keep email confirmation enabled. Configure your email sender before inviting many users.
4. Register an account, confirm its email, then sign in. Verify an empty wallet is created. Browser-only accounts and balances are intentionally not imported.

## What is connected

Supabase email/password authentication, email confirmation, sign-out, profile metadata editing, and protected reads of wallets, transactions, player boards, published competitions and community token distribution. The app never accepts the old caller-supplied wallet snapshot endpoint.

## Before accepting money

The first migration is an account/data foundation. The second migration below adds manually verified P2P funding and wholesale stock purchases. Swaps, withdrawals, competition publishing/payment, paid registration, draws, listings, referral settlement, winner settlement and token awards remain unavailable.

Implement verified payment webhooks and transactional server-side game operations before enabling these actions. All wallet changes, ledger entries, inventory transfers and token awards must be atomic and idempotent. The anon key must never be given write access to balances. Never place a service-role key in the browser or Git.

No blockchain token has been launched. The token page describes the planned programme; the database distribution counter starts at zero.

## Merchant studio and admin control room

1. Run `supabase/migrations/202611160002_merchant_admin.sql` after the foundation script. Trading starts disabled; no sample merchants or balances are inserted.
2. Sign up and confirm the account you want to use as the administrator. In the SQL Editor, replace the email below with that account's email and run:

```sql
insert into public.ryvo_staff(user_id, role)
select id, 'admin' from auth.users
where lower(email) = lower('YOUR_ADMIN_EMAIL')
on conflict (user_id) do nothing;
```

Verify the insert affected one account, or that the account already has a staff row. Admin status is read from this protected table, never editable user metadata. Do not make the staff table writable from the browser.

3. Open `/admin`, sign in, then visit Settings. Enter the actual treasury bank details and your chosen wholesale rate. Enable manual transfers only when the team is ready to verify receipts.
4. Merchants sign in at `/merchant` and submit their business/bank details. Review and approve them in `/admin/merchants`.
5. Approved merchants request stock at `/merchant/stock`. Each request locks its rate, amount and treasury bank details. After the transfer reaches the treasury, an admin verifies the exact amount and unique bank reference in `/admin/stock`. Only then is inventory added.
6. Merchants set their rate, limits and availability at `/merchant/offer`. Approved online merchants with enough stock appear in `/wallet/p2p`.
7. Players create an order before transferring. Credits are reserved, and the bank details are fixed on that order. The player reports payment within 15 minutes; the merchant checks the actual bank receipt, enters its unique reference and releases credits. The player's wallet and transaction history update atomically.

Do not release credits based solely on a screenshot or the player's report. Check the bank account. Bank transfers happen outside Ryvo; these actions record a human verification and do not initiate a bank transfer.

Unpaid orders can be cancelled to return reserved stock. Reported transfers require escalation before cancellation. Admins must resolve disputed payments and any bank refund externally before cancelling; Ryvo does not send the refund. Expired unpaid orders stay visible and reserved until cancelled or escalated, so late bank transfers can be reviewed safely.

Every mutation records an audit event. Receipt references are unique across wholesale and player funding. Repeating an already completed release does not add credit again. There is no manual balance editor.

Workspaces refresh every 15 seconds while visible. Lists show their latest 200 orders/audit events and up to 500 player/merchant/competition records. These are operational views, not full accounting exports. Merchant bank details cannot be changed through the offer editor; existing order details stay fixed.

Run `npm run test:operations` from `web` for isolated PostgreSQL tests of permissions, receipts, reservations, repeat requests, cancellations and settlement. No live account or payment is created by these tests.

## Profile photos and shared covers

Run `supabase/migrations/202611160003_profile_photos.sql` in the SQL Editor to enable player profile uploads. This creates the public `profile-photos` media bucket with a 5 MB limit, permitted image types and policies restricting uploads/deletions to each account's own folder. Public profile photos are visible to anyone with their media URL; do not upload private documents.

The app validates the selected image, crops it to a square, resizes it to 640×640 and saves a JPEG. It updates the account only after upload succeeds. Existing photos stay in place if upload fails. A successful replacement removes the previous photo when possible.

The shared player cover is configured in `web/lib/profile-media.ts`. Add the supplied banner assets there; all players receive the same banner each UTC day. The current cover remains until more artwork is supplied. Banner dimensions stay fixed as images change.

Run `npm run test:profile` from `web` for photo validation and database storage-policy checks.


## Player following and the multi-asset merchant market

Run `migrations/202611270013_player_following.sql`, then `migrations/202611270014_multi_asset_p2p.sql`, in the SQL Editor after the earlier migrations. Both are required for this release. Existing balances, offers and open orders are preserved; existing USDC desk prices seed the new market.

- Profile → **Find players & following** opens `/players`; player profiles live at `/players/<account UUID>`. Follow/unfollow and Followers/Following lists use protected shared records. Notifications are inserted in the same database transaction as a published launch or confirmed entry, never from browser claims. They start after following; historical events are not backfilled. The bell/feed refresh every 15 seconds while visible. Notifications are in-app; this does not enable email or OS push.
- P2P offers have a player-facing **Buy/Sell** direction, asset, currency, merchant price, limits and instructions. Merchants publish them in **USDC desk → Your P2P markets**. No example merchants or balances are seeded.
- USDC buys reserve the merchant's existing treasury float. SOL buys reserve separate SOL stock, funded by verified wallet deposits. Credit stock is supplied explicitly from free USDC float at **1 USDC = 1,000 r/**; RYVO Credit is an internal ledger balance, not an SPL token. A credit sale holds the player's credit until confirmed or refunded. This replaces the earlier closed-loop-only rule at the user's request.
- A merchant verifies bank receipt before a buy is released. Credits arrive in the in-app balance; USDC/SOL delivery is queued for an admin to sign from the treasury. Solana transactions are built and checked for the correct asset, units, wallet and one-off reference. Configure the same service-role key and treasury/RPC settings used by `/api/treasury`; private keys are never accepted from the browser.
- On a sell, the merchant accepts a funded order before paying fiat; once accepted it cannot be cancelled by the player. The player confirms actual bank receipt, or appeals. Refunds for wallet deposits are queued to the original wallet; late deposits after cancellation are also refunded. Bank refunds following an admin cancellation require manual handling.
- The existing checkout/merchant reward system is preserved; new multi-asset exchange orders are tracked separately and currently do not add checkout reward points. No automatic bank-transfer confirmation or on-chain escrow deployment is implied.

Checks: `npm run test:following`, `npm run test:exchange`, `npm run test:merchants`, TypeScript, lint and production build. Database tests run in an isolated local PostgreSQL instance; they do not send real funds. Test with small controlled transfers before enabling offers for players.


## Five-phase entry economics — required update

After migrations 13 and 14, run `supabase/migrations/202611280015_economic_phases.sql` in the SQL Editor. This replaces the earlier winner-ratio formula and referral percentage-of-RYVO-share calculations for future payments. It also enables a safe public total-player/phase query without exposing player records.

All shares apply to the full confirmed entry payment:

| Registered platform users | Referrals | Winners pool | Creator marketing fee | RYVO |
|---|---:|---:|---:|---:|
| 1–1,000 | 50% | 30% | 10% | 10% |
| 1,001–10,000 | 40% | 30% | 10% | 20% |
| 10,001–100,000 | 30% | 40% | 10% | 20% |
| 100,001–1,000,000 | 20% | 40% | 10% | 30% |
| 1,000,001+ | 10% | 40% | 10% | 40% |

The phase follows the platform user count at each confirmed entry. Entries without an eligible referrer add that allocation to RYVO’s share. These are explicit settings in the protected `ryvo_economic_policy` table (`phase_timing='entry'`, `unassigned_referrals='ryvo'`). Only a trusted SQL operator can change them; players cannot edit the policy or splits. The migration preserves all settled historical allocations and balances. Future creator marketing fees credit the creator’s earnings. Launch fees remain separate; new entries do not allocate an extra token launch pool.

Open competition prize projections use the funded winner amount plus remaining entries at the current phase. Once full, the prize reflects the actual funded amount, including entries paid in different phases. Admin Economy reports the current phase, referral budget, paid commissions and reserve separately; historical token launch allocations remain visible.

Run `npm run test:phases`, `npm run test:economy`, `npm run test:referrals` and `npm run test:competitions` for local accounting checks. After applying SQL, confirm the phase and user count in Admin → Economy before accepting new entry payments.


## Piece marketplace with funded bids

Run `supabase/migrations/202612050029_piece_exchange.sql` after migration 28 in the SQL Editor. The new `/marketplace/<competition ID>` page is available through each competition’s navigation. Existing listings, offers and balances remain intact.

Market price is the arithmetic mean of active asks for one piece in one competition; no asks means no quoted price. Best bid is the highest active funded offer. Each bid is for one copy, priced from 100 to 1,000,000 r/, with up to 20 open bids per player. Credit is deducted from available credit into a bid hold, not paid to a seller until the seller explicitly accepts. Only unlisted spare pieces can fill bids. There is no automatic matching or market order executing at the displayed average.

Cancellation and expiration return unfilled held credit once. Expiry is 24 hours or the round deadline, whichever comes first. Account refresh also returns holds after a competition is deleted/ends or the buyer completes a board. There is no background scheduler in this update: settlement runs on account or marketplace refresh. Financial mutations run inside the database; browsers cannot write the order table. Existing spare listings/offers continue to use `ryvo_board_market`.

Verify with `npm run test:piece-exchange`, `npm run test:app-entry`, `npm run test:board` and `npm run test:ryvo-wallet`.


## Free competition prize pools

Run `supabase/migrations/202612070034_free_prize_pool.sql` after migration 33 in the SQL Editor. Free joins only update the seat count, so a free competition's stored prize stayed at 0 even when it had a sponsored prize. This adds a trigger that keeps the stored prize of free competitions at the paid-in winners' share plus the sponsored prize whenever a player joins, and repairs existing free competitions that already have players. Paid competitions, balances and entries are not changed. The final query lists each free competition's stored prize next to its sponsored prize; with players, the two should match.


## Instant prize payouts

Run `supabase/migrations/202612070035_instant_prize_payouts.sql` after migration 34 in the SQL Editor. Winners are paid the moment a competition is decided: when the last winner slot is filled, or when the round ends if fewer players finished. The prize pool (the winners' share of every confirmed entry payment plus any sponsored prize) is split equally between the winners and credited straight to each winner's RYVO Wallet in USDC, available to spend or withdraw at once. Each competition pays out once (`ryvo_prize_rounds`, `ryvo_prize_payouts`). The migration also pays competitions that were already decided. A round that ends with no finishers moves no money; it is recorded as `no-winner` for an administrator to handle.

Round ends are detected by the app on load, by any board call and, where pg_cron is enabled, every minute. Enable pg_cron (Database → Extensions) so payouts land within a minute of the deadline even when nobody opens the app. Deleting a competition with refunds after its prizes were paid would refund entries on top of the prizes; don't delete decided competitions with refunds switched on.

## Free competitions: one third of the board free

Run `supabase/migrations/202612070036_free_third_draws.sql` after migration 35 in the SQL Editor. Free competitions created from now on give each player one third of the board in free draws, rounded up (5 of 15 pieces, 4 of 10, 17 of 50). Players buy every further draw for 100 r/. The allowance is stored on the competition as `freeDraws` when it is created, and follows the piece count if the creator changes it before anyone has drawn. Existing free competitions keep their full free set, and paid competitions are unchanged. The final query lists each free competition's piece count next to its free draws.

## Rounds end when the winners are in; notifications

Run `supabase/migrations/202612080037_round_end_notices.sql` after migration 36 in the SQL Editor. Run migration 35 (instant prize payouts) first if you haven't yet.

- A competition ends the moment its last winner slot is filled. The board stops selling draws and shows "Round ended", unfinished boards are settled, and the winners are paid into their RYVO Wallets. Competitions whose winner slots are already full are ended by the migration.
- The notification bell now counts game and wallet notifications (`ryvo_notices`): a competition you joined ended, you won a prize, your withdrawal was requested or sent, and each step of a P2P cash-out.
- Admins are notified of every payout waiting in the treasury: player withdrawals to Phantom and merchants' USDC after a P2P cash-out, both sent from **Admin → P2P** (`/admin/p2p`). Admins are also notified of disputed cash-outs. Payouts already waiting are announced when the migration runs.

The final query lists ended competitions with how many players were told and how many winners were paid.

## Winners' spare copies become Universal pieces; P2P notifications

Run `supabase/migrations/202612080038_winner_spares_universal.sql` after migration 37 in the SQL Editor.

- When a round ends, winners keep their complete board. Only the extra copies they hold on top of it are converted: every 2 spare copies make 1 Universal piece, and an odd one left over doesn't count. A winner with fewer than 2 spares gets none.
- Everyone else is unchanged: every 2 different pieces on the board make 1 Universal piece.
- Rounds that already ended are caught up, so winners who were skipped get their spare copies converted now.
- Trades on **Wallet → P2P** send notifications too. The merchant is told to accept and pay, the seller is told the money was sent and when the sale completes, the merchant is told the USDC was added to their stock, and admins are told about disputes.

The final query lists what each player's board became in ended rounds.

## Leaderboard profile photos

Run `supabase/migrations/202612080039_leaderboard_profiles.sql` after migration 38 in the SQL Editor. The board's leaderboard now includes each player's id and profile photo, so the app shows their picture next to their username and both link to their profile page. The leaderboard shows the top 5 players (or every winner slot, if there are more than 5), plus you if you're further back.

## Only the winners finish

Run `supabase/migrations/202612080040_no_finish_after_winners.sql` after migration 39 in the SQL Editor. A competition with N winner slots ends the moment the Nth player completes their board, and nobody can finish after that. A board completed in the same instant the last slot was taken is not recorded as a finish. Every player who isn't a winner has their board converted when the round ends: every 2 different pieces make 1 Universal piece. Finishes that were recorded after the winner slots filled are removed, so those players are converted the same way. The final query shows that no competition has more finishers than winner slots.

## Merchants run on one balance: their RYVO Wallet

Run `supabase/migrations/202612110041_merchant_one_balance.sql` after migration 40 in the SQL Editor.

- **One balance.** Each merchant's USDC float is moved into their RYVO Wallet (amounts held for open orders stay held). That one balance now backs P2P trades and players paying entries or launches by bank transfer. Merchants add and withdraw USDC like any player, from **Wallet**. The old "Add float" deposit still works and lands in the RYVO Wallet.
- **Instant settlement, no admin step.** When a player buys USDC, it is held from the merchant's RYVO Wallet, and the merchant tapping "Payment received" moves it to the player's RYVO Wallet. When a player sells, their USDC is held from their RYVO Wallet and lands in the merchant's when the player confirms the bank payment. Admins only handle withdrawals to Phantom and disputes.
- **USDC only.** SOL and RYVO Credit offers are switched off. Players who want RYVO Credit buy USDC and swap it in their wallet. Merchants can withdraw leftover SOL stock to Phantom and move leftover RYVO Credit stock into their own RYVO Credit balance. Orders already open finish as before.
- **Limits.** Players only see amounts the merchant's RYVO Wallet covers.
- **Timers.** Each step has 15 minutes. Unpaid buys and sells the merchant hasn't accepted cancel themselves, and the held USDC goes back. When a later step runs out of time, either side can ask Ryvo to review. Expired orders are cleared whenever anyone opens P2P. If the `pg_cron` extension is enabled, they are also cleared every minute.
- **Receipts.** Either side can attach payment screenshots to an order. They are stored in the private `p2p-receipts` bucket, and only the two sides and admins can open them.
- **Reputation.** Offers show the merchant's completed trades, completion rate over 90 days, and average minutes to do their part.

The final query lists each approved merchant's RYVO Wallet balance, held amount and USDC offers.

## Activate PRO from the RYVO Wallet; RYVY avatars

Run `supabase/migrations/202612110042_pro_activate_ryvy_avatars.sql` after migration 41 in the SQL Editor.

- **Activate.** The PRO card ends at the price with an **Activate RYVO PRO** button. Players then choose where the $10 comes from. Each option shows its balance, and an option without enough USDC can't be picked.
  - **RYVO Wallet:** instant and free. No Phantom connection is needed.
  - **Phantom:** the player approves the $10 USDC payment in Phantom, as before.
- **Username.** The player's Ryvo username becomes their RYVO username automatically. They only type one if it's taken. Members without a Phantom address receive username transfers in their RYVO Wallet.
- **RYVY avatars.** On **Edit profile**, players can use the RYVO mascot as their profile picture. Avatars 1–3 are free. Avatars 4–10, custom colours (background, hair, skin, tee, coin lenses) and frame shapes are for PRO members. The avatar shows in the header, on the profile, on leaderboards and in player lists, alongside a PRO badge for members. When PRO ends, a PRO avatar falls back to RYVY #1. Uploading a new photo switches back to the photo.

The final query counts active PRO members and RYVY avatars chosen.

## RYVO token rewards for winning boards

Run `supabase/migrations/202612110043_winner_token_rewards.sql` after migration 42 in the SQL Editor.

Every board a winner completes earns RYVO tokens. The amount depends on when the player first became a winner, and they keep that amount for every board they win afterwards:

| Player's winner number | RYVO per winning board |
| --- | --- |
| 1 – 100 | 1,000 |
| 101 – 1,000 | 100 |
| 1,001 – 10,000 | 10 |
| 10,001 and up | 1 |

Rewards stop once 8,000,000 RYVO have been distributed in total, which is the point where the RYVO token launches on Solana. The total is tracked in `token_program`. Winners get a notification, and the board's "Board complete" note shows the tokens they earned. Winners who completed boards before this migration are credited when it runs, in the order they finished. The final query lists each winner's number, rate and tokens earned.

## Scarce pieces and up to three artworks

Run `supabase/migrations/202612150044_scarce_supply_multi_artwork.sql` in the SQL Editor. It needs migrations through 40; it doesn't depend on 41–43, but run those too so RYVO token rewards and the other recent features work.

- **Scarce supply.** Each piece now has copies for half the players, rounded up (100 players → 50 copies of each piece), so not every player can finish. Pieces in a game = pieces per artwork × artworks × half the players. This applies to every competition that hasn't had its first draw yet; rounds already drawing keep the copies they have. The launch fee's "pieces in play" follows the new supply.
- **1 to 3 artworks.** Creators upload one, two or three artworks. Each is split into the same number of pieces (10–50). `definition.total` is every piece in play, `definition.artPieces` the pieces in one artwork, and `definition.extraArtworks` the storage paths of artworks 2 and 3.
- **Winning.** The first players to complete any one of the artworks take the winner slots, in order. `ryvo_board_finishers.artwork` records which artwork (0-based). The leaderboard ranks players by their closest artwork.

Existing competitions are stamped as one artwork. The final query lists competitions that haven't drawn yet with their new copies per piece.

## Entry tasks for free competitions

Run `supabase/migrations/202612150045_free_entry_tasks.sql` after migration 44 in the SQL Editor.

- **Optional tasks.** When a creator or an admin picks **Free** on Create, an *Entry tasks* box appears. They can add up to 5 X tasks: follow an account, or like, repost or reply to a post. Links are checked and rewritten to `x.com`.
- **RYVO checks creators' tasks.** A creator's tasks start *in review*, and nobody can join until an admin approves them in **Admin → Tasks** (the sidebar count includes them, and admins get a notification). Sending tasks back needs a note. The creator is notified and can fix and resubmit them from Create while nobody has joined. An admin's own tasks are approved at launch.
- **Players join after a check.** See *Entry task proof* below (migration 46).
- **No way around it.** A database trigger refuses any free entry to a competition with tasks unless they're approved and the player has completed them.

## Entry task proof

Run `supabase/migrations/202612160046_entry_task_proofs.sql` after migration 45 in the SQL Editor.

- **Players send their X username.** On a free competition with tasks, a player opens each task on X, does it, then sends their X username once. Every task is checked by that username. Run `supabase/migrations/202612160047_entry_task_username_only.sql` after 46: it drops the repost and reply link boxes.
- **RYVO lets them in.** Requests wait in **Admin → Tasks → Players waiting** (in the sidebar count, with a notification). Each task has a *Check on X* link: the player's following list, the post's likes (sign in as the post's account to see them), its reposts, and an X search for the player's replies to it. **Let them in** enters the player and notifies them; **Send back** needs a note, and the player fixes it and sends again.
- **Rules.** One X account per competition. The old instant join is switched off, and the database refuses any free entry to a competition with tasks unless an admin approved the player. Players who joined under migration 45 keep their place. Creators can change tasks only until the first player sends theirs.

## Round start alert and Telegram groups

Run `supabase/migrations/202612300048_round_start_telegram.sql` after migration 47 in the SQL Editor.

- **Your round is live.** When the last place fills, every player and the creator get a notification that opens their board. It shows inside RYVO; it is not an email or a phone alert.
- **Telegram group.** The creator (or an admin) makes a group in Telegram, then pastes its invite link after launching, or on the competition page or board. Only players who joined, the creator and admins can read the link. Players already in are told once when it is added.

## Merchant payments fix

Run `supabase/migrations/202612300049_merchant_market_fix.sql` in the SQL Editor (after 41; any time). Migration 41 left the merchant function failing with `column reference "e.available_micro" is ambiguous`, which stopped bank-transfer entries and launches, merchant cash-outs and the admin payout queue. No rules, amounts or data change.

## Forgot password (6-digit code)

Sign in has a **Forgot password?** link. The player enters their email, gets a 6-digit code, enters it in the same six boxes as sign-up and sign-in, then chooses a new password and is signed in.

To send the code, set Supabase's reset email once: **Authentication → Emails → Reset password**. Set the subject to `Reset your RYVO password` and paste the whole of `supabase/templates/reset-password.html` as the body. The template shows `{{ .Token }}`, the 6-digit code. Without it, Supabase's default email sends only a link and players won't get a code. No database migration is needed.
