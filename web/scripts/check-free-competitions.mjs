// Runs every migration in PGlite and checks free competitions, admin launches,
// sponsored prizes, admin deletes and direct Universal piece offers.
import { PGlite } from '@electric-sql/pglite';
import { readFile, readdir } from 'node:fs/promises';
import assert from 'node:assert/strict';

const db = new PGlite();
await db.exec(`create role anon; create role authenticated; create role service_role; create schema auth; create schema storage;
 create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb default '{}',created_at timestamptz default now());
 create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
 create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text,name text);
 alter table storage.objects enable row level security;
 create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name,'/') $$;
 grant usage on schema auth,public,storage to anon,authenticated,service_role; grant execute on function auth.uid() to anon,authenticated;`);
const dir = new URL('../../supabase/migrations/', import.meta.url);
for (const file of (await readdir(dir)).filter(f => f.endsWith('.sql')).sort()) await db.exec(await readFile(new URL(file, dir), 'utf8'));
// Rerunnable.
await db.exec(await readFile(new URL('202612040025_free_competitions_offers.sql', dir), 'utf8'));
await db.exec(await readFile(new URL('202612040026_custom_fees_credit_pieces.sql', dir), 'utf8'));

const uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [creator, ada, bola, chi, admin] = [1, 2, 3, 4, 9].map(uid);
for (const [id, name] of [[creator, 'creator'], [ada, 'ada'], [bola, 'bola'], [chi, 'chi'], [admin, 'admin']])
  await db.query('insert into auth.users(id,email,raw_user_meta_data) values($1,$2,$3)', [id, `${name}@example.invalid`, JSON.stringify({ username: name })]);
await db.query(`insert into public.ryvo_staff(user_id,role) values($1,'admin')`, [admin]);
const b58 = () => { const a = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'; return Array.from({ length: 44 }, () => a[Math.floor(Math.random() * 58)]).join(''); };
const service = async (sql, params) => { await db.exec('set role service_role'); try { return (await db.query(sql, params)).rows[0]?.data; } finally { await db.exec('reset role'); } };
const as = async (id, sql, params) => { await db.exec(id ? 'set role authenticated' : 'set role anon'); await db.query(`select set_config('request.jwt.claim.sub',$1,false)`, [id ?? '']); try { return (await db.query(sql, params)).rows[0]?.data; } finally { await db.exec('reset role'); } };
const comp = (id, action, payload = {}) => as(id, 'select public.ryvo_competition($1,$2::jsonb) as data', [action, JSON.stringify(payload)]);
const board = (id, action, payload = {}) => as(id, 'select public.ryvo_board($1,$2::jsonb) as data', [action, JSON.stringify(payload)]);
const uni = (id, action, payload = {}) => as(id, 'select public.ryvo_universal($1,$2::jsonb) as data', [action, JSON.stringify(payload)]);
const edit = (id, action, payload = {}) => as(id, 'select public.ryvo_competition_edit($1,$2::jsonb) as data', [action, JSON.stringify(payload)]);
const credits = async (id) => Number((await db.query('select credits from public.wallets where user_id=$1', [id])).rows[0]?.credits ?? 0);
const usdc = async (id) => Number((await db.query('select available_micro from public.ryvo_usdc_earnings where user_id=$1', [id])).rows[0]?.available_micro ?? 0);
const def = async (id) => (await db.query('select definition, published from public.competitions where id=$1', [id])).rows[0];
const draft = (who, fee, extra = {}) => { const art = `${who}/${crypto.randomUUID()}.jpg`; return { title: 'Lagoon', description: 'A quiet lagoon at first light, in ten pieces.', artist: 'Ada', fee, capacity: 3, winners: 2, total: 10, artworkPath: art, coverPath: art, ...extra }; };
const prepare = (who, d) => { const id = `custom-${crypto.randomUUID()}`; return service('select public.ryvo_prepare_competition_payment($1,$2,$3,$4::jsonb,$5) as data', [who, 'launch', id, JSON.stringify(d), b58()]).then(p => ({ ...p, competitionId: id })); };
const settle = (p) => service('select public.ryvo_settle_competition_payment($1,$2,$3) as data', [p.id, b58() + b58(), b58()]);
const enter = (who, c) => service('select public.ryvo_prepare_competition_payment($1,$2,$3,null,$4) as data', [who, 'entry', c, b58()]);

// Rules say free entry is on offer, and who is an admin.
assert.equal((await as(ada, 'select public.ryvo_competition_rules() as data')).admin, false);
const rules = await as(admin, 'select public.ryvo_competition_rules() as data');
assert.deepEqual([rules.admin, rules.freeEntry, rules.minPrizePerWinnerMicro], [true, true, 1000000]);

// A creator's free competition needs a sponsored prize of at least $1 per winner slot.
await assert.rejects(() => prepare(creator, draft(creator, 0)), /at least 1 USDC for each of the 2 winner slots/);
await assert.rejects(() => prepare(creator, draft(creator, 0, { prizeMicro: 1500000 })), /at least 1 USDC/);
await assert.rejects(() => prepare(creator, draft(creator, 0, { prizeMicro: 2000001 })), /whole cents/);
// Custom entry fees: any whole-cent fee from $1 to $1,000.
await assert.rejects(() => prepare(creator, draft(creator, 50)), /\$1 to \$1,000/);
await assert.rejects(() => prepare(creator, draft(creator, 100001)), /\$1 to \$1,000/);
assert.ok((await prepare(creator, draft(creator, 750))).amountMicro > 0, 'A $7.50 custom fee is fine');
// Launch fee for 3 players, 2 winners, 10 pieces: $1 + $0.03 + $0.20 + $0.015 → $1.25, plus the $5 prize.
let p = await prepare(creator, draft(creator, 0, { prizeMicro: 5000000 }));
assert.deepEqual([p.amountMicro, p.prizeMicro], [6250000, 5000000]);
await settle(p);
const free = p.competitionId;
let d = (await def(free)).definition;
assert.deepEqual([d.fee, d.free, d.official, Number(d.sponsorMicro), Number(d.launchFeeMicro), Number(d.prize)], [0, true, false, 5000000, 1250000, 500]);

// Paid competitions can carry a bonus prize on top of the entry share.
p = await prepare(creator, draft(creator, 500, { prizeMicro: 1000000 }));
assert.equal(p.amountMicro, 1250000 + 1000000);
await settle(p);
const paid = p.competitionId;
d = (await def(paid)).definition;
assert.equal(Number(d.sponsorMicro), 1000000);
const basePrize = Number(d.prize) - 100;
const e1 = await enter(ada, paid); await settle(e1);
d = (await def(paid)).definition;
assert.ok(Number(d.prize) >= basePrize + 100 - 1, 'The bonus stays in the prize after an entry');

// Admins don't pay: the admin launch is direct, any reward (or none), free or paid entry.
await assert.rejects(() => prepare(admin, draft(admin, 0)), /Admins launch without a launch fee/);
await assert.rejects(() => comp(ada, 'launch', { competitionId: `custom-${crypto.randomUUID()}`, draft: draft(ada, 0) }), /Administrator access required/);
const official = `custom-${crypto.randomUUID()}`;
let r = await comp(admin, 'launch', { competitionId: official, draft: draft(admin, 0, { prizeMicro: 20000000 }) });
assert.equal(r.status, 'paid');
d = (await def(official)).definition;
assert.deepEqual([d.official, Number(d.launchFeeMicro), Number(d.sponsorMicro), Number(d.prize), d.slug], [true, 0, 20000000, 2000, 'lagoon3']);
const unrewarded = `custom-${crypto.randomUUID()}`;
await comp(admin, 'launch', { competitionId: unrewarded, draft: draft(admin, 0) });
assert.equal(Number((await def(unrewarded)).definition.prize), 0, 'An admin may launch with no reward');
assert.equal(await usdc(admin), 0, 'Nothing charged');

// Admin edits cost nothing and never touch launch fees.
let q = await edit(admin, 'quote', { competitionId: official, capacity: 5 });
assert.deepEqual([q.allowed, q.creditFee, q.deltaMicro], [true, 0, 0]);
await edit(admin, 'apply', { competitionId: official, capacity: 3, title: 'Lagoon, official' });
// A creator can't switch a paid competition to free without a big enough sponsored prize.
const plain = await prepare(creator, draft(creator, 500)); await settle(plain);
await db.query('insert into public.wallets(user_id,credits) values($1,5000) on conflict(user_id) do update set credits=5000', [creator]);
q = await edit(creator, 'quote', { competitionId: plain.competitionId, fee: 0 });
assert.equal(q.allowed, false); assert.match(q.reason, /Free entry needs a sponsored prize/);

// Free entry: no payment, no credit; join directly.
await assert.rejects(() => enter(ada, free), /free to join/);
await assert.rejects(() => comp(ada, 'join-free', { competitionId: paid }), /has an entry fee/);
for (const who of [ada, bola]) assert.equal((await comp(who, 'join-free', { competitionId: free })).status, 'paid');
assert.equal((await comp(ada, 'join-free', { competitionId: free })).status, 'paid', 'Joining twice is harmless');
assert.equal((await def(free)).definition.joined, 2);
await comp(chi, 'join-free', { competitionId: free });
d = (await def(free)).definition;
assert.deepEqual([d.joined, d.status], [3, 'active']);
await assert.rejects(() => comp(creator, 'join-free', { competitionId: free }), /closed|full/);

// Free boards: one free draw per piece, then 100 r/ a draw.
let s = await board(ada, 'state', { competitionId: free });
assert.deepEqual([s.free, s.freeDrawsLeft, s.price], [true, 10, 0]);
await db.query('update public.wallets set credits=0 where user_id=$1', [ada]);
for (let i = 0; i < 10; i++) await board(ada, 'draw', { competitionId: free, requestId: crypto.randomUUID() });
s = await board(ada, 'state', { competitionId: free });
assert.deepEqual([s.freeDrawsLeft, s.price, s.pieces.length], [0, 100, 10]);
assert.equal(await credits(ada), 0);
await assert.rejects(() => board(ada, 'draw', { competitionId: free, requestId: crypto.randomUUID() }), /You need 100 r\//);
await db.query('update public.wallets set credits=250 where user_id=$1', [ada]);
await board(ada, 'draw', { competitionId: free, requestId: crypto.randomUUID() });
assert.equal(await credits(ada), 150);

// Direct offers: send a Universal piece to one player at a price.
const piece = async (who) => (await db.query(`insert into public.ryvo_universal_entitlements(user_id,source,source_reference,issued_at,expires_at) values($1,'referral',$2,now(),now()+interval '720 hours') returning id`, [who, `test:${crypto.randomUUID()}`])).rows[0].id;
// Start from no pieces (new players get a welcome piece).
await db.query(`update public.ryvo_universal_entitlements set redeemed_at=now(),redeemed_for='board' where redeemed_at is null`);
const gift = await piece(bola);
await assert.rejects(() => uni(bola, 'offer', { id: gift, to: '@nobody', price: 500 }), /No player uses the username @nobody/);
await assert.rejects(() => uni(bola, 'offer', { id: gift, to: 'bola', price: 500 }), /to yourself/);
await assert.rejects(() => uni(bola, 'offer', { id: gift, to: 'chi', price: 50 }), /from 100 to 1,000,000/);
await assert.rejects(() => uni(ada, 'offer', { id: gift, to: 'chi', price: 500 }), /no longer available/, 'Only the owner can offer it');
r = await uni(bola, 'offer', { id: gift, to: '@Chi', price: 500, note: 'For your lagoon board' });
assert.equal(r.to, 'chi');
await assert.rejects(() => uni(bola, 'offer', { id: gift, to: 'ada', price: 500 }), /already listed or offered/);
await assert.rejects(() => uni(bola, 'list', { id: gift, competitionId: free, price: 500 }), /already listed or offered/);
let bs = await uni(bola, 'state');
assert.deepEqual([bs.offersOut.length, bs.offersOut[0].to, bs.pieces.find(x => x.id === gift).offerId], [1, 'chi', r.offerId]);
let cs = await uni(chi, 'state');
assert.deepEqual([cs.offersIn.length, cs.offersIn[0].from, cs.offersIn[0].price, cs.offersIn[0].note], [1, 'bola', 500, 'For your lagoon board']);
// An offered piece can't be placed on a board.
s = await board(bola, 'state', { competitionId: free });
assert.equal(s.universal, 0);
await assert.rejects(() => uni(ada, 'accept-offer', { offerId: r.offerId }), /no longer open/, 'Only the recipient accepts');
await assert.rejects(() => uni(chi, 'accept-offer', { offerId: r.offerId }), /costs 500 r\/\. You have 0 r\//);
await db.query('insert into public.wallets(user_id,credits) values($1,800) on conflict(user_id) do update set credits=800', [chi]);
await assert.rejects(() => uni(chi, 'accept-offer', { offerId: r.offerId, expectedPrice: 400 }), /price of this offer changed/);
assert.equal((await uni(chi, 'accept-offer', { offerId: r.offerId, expectedPrice: 500 })).status, 'accepted');
assert.deepEqual([await credits(chi), await credits(bola)], [300, 500]);
cs = await uni(chi, 'state');
assert.deepEqual([cs.offersIn.length, cs.pieces.length], [0, 1]);
assert.equal((await uni(bola, 'state')).pieces.length, 0);
await assert.rejects(() => uni(chi, 'accept-offer', { offerId: r.offerId }), /no longer open/, 'Accepted once');
// Decline and cancel free the piece again.
const second = await piece(bola);
r = await uni(bola, 'offer', { id: second, to: 'ada', price: 200 });
await uni(ada, 'decline-offer', { offerId: r.offerId });
r = await uni(bola, 'offer', { id: second, to: 'ada', price: 200 });
await assert.rejects(() => uni(ada, 'cancel-offer', { offerId: r.offerId }), /no longer open/);
await uni(bola, 'cancel-offer', { offerId: r.offerId });
assert.equal((await uni(bola, 'state')).pieces[0].offerId, null);
// Expired offers close by themselves.
r = await uni(bola, 'offer', { id: second, to: 'ada', price: 200 });
await db.query(`update public.ryvo_piece_offers set expires_at=now()-interval '1 minute' where id=$1`, [r.offerId]);
assert.equal((await uni(ada, 'state')).offersIn.length, 0);
await assert.rejects(() => uni(ada, 'accept-offer', { offerId: r.offerId }), /no longer open/);

// Admin delete: hidden for good, entries refunded to RYVO Wallets, unwon prize back to the creator.
await assert.rejects(() => comp(ada, 'delete', { competitionId: paid }), /Administrator access required/);
const before = await usdc(ada);
const creatorBefore = await usdc(creator);
r = await comp(admin, 'delete', { competitionId: paid, reason: 'Copied artwork' });
assert.deepEqual([r.status, r.players, Number(r.refundedMicro), Number(r.sponsorRefundMicro)], ['deleted', 1, 5000000, 1000000]);
assert.equal(await usdc(ada), before + 5000000);
assert.equal(await usdc(creator), creatorBefore + 1000000);
d = await def(paid);
assert.deepEqual([d.published, d.definition.status, d.definition.deleteReason], [false, 'deleted', 'Copied artwork']);
await assert.rejects(() => comp(admin, 'delete', { competitionId: paid }), /already deleted/);
await assert.rejects(() => as(admin, `select public.ryvo_operation('moderate-competition',$1::jsonb) as data`, [JSON.stringify({ id: paid, published: true })]), /was deleted/);
await assert.rejects(() => enter(bola, paid), /unavailable/);
assert.equal((await as(ada, 'select count(*)::int as data from public.competitions where id=$1', [paid])), 0, 'Players no longer see it');
// Delete without refunds, on a free competition: nothing to refund, the prize goes back.
r = await comp(admin, 'delete', { competitionId: free, refund: false });
assert.deepEqual([r.players, Number(r.sponsorRefundMicro)], [0, 5000000]);
await assert.rejects(() => board(ada, 'state', { competitionId: free }), /unavailable/);


// --- 0026: custom fees in edits, starting credit, RYVO Credit → Universal pieces ---
const ed = await prepare(creator, draft(creator, 500)); await settle(ed);
await edit(creator, 'apply', { competitionId: ed.competitionId, fee: 1234 });
assert.equal((await def(ed.competitionId)).definition.fee, 1234);
await assert.rejects(() => edit(creator, 'apply', { competitionId: ed.competitionId, fee: 99 }), /\$1 to \$1,000/);

// Admin free competitions give each player 1,000 r/ (or the amount the admin sets).
const [dee, eve] = [5, 6].map(uid);
for (const [id, name] of [[dee, 'dee'], [eve, 'eve']]) await db.query('insert into auth.users(id,email,raw_user_meta_data) values($1,$2,$3)', [id, `${name}@example.invalid`, JSON.stringify({ username: name })]);
const gift1 = `custom-${crypto.randomUUID()}`;
await comp(admin, 'launch', { competitionId: gift1, draft: draft(admin, 0) });
assert.equal(Number((await def(gift1)).definition.joinCredits), 1000);
const deeBefore = await credits(dee);
assert.equal(Number((await comp(dee, 'join-free', { competitionId: gift1 })).credits), 1000);
assert.equal(await credits(dee), deeBefore + 1000);
await comp(dee, 'join-free', { competitionId: gift1 });
assert.equal(await credits(dee), deeBefore + 1000, 'Given once');
const gift2 = `custom-${crypto.randomUUID()}`;
await comp(admin, 'launch', { competitionId: gift2, draft: draft(admin, 0, { joinCredits: 2500 }) });
assert.equal(Number((await comp(eve, 'join-free', { competitionId: gift2 })).credits), 2500);
// A creator's free competition gives no credit (the creator sponsors the prize instead).
const cf = await prepare(creator, draft(creator, 0, { prizeMicro: 2000000, joinCredits: 5000 })); await settle(cf);
assert.equal(Number((await def(cf.competitionId)).definition.joinCredits), 0);
assert.equal(Number((await comp(eve, 'join-free', { competitionId: cf.competitionId })).credits), 0);

// Sealed Universal pieces for RYVO Credit, priced by the registration fee: $7.50, 10 pieces → 750 r/ × 2 = 1,500 r/.
await db.query(`update public.competitions set created_at=now()-interval '2 days'`); // stay under five launches a day
await assert.rejects(() => comp(ada, 'settings', { universalMultiplier: 3 }), /Administrator access required/);
assert.equal(Number((await comp(admin, 'settings', { universalMultiplier: 2 })).universalMultiplier), 2);
const shop = await prepare(creator, { ...draft(creator, 750), capacity: 2, winners: 1 }); await settle(shop);
const sid = shop.competitionId;
await settle(await enter(dee, sid));
s = await board(dee, 'state', { competitionId: sid });
assert.deepEqual([Number(s.universalPrice), s.sealed], [1500, 0]);
const wildBefore = s.universal;
await db.query('update public.wallets set credits=3000 where user_id=$1', [dee]);
await assert.rejects(() => board(dee, 'buy-universal', { competitionId: sid, requestId: crypto.randomUUID(), expectedPrice: 1000 }), /price changed/);
const rq = crypto.randomUUID();
assert.equal((await board(dee, 'buy-universal', { competitionId: sid, requestId: rq, expectedPrice: 1500 })).status, 'bought');
await board(dee, 'buy-universal', { competitionId: sid, requestId: rq });
assert.equal(await credits(dee), 1500, 'A retried request charges once');
s = await board(dee, 'state', { competitionId: sid });
assert.deepEqual([s.sealed, s.universal], [1, wildBefore], 'Sealed, not a wildcard');
// It stays on this board: not in the wallet list, not sellable, not usable elsewhere.
let ds = await uni(dee, 'state');
assert.deepEqual([ds.pieces.length, ds.boardPieces[0].count], [wildBefore, 1]);
const bound = (await db.query(`select id from public.ryvo_universal_entitlements where user_id=$1 and competition_id=$2`, [dee, sid])).rows[0].id;
await assert.rejects(() => uni(dee, 'offer', { id: bound, to: 'eve', price: 500 }), /already listed or offered/);
await assert.rejects(() => board(dee, 'buy-universal', { competitionId: gift1, requestId: crypto.randomUUID() }), /Free competitions/);
// Can't unlock before the round is live; never more sealed pieces than missing slots.
await assert.rejects(() => board(dee, 'unlock', { competitionId: sid, requestId: crypto.randomUUID() }), /Draws open/);
await db.query('update public.wallets set credits=100000 where user_id=$1', [dee]);
for (let i = 0; i < 9; i++) await board(dee, 'buy-universal', { competitionId: sid, requestId: crypto.randomUUID() });
await assert.rejects(() => board(dee, 'buy-universal', { competitionId: sid, requestId: crypto.randomUUID() }), /hold 10 sealed pieces for your 10 missing slots/);
// Live: each unlock takes a random copy from the remaining supply.
await settle(await enter(eve, sid));
assert.equal((await def(sid)).definition.status, 'active');
const got = [];
for (let i = 0; i < 10; i++) got.push((await board(dee, 'unlock', { competitionId: sid, requestId: crypto.randomUUID() })).piece);
s = await board(dee, 'state', { competitionId: sid });
assert.equal(s.sealed, 0);
assert.deepEqual([...s.pieces].sort(), [...got].sort());
assert.equal(s.remaining, 20 - 10, 'Unlocks use the shared supply');
assert.ok(new Set(got).size >= 2, 'Not the same piece every time');
await assert.rejects(() => board(dee, 'unlock', { competitionId: sid, requestId: crypto.randomUUID() }), /no sealed pieces/);
// The picker is uniform: across 20,000 picks from 10 values every value lands near 2,000.
const counts = (await db.query(`select v, count(*)::int n from (select public.ryvo_secure_below(10) v from generate_series(1,20000)) q group by v order by v`)).rows;
assert.equal(counts.length, 10);
for (const r of counts) assert.ok(r.n > 1750 && r.n < 2250, `value ${r.v}: ${r.n}`);
// When nothing is left, an unlock gives the credit back.
const tiny = await prepare(creator, { ...draft(creator, 750), capacity: 2, winners: 1 }); await settle(tiny);
await settle(await enter(dee, tiny.competitionId));
await board(dee, 'buy-universal', { competitionId: tiny.competitionId, requestId: crypto.randomUUID() });
await settle(await enter(eve, tiny.competitionId));
await db.query('select public.ryvo_board_supply_ready($1)', [tiny.competitionId]);
await db.query('update public.ryvo_board_supply set remaining=0 where competition_id=$1', [tiny.competitionId]);
const beforeRefund = await credits(dee);
assert.equal((await board(dee, 'unlock', { competitionId: tiny.competitionId, requestId: crypto.randomUUID() })).status, 'refunded');
assert.equal(await credits(dee), beforeRefund + 1500);

console.log('Free competitions, admin launches, custom fees, sponsored prizes, deletes, piece offers, starting credit and sealed pieces: all checks passed.');
