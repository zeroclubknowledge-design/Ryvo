// Runs every migration in PGlite and checks RYVO PRO: seats, payment, perks,
// usernames, monthly credits, the revenue share, transfers and referral codes.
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
const [creator, ada, bola, cara, dayo] = [1, 2, 3, 4, 5].map(uid);
for (const [id, name] of [[creator, 'creator'], [ada, 'ada'], [bola, 'bola'], [cara, 'cara'], [dayo, 'dayo']])
  await db.query('insert into auth.users(id,email,raw_user_meta_data) values($1,$2,$3)', [id, `${name}@example.invalid`, JSON.stringify({ username: name, name: name.toUpperCase() })]);
const b58 = () => { const a = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'; return Array.from({ length: 44 }, () => a[Math.floor(Math.random() * 58)]).join(''); };
const service = async (sql, params) => { await db.exec('set role service_role'); try { return (await db.query(sql, params)).rows[0]?.data; } finally { await db.exec('reset role'); } };
const as = async (id, sql, params) => { await db.exec('set role authenticated'); await db.query(`select set_config('request.jwt.claim.sub',$1,false)`, [id ?? '']); try { return (await db.query(sql, params)).rows[0]?.data; } finally { await db.exec('reset role'); } };
const pro = (id, action, payload = {}) => as(id, 'select public.ryvo_pro($1,$2::jsonb) as data', [action, JSON.stringify(payload)]);
const wallet = async (id) => (await db.query('select credits::bigint c, tokens::bigint t from public.wallets where user_id=$1', [id])).rows[0] ?? { c: 0, t: 0 };
const join = async (who, handle) => {
  const p = await service('select public.ryvo_pro_prepare($1,$2,$3) as data', [who, handle, b58()]);
  return service('select public.ryvo_pro_settle($1,$2,$3) as data', [p.id, b58() + b58(), b58()]);
};

// Public seat count; two seats for this test.
await db.query('update public.ryvo_pro_settings set seats=2 where id=1');
assert.deepEqual([(await pro(null, 'seats')).left, (await pro(null, 'seats')).priceMicro], [2, 10000000]);
await assert.rejects(() => pro(null, 'state'), /Sign in/);

// Usernames: format, other players' profile names, then claimed handles.
await assert.rejects(() => service('select public.ryvo_pro_prepare($1,$2,$3) as data', [ada, 'A!', b58()]), /isn't available/);
await assert.rejects(() => service('select public.ryvo_pro_prepare($1,$2,$3) as data', [ada, 'bola', b58()]), /isn't available/, "Another player's profile name");
assert.equal((await pro(ada, 'available', { handle: 'ada.pays' })).free, true);

// Joining: seat, username, 100 tokens and the first 20,000 r/.
const a = await join(ada, 'Ada.Pays');
assert.deepEqual([a.status, a.seat, a.handle], ['paid', 1, 'ada.pays']);
assert.deepEqual([Number((await wallet(ada)).t), Number((await wallet(ada)).c)], [100, 20000]);
let s = await pro(ada, 'state');
assert.deepEqual([s.member.seat, s.member.handle, s.member.active, s.member.creditMonths, s.left], [1, 'ada.pays', true, 1, 1]);
assert.equal(Math.round((Date.parse(s.member.endsAt) - Date.parse(s.member.startsAt)) / 86400000), 90, '1 month + 2 free months');
await assert.rejects(() => service('select public.ryvo_pro_prepare($1,$2,$3) as data', [ada, 'ada2', b58()]), /already a RYVO PRO member/);
await assert.rejects(() => service('select public.ryvo_pro_prepare($1,$2,$3) as data', [bola, 'ada.pays', b58()]), /isn't available/);

// A settle replay changes nothing.
const payId = (await db.query('select payment_id from public.ryvo_pro_members where user_id=$1', [ada])).rows[0].payment_id;
assert.equal((await service('select public.ryvo_pro_settle($1,$2,$3) as data', [payId, b58(), b58()])).status, 'paid');
assert.equal(Number((await wallet(ada)).t), 100);

// Seats run out: a payment that lands after the last seat is kept for a refund.
const bp = await service('select public.ryvo_pro_prepare($1,$2,$3) as data', [bola, 'bola.b', b58()]);
const cp = await service('select public.ryvo_pro_prepare($1,$2,$3) as data', [cara, 'cara.c', b58()]);
assert.equal((await service('select public.ryvo_pro_settle($1,$2,$3) as data', [bp.id, b58() + b58(), b58()])).seat, 2);
assert.equal((await service('select public.ryvo_pro_settle($1,$2,$3) as data', [cp.id, b58() + b58(), b58()])).status, 'refund_due');
await assert.rejects(() => service('select public.ryvo_pro_prepare($1,$2,$3) as data', [dayo, 'dayo.d', b58()]), /All 2 RYVO PRO seats/);
assert.equal(Number((await wallet(cara)).t), 0);

// Monthly credits: month 2 after 30 days, month 3 after 60, never a 4th.
await db.query(`update public.ryvo_pro_members set starts_at=now()-interval '61 days', ends_at=now()+interval '29 days' where user_id=$1`, [ada]);
await pro(ada, 'state');
assert.equal(Number((await wallet(ada)).c), 60000);
await db.query(`update public.ryvo_pro_members set starts_at=now()-interval '200 days', ends_at=now()-interval '110 days' where user_id=$1`, [ada]);
await pro(ada, 'state');
assert.equal(Number((await wallet(ada)).c), 60000, 'Three monthly gifts only');
assert.equal((await pro(ada, 'state')).member.active, false);

// Revenue share: last month's Ryvo revenue, 5%, equal split among members active then.
await db.exec('delete from public.ryvo_pro_revenue_shares; delete from public.ryvo_pro_revenue_months;');
await db.query(`update public.ryvo_pro_members set starts_at=date_trunc('month',now())-interval '1 month'+interval '2 days', ends_at=date_trunc('month',now())+interval '60 days'`);
const comp = `custom-${crypto.randomUUID()}`, art = `${creator}/${crypto.randomUUID()}.jpg`;
const launch = await service('select public.ryvo_prepare_competition_payment($1,$2,$3,$4::jsonb,$5) as data', [creator, 'launch', comp,
  JSON.stringify({ title: 'Delta', description: 'A river delta at dawn, in ten pieces for ten players.', artist: 'Ada', fee: 1000, capacity: 10, winners: 1, total: 10, artworkPath: art, coverPath: art }), b58()]);
await service('select public.ryvo_settle_competition_payment($1,$2,$3) as data', [launch.id, b58() + b58(), b58()]);
const entry = await service('select public.ryvo_prepare_competition_payment($1,$2,$3,null,$4) as data', [dayo, 'entry', comp, b58()]);
await service('select public.ryvo_settle_competition_payment($1,$2,$3) as data', [entry.id, b58() + b58(), b58()]);
await db.query(`update public.ryvo_competition_payments set created_at=date_trunc('month',now())-interval '10 days'`);
const ryvoShare = Number((await db.query('select ryvo_micro from public.ryvo_entry_splits where payment_id=$1', [entry.id])).rows[0].ryvo_micro);
const revenue = ryvoShare + Number(launch.amountMicro);
await pro(bola, 'state');
const month = (await db.query(`select * from public.ryvo_pro_revenue_months where month=(date_trunc('month',now())-interval '1 month')::date`)).rows[0];
assert.deepEqual([Number(month.revenue_micro), Number(month.pool_micro), month.members, Number(month.per_member_micro)],
  [revenue, Math.floor(revenue * 0.05), 2, Math.floor(Math.floor(revenue * 0.05) / 2)]);
assert.equal(Number((await db.query('select available_micro from public.ryvo_usdc_earnings where user_id=$1', [ada])).rows[0].available_micro), Number(month.per_member_micro));
await pro(ada, 'state');
assert.equal(Number((await db.query('select count(*) n from public.ryvo_pro_revenue_shares')).rows[0].n), 2, 'Each month is paid once');
assert.equal((await pro(ada, 'state')).member.revenueMicro, Number(month.per_member_micro));

// Username transfers: members only, to an active member, sane amounts.
await assert.rejects(() => service('select public.ryvo_pro_transfer_open($1,$2,$3,$4,$5,$6) as data', [dayo, 'ada.pays', 1000000, b58(), null, b58()]), /RYVO PRO feature/);
await assert.rejects(() => service('select public.ryvo_pro_transfer_open($1,$2,$3,$4,$5,$6) as data', [ada, 'nobody', 1000000, b58(), null, b58()]), /No RYVO PRO member/);
await assert.rejects(() => service('select public.ryvo_pro_transfer_open($1,$2,$3,$4,$5,$6) as data', [ada, 'ada.pays', 1000000, b58(), null, b58()]), /yourself/);
await assert.rejects(() => service('select public.ryvo_pro_transfer_open($1,$2,$3,$4,$5,$6) as data', [ada, 'bola.b', 5, b58(), null, b58()]), /0.01 to 10,000/);
const bolaWallet = (await db.query('select wallet from public.ryvo_pro_members where user_id=$1', [bola])).rows[0].wallet;
const t = await service('select public.ryvo_pro_transfer_open($1,$2,$3,$4,$5,$6) as data', [ada, 'BOLA.B', 2500000, b58(), 'Lunch', b58()]);
assert.deepEqual([t.toWallet, t.handle, t.amountMicro], [bolaWallet, 'bola.b', 2500000]);
const sig = b58() + b58();
assert.equal((await service('select public.ryvo_pro_transfer_sent($1,$2) as data', [t.id, sig])).status, 'sent');
assert.equal((await service('select public.ryvo_pro_transfer_sent($1,$2) as data', [t.id, b58()])).signature, sig, 'Recorded once');
const inbox = (await pro(bola, 'state')).transfers;
assert.deepEqual([inbox[0].out, inbox[0].handle, inbox[0].amountMicro, inbox[0].note], [false, 'ada.pays', 2500000, 'Lunch']);
assert.equal((await pro(ada, 'lookup', { handle: 'bola.b' })).name, 'BOLA');
assert.equal(await pro(ada, 'lookup', { handle: 'cara.c' }), null);

// A member whose username was taken meanwhile claims another.
await db.query('update public.ryvo_pro_members set handle=null where user_id=$1', [bola]);
await assert.rejects(() => pro(bola, 'set-handle', { handle: 'ada.pays' }), /isn't available/);
assert.equal((await pro(bola, 'set-handle', { handle: 'bola.new' })).handle, 'bola.new');
await assert.rejects(() => pro(bola, 'set-handle', { handle: 'bola.x' }), /already claimed/);

// Referral codes after sign-up, until the first paid entry.
const apply = (id, code) => as(id, 'select public.ryvo_apply_referral($1) as data', [code]);
await assert.rejects(() => apply(cara, 'cara'), /your own code/);
await assert.rejects(() => apply(cara, 'ghost'), /No player uses that code/);
assert.equal((await as(cara, 'select public.ryvo_my_referrer() as data')).canAdd, true);
assert.equal((await apply(cara, 'ADA')).username, 'ada');
assert.equal((await apply(cara, 'bola')).username, 'ada', 'The first code stays');
assert.equal((await as(cara, 'select public.ryvo_my_referrer() as data')).canAdd, false);
await assert.rejects(() => apply(dayo, 'ada'), /before your first paid entry/);

// Tables are reachable only through these functions.
await db.exec('set role authenticated');
for (const table of ['ryvo_pro_members', 'ryvo_pro_payments', 'ryvo_pro_transfers'])
  await assert.rejects(() => db.query(`select * from public.${table}`), /permission denied/);
await assert.rejects(() => db.query(`select public.ryvo_pro_settle($1,'x','y')`, [payId]), /permission denied/);
await db.exec('reset role');
console.log('RYVO PRO checks passed.');
