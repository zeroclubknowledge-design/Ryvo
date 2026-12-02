// Runs every migration in PGlite and checks the RYVO Wallet: deposits, paying
// entries/launches/PRO from it, swaps, username sends, withdrawals, and
// Universal pieces converting only to RYVO Token.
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

const uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [creator, ada, bola, cara] = [1, 2, 3, 4].map(uid);
for (const [id, name] of [[creator, 'creator'], [ada, 'ada'], [bola, 'bola'], [cara, 'cara']])
  await db.query('insert into auth.users(id,email,raw_user_meta_data) values($1,$2,$3)', [id, `${name}@example.invalid`, JSON.stringify({ username: name })]);
const b58 = () => { const a = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'; return Array.from({ length: 44 }, () => a[Math.floor(Math.random() * 58)]).join(''); };
const service = async (sql, params) => { await db.exec('set role service_role'); try { return (await db.query(sql, params)).rows[0]?.data; } finally { await db.exec('reset role'); } };
const as = async (id, sql, params) => { await db.exec('set role authenticated'); await db.query(`select set_config('request.jwt.claim.sub',$1,false)`, [id]); try { return (await db.query(sql, params)).rows[0]?.data; } finally { await db.exec('reset role'); } };
const wallet = (id, action, payload = {}) => as(id, 'select public.ryvo_wallet($1,$2::jsonb) as data', [action, JSON.stringify(payload)]);
const balance = async (id) => (await wallet(id, 'state')).availableMicro;
const credits = async (id) => Number((await db.query('select credits from public.wallets where user_id=$1', [id])).rows[0]?.credits ?? 0);
const deposit = async (id, micro) => {
  const d = await service('select public.ryvo_treasury_deposit_open($1,$2,null,$3,$4) as data', [id, 'wallet', micro, b58()]);
  return service('select public.ryvo_treasury_deposit_confirm($1,$2,$3) as data', [d.id, b58() + b58(), b58()]);
};

// Add: USDC from a Solana wallet lands in the RYVO Wallet, once.
await assert.rejects(() => service('select public.ryvo_treasury_deposit_open($1,$2,null,$3,$4) as data', [ada, 'wallet', 500000, b58()]), /at least 1 USDC/);
const d = await service('select public.ryvo_treasury_deposit_open($1,$2,null,$3,$4) as data', [ada, 'wallet', 30000000, b58()]);
const sig = b58() + b58();
assert.equal((await service('select public.ryvo_treasury_deposit_confirm($1,$2,$3) as data', [d.id, sig, b58()])).status, 'confirmed');
assert.equal((await service('select public.ryvo_treasury_deposit_confirm($1,$2,$3) as data', [d.id, sig, b58()])).status, 'confirmed');
assert.equal(await balance(ada), 30000000, 'Credited once');

// Launch and join from the RYVO Wallet: no Solana transaction, recorded like any payment.
const id = `custom-${crypto.randomUUID()}`, art = `${creator}/${crypto.randomUUID()}.jpg`;
await deposit(creator, 20000000);
const draft = { title: 'Mangrove', description: 'Mangrove roots at low tide, in ten pieces for two.', artist: 'Ada', fee: 200, capacity: 2, winners: 1, total: 10, artworkPath: art, coverPath: art };
await assert.rejects(() => wallet(creator, 'pay-competition', { kind: 'launch', competitionId: id, draft, expectedMicro: 1 }), /price changed/);
const launch = await wallet(creator, 'pay-competition', { kind: 'launch', competitionId: id, draft });
assert.equal(launch.status, 'paid');
assert.ok(await balance(creator) < 20000000);
const entry = await wallet(ada, 'pay-competition', { kind: 'entry', competitionId: id, expectedMicro: 2000000 });
assert.equal(entry.status, 'paid');
assert.equal(await balance(ada), 28000000);
assert.equal(await credits(ada), 2000, 'Entry credit issued');
assert.equal(Number((await db.query('select count(*) n from public.ryvo_entry_splits')).rows[0].n), 1, 'The entry is split like any other');
await assert.rejects(() => wallet(bola, 'pay-competition', { kind: 'entry', competitionId: id }), /RYVO Wallet has 0.00 USDC. You need 2.00 USDC/);

// Once every place is taken, paying from the RYVO Wallet is refused and nothing moves.
await deposit(bola, 5000000); await deposit(cara, 5000000);
assert.equal((await wallet(bola, 'pay-competition', { kind: 'entry', competitionId: id })).status, 'paid');
await assert.rejects(() => wallet(cara, 'pay-competition', { kind: 'entry', competitionId: id }), /closed/);
assert.equal(await balance(cara), 5000000, 'A full competition takes nothing');

// Swap: USDC to RYVO Credit at 1,000 r/ per $1, one way.
await assert.rejects(() => wallet(ada, 'swap', { amountMicro: 500000 }), /at least 1 USDC/);
await assert.rejects(() => wallet(ada, 'swap', { amountMicro: 1000001 }), /whole cents/);
assert.equal((await wallet(ada, 'swap', { amountMicro: 2500000 })).credits, 2500);
assert.deepEqual([await balance(ada), await credits(ada)], [25500000, 4500]);
await assert.rejects(() => wallet(ada, 'swap', { amountMicro: 999000000 }), /You need 999.00 USDC/);

// RYVO PRO from the RYVO Wallet, then free username sends between members.
await db.query('update public.ryvo_pro_settings set seats=3 where id=1');
await assert.rejects(() => wallet(ada, 'pay-pro', { handle: 'ada.pro', wallet: 'nope' }), /Connect the Solana wallet/);
const adaWallet = b58();
assert.equal((await wallet(ada, 'pay-pro', { handle: 'ada.pro', wallet: adaWallet })).status, 'paid');
assert.equal(await balance(ada), 15500000);
assert.equal((await db.query('select wallet from public.ryvo_pro_members where user_id=$1', [ada])).rows[0].wallet, adaWallet);
await deposit(bola, 10000000);
assert.equal((await wallet(bola, 'pay-pro', { handle: 'bola.pro', wallet: b58() })).status, 'paid');
await assert.rejects(() => wallet(cara, 'send', { handle: 'ada.pro', amountMicro: 1000000 }), /RYVO PRO feature/);
await assert.rejects(() => wallet(ada, 'send', { handle: 'bola.pro', amountMicro: 99000000 }), /You need 99.00 USDC/);
const sent = await wallet(ada, 'send', { handle: 'BOLA.PRO', amountMicro: 4250000, note: 'Thanks' });
assert.deepEqual([sent.status, sent.handle], ['sent', 'bola.pro']);
assert.deepEqual([await balance(ada), await balance(bola)], [11250000, 7250000]);
const inbox = (await as(bola, 'select public.ryvo_pro($1,$2::jsonb) as data', ['state', '{}'])).transfers;
assert.deepEqual([inbox[0].out, inbox[0].handle, inbox[0].amountMicro, inbox[0].note], [false, 'ada.pro', 4250000, 'Thanks']);
assert.equal((await wallet(bola, 'state')).handle, 'bola.pro');

// Withdraw: leaves the balance at once and waits in the treasury payout queue.
await assert.rejects(() => wallet(ada, 'withdraw', { amountMicro: 1000000, wallet: 'x' }), /valid Solana wallet/);
await assert.rejects(() => wallet(ada, 'withdraw', { amountMicro: 50000000, wallet: adaWallet }), /You need 50.00 USDC/);
const w = await wallet(ada, 'withdraw', { amountMicro: 5000000, wallet: adaWallet });
assert.equal(w.status, 'queued');
assert.equal(await balance(ada), 6250000);
const queued = (await db.query(`select * from public.ryvo_treasury_payouts where kind='withdraw'`)).rows;
assert.deepEqual([queued.length, Number(queued[0].amount_micro), queued[0].wallet, queued[0].asset], [1, 5000000, adaWallet, 'USDC']);
assert.equal((await wallet(ada, 'state')).withdrawals[0].status, 'queued');

// Universal pieces: never USDC. A sale pays the seller the RYVO Credit the buyer paid.
const universal = (who, action, payload = {}) => as(who, 'select public.ryvo_universal($1,$2::jsonb) as data', [action, JSON.stringify(payload)]);
const piece = (await universal(ada, 'state')).pieces[0];
await assert.rejects(() => universal(ada, 'to-usd', { id: piece.id }), /only be turned into RYVO Token/);
const before = { ada: await credits(ada), bola: await credits(bola), adaUsdc: await balance(ada) };
const { listingId } = await universal(ada, 'list', { id: piece.id, competitionId: id, price: 1500 });
await universal(bola, 'buy', { listingId });
assert.deepEqual([await credits(ada), await credits(bola)], [before.ada + 1500, before.bola - 1500]);
assert.equal(await balance(ada), before.adaUsdc, 'No USDC from a Universal sale');

// Only these functions touch balances.
await db.exec('set role authenticated');
await assert.rejects(() => db.query(`select public.ryvo_wallet_credit($1,1000000,'deposit','x')`, [ada]), /permission denied/);
await db.exec('reset role');
console.log('RYVO Wallet checks passed.');
