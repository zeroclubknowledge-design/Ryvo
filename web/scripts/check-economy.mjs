// Runs every migration in PGlite and checks the competition money split,
// Universal piece swaps and listings, and the admin economy report.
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

const [admin, creator, seller, buyer] = [1, 2, 3, 4].map(n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`);
for (const id of [admin, creator, seller, buyer]) await db.query('insert into auth.users(id,email) values($1,$2)', [id, `${id.slice(-1)}@example.invalid`]);
await db.query(`insert into public.ryvo_staff(user_id,role) values($1,'admin')`, [admin]);
const b58 = () => { const a = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'; return Array.from({ length: 44 }, () => a[Math.floor(Math.random() * 58)]).join(''); };
const service = async (sql, params) => { await db.exec('set role service_role'); try { return (await db.query(sql, params)).rows[0]?.data; } finally { await db.exec('reset role'); } };
const as = async (id, sql, params = []) => { await db.exec('set role authenticated'); await db.query(`select set_config('request.jwt.claim.sub',$1,false)`, [id]); try { return (await db.query(sql, params)).rows[0]?.data; } finally { await db.exec('reset role'); } };
const universal = (id, action, payload = {}) => as(id, 'select public.ryvo_universal($1,$2::jsonb) as data', [action, JSON.stringify(payload)]);
const economy = (id, action, payload = {}) => as(id, 'select public.ryvo_economy($1,$2::jsonb) as data', [action, JSON.stringify(payload)]);
const share = async (p, w) => Number((await db.query('select public.ryvo_winner_share($1,$2) v', [p, w])).rows[0].v);

// Prize allocation follows the platform phase, independent of winner count.
for(const [players,winners] of [[1000,10],[100,10],[4,1],[2,1],[10,9]])assert.equal(await share(players,winners),30);
// Launch a 4-player, 1-winner, $10 competition and fill it.
const id = `custom-${crypto.randomUUID()}`;
const art = `${creator}/${crypto.randomUUID()}.jpg`;
const launch = await service('select public.ryvo_prepare_competition_payment($1,$2,$3,$4::jsonb,$5) as data',
  [creator, 'launch', id, JSON.stringify({ title: 'Harbour at dusk', description: 'A quiet harbour painted at the last light of day.', artist: 'Ada', fee: 1000, capacity: 4, winners: 1, total: 12, artworkPath: art, coverPath: art }), b58()]);
await service('select public.ryvo_settle_competition_payment($1,$2,$3) as data', [launch.id, b58() + b58(), b58()]);
const def = (await db.query('select definition from public.competitions where id=$1', [id])).rows[0].definition;
assert.equal(Number(def.winnerShare), 30); assert.equal(def.prize, 1200, 'Phase 1 prize pool is 30% of $40 = $12');
for (const player of [seller, buyer]) {
  const entry = await service('select public.ryvo_prepare_competition_payment($1,$2,$3,null,$4) as data', [player, 'entry', id, b58()]);
  await service('select public.ryvo_settle_competition_payment($1,$2,$3) as data', [entry.id, b58() + b58(), b58()]);
}
const [split] = (await db.query('select * from public.ryvo_entry_splits limit 1')).rows;
assert.deepEqual([split.amount_micro, split.winners_micro, split.creator_micro, split.ryvo_micro, split.referral_reserve_micro, split.pool_micro].map(Number),
  [10_000_000, 3_000_000, 1_000_000, 6_000_000, 0, 0], '$10 entry: 30% winners, 10% creator, 10% RYVO + 50% unassigned referrals to RYVO');

// Admin report: only admins, with the totals that add up.
await assert.rejects(() => economy(creator, 'report'), /Administrator/);
const report = await economy(admin, 'report');
assert.equal(report.totals.entries, 2); assert.equal(report.totals.pool, 0); assert.equal(report.launchFees, launch.amountMicro);
assert.equal(report.competitions[0].poolMicro, 0);

// Universal pieces: everyone has a welcome piece; give the seller eleven more.
for (let n = 1; n <= 11; n++) await db.query(`insert into public.ryvo_universal_entitlements(user_id,source,source_reference,issued_at,expires_at) values($1,'referral',$2,now(),now()+interval '720 hours')`, [seller, `test:${n}`]);
let state = await universal(seller, 'state');
assert.equal(state.pieces.length, 12); assert.equal(Number(state.tokenRate), 0.1); assert.equal(state.tokenBatch, 10); assert.equal(state.usdCents, undefined, 'No USD price: pieces never become USDC');
assert.deepEqual(state.competitions.map(c => c.id), [id]);

// Tokens: 10 Universal pieces make 1 RYVO Token, whatever the demand.
await economy(admin, 'save-settings', { tokenDemandTarget: 1, universalUsdCents: 75 });
const t1 = await universal(seller, 'to-token', {});
assert.deepEqual([t1.tokenMicro, t1.pieces], [1_000_000, 10]);
assert.equal((await universal(seller, 'state')).pieces.length, 2, 'Ten pieces were used');
await assert.rejects(() => universal(seller, 'to-token', {}), /You need 10 Universal pieces/);
await assert.rejects(() => universal(buyer, 'to-token', {}), /You have 1/);
await assert.rejects(() => universal(seller, 'list', { id: state.pieces[0].id, competitionId: id, price: 500 }), /no longer available/, 'A piece is spent once');

// Universal pieces never become USDC.
const usdPiece = (await universal(creator, 'state')).pieces[0];
await assert.rejects(() => universal(creator, 'to-usd', { id: usdPiece.id, expectedCents: 75 }), /only be turned into RYVO Token/);

// List in the competition marketplace; another player buys it with RYVO Credit.
const piece = (await universal(seller, 'state')).pieces[0];
await assert.rejects(() => universal(creator, 'buy', { listingId: crypto.randomUUID() }), /already been sold/);
const sellerCredits = Number((await db.query('select credits from public.wallets where user_id=$1', [seller])).rows[0]?.credits ?? 0);
const { listingId } = await universal(seller, 'list', { id: piece.id, competitionId: id, price: 1000 });
await assert.rejects(() => universal(seller, 'list', { id: piece.id, competitionId: id, price: 900 }), /already listed/);
assert.equal((await universal(buyer, 'market', { competitionId: id })).length, 1);
await assert.rejects(() => universal(creator, 'buy', { listingId }), /Join this competition/);
await universal(buyer, 'buy', { listingId });
await assert.rejects(() => universal(buyer, 'buy', { listingId }), /already been sold/, 'Sold once');
assert.equal(Number((await db.query('select credits from public.wallets where user_id=$1', [buyer])).rows[0].credits), 9000, 'Buyer pays 1,000 r/');
assert.equal(Number((await db.query('select credits from public.wallets where user_id=$1', [seller])).rows[0].credits), sellerCredits + 1000, 'Seller gets the 1,000 r/ the buyer paid');
assert.equal(Number((await db.query('select coalesce(sum(available_micro),0) n from public.ryvo_usdc_earnings where user_id=$1', [seller])).rows[0].n), 0, 'and no USDC');
assert.equal((await universal(buyer, 'state')).pieces.length, 2, 'Buyer now holds the bought piece too');

const after = await economy(admin, 'report');
assert.equal(after.universal.sold, 1); assert.equal(after.universal.usdMicro, 0); assert.equal(after.settings.universalUsdCents, 75);
console.log('Economy checks passed.');
