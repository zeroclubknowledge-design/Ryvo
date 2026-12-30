// Runs every migration in PGlite and checks creator edits: the lock once a
// player pays (rules only; words and artwork stay editable), the RYVO PRO free edits, the RYVO Credit edit fee, the launch
// fee difference, the admin's entry-fee options and the old-price guard.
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
const [creator, pro, ada, bola, admin] = [1, 2, 3, 4, 5].map(uid);
for (const [id, name] of [[creator, 'creator'], [pro, 'prodesk'], [ada, 'ada'], [bola, 'bola'], [admin, 'admin']])
  await db.query('insert into auth.users(id,email,raw_user_meta_data) values($1,$2,$3)', [id, `${name}@example.invalid`, JSON.stringify({ username: name, name })]);
await db.query(`insert into public.ryvo_staff(user_id,role) values($1,'admin')`, [admin]);
const b58 = () => { const a = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'; return Array.from({ length: 44 }, () => a[Math.floor(Math.random() * 58)]).join(''); };
const service = async (sql, params) => { await db.exec('set role service_role'); try { return (await db.query(sql, params)).rows[0]?.data; } finally { await db.exec('reset role'); } };
const as = async (id, sql, params) => { await db.exec(id ? 'set role authenticated' : 'set role anon'); await db.query(`select set_config('request.jwt.claim.sub',$1,false)`, [id ?? '']); try { return (await db.query(sql, params)).rows[0]?.data; } finally { await db.exec('reset role'); } };
const edit = (id, action, payload = {}) => as(id, 'select public.ryvo_competition_edit($1,$2::jsonb) as data', [action, JSON.stringify(payload)]);
const credits = async (id) => Number((await db.query('select credits from public.wallets where user_id=$1', [id])).rows[0]?.credits ?? 0);
const usdc = async (id) => Number((await db.query('select available_micro from public.ryvo_usdc_earnings where user_id=$1', [id])).rows[0]?.available_micro ?? 0);
const def = async (id) => (await db.query('select definition from public.competitions where id=$1', [id])).rows[0].definition;
const draft = (who, fee, capacity = 10, winners = 1) => { const art = `${who}/${crypto.randomUUID()}.jpg`; return { title: 'Delta', description: 'A river delta at dawn, in ten pieces for ten players.', artist: 'Ada', fee, capacity, winners, total: 10, artworkPath: art, coverPath: art }; };
const prepareLaunch = (who, fee, capacity, winners) => { const id = `custom-${crypto.randomUUID()}`; return service('select public.ryvo_prepare_competition_payment($1,$2,$3,$4::jsonb,$5) as data', [who, 'launch', id, JSON.stringify(draft(who, fee, capacity, winners)), b58()]).then(p => ({ ...p, competitionId: id })); };
const launch = async (who, fee, capacity, winners) => { const p = await prepareLaunch(who, fee, capacity, winners); await service('select public.ryvo_settle_competition_payment($1,$2,$3) as data', [p.id, b58() + b58(), b58()]); return p.competitionId; };
const enter = async (who, comp) => { const p = await service('select public.ryvo_prepare_competition_payment($1,$2,$3,null,$4) as data', [who, 'entry', comp, b58()]); return p; };
const settle = (p) => service('select public.ryvo_settle_competition_payment($1,$2,$3) as data', [p.id, b58() + b58(), b58()]);

// Anyone can read the rules; the defaults match the old fixed list.
const rules = await as(null, 'select public.ryvo_competition_rules() as data');
assert.deepEqual([rules.feeOptions, rules.editFeeCredits, rules.proFreeEdits], [[200, 500, 1000, 2000], 500, 3]);

// A $10 competition, 10 players, 1 winner: launch fee $1.23 (5 copies of each piece).
const comp = await launch(creator, 1000, 10, 1);
assert.equal(Number((await def(comp)).launchFeeMicro), 1230000);

// Only the creator may edit; the quote shows the cost without changing anything.
await assert.rejects(() => edit(ada, 'quote', { competitionId: comp }), /only edit competitions you created/);
await assert.rejects(() => edit(null, 'quote', { competitionId: comp }));
let q = await edit(creator, 'quote', { competitionId: comp, fee: 500, capacity: 5 });
assert.deepEqual([q.allowed, q.pro, q.creditFee, q.changed, q.newLaunchMicro, q.deltaMicro], [true, false, 500, true, 1170000, -60000]);
assert.equal((await def(comp)).fee, 1000, 'A quote changes nothing');

// Without PRO the edit costs 500 r/.
await assert.rejects(() => edit(creator, 'apply', { competitionId: comp, fee: 500, capacity: 5 }), /costs 500 r\/\. You have 0 r\//);
await db.query('insert into public.wallets(user_id,credits) values($1,5000) on conflict(user_id) do update set credits=5000', [creator]);
await assert.rejects(() => edit(creator, 'apply', { competitionId: comp, fee: 500, capacity: 5, expectedCredits: 0 }), /cost of this edit changed/);
let r = await edit(creator, 'apply', { competitionId: comp, fee: 500, capacity: 5, title: 'Delta at dawn', expectedCredits: 500, expectedDeltaMicro: -60000 });
assert.equal(r.status, 'saved');
let d = await def(comp);
assert.deepEqual([d.fee, d.capacity, d.title, Number(d.launchFeeMicro), d.edits], [500, 5, 'Delta at dawn', 1170000, 1]);
assert.equal(d.prize, Math.round(500 * 5 * Number(d.winnerShare) / 100), 'Prize pool follows the new fee and players');
assert.equal(await credits(creator), 4500);
assert.equal(await usdc(creator), 60000, 'The cheaper launch fee comes back to the RYVO Wallet');
await assert.rejects(() => edit(creator, 'apply', { competitionId: comp, fee: 500, capacity: 5, title: 'Delta at dawn' }), /Nothing has changed/);

// Bad values are refused.
await assert.rejects(() => edit(creator, 'apply', { competitionId: comp, fee: 50 }), /\$1 to \$1,000/);
await assert.rejects(() => edit(creator, 'apply', { competitionId: comp, winners: 9 }), /Winner slots/);
await assert.rejects(() => edit(creator, 'apply', { competitionId: comp, title: 'No' }), /3 to 70/);

// A bigger game costs more: the difference comes from the RYVO Wallet.
await assert.rejects(() => edit(creator, 'apply', { competitionId: comp, capacity: 100 }), /Your RYVO Wallet has/);
assert.equal(await credits(creator), 4500, 'A failed edit charges nothing');

// A player mid-checkout blocks edits; an old checkout can never join at the old price.
const pending = await enter(ada, comp);
q = await edit(creator, 'quote', { competitionId: comp, fee: 200 });
assert.equal(q.allowed, false); assert.match(q.reason, /paying to join right now/);
await db.query(`update public.ryvo_competition_payments set created_at=now()-interval '30 minutes' where id=$1`, [pending.id]);
await edit(creator, 'apply', { competitionId: comp, fee: 200 });
assert.equal((await db.query('select status from public.ryvo_competition_payments where id=$1', [pending.id])).rows[0].status, 'expired');
assert.equal((await settle(pending)).status, 'refund_due', 'Paid the old $5 after the price became $2');
assert.equal((await def(comp)).joined, 0);

// Once a player pays the current price, the rules are locked; the title, story and artwork are not.
const paid = await enter(bola, comp);
assert.equal(Number(paid.amountMicro), 2000000);
assert.equal((await settle(paid)).status, 'paid');
q = await edit(creator, 'quote', { competitionId: comp, fee: 500 });
assert.equal(q.allowed, false); assert.match(q.reason, /entry fee, players and winner slots are locked/); assert.equal(q.locked, true);
await assert.rejects(() => edit(creator, 'apply', { competitionId: comp, fee: 500 }), /are locked/);
await assert.rejects(() => edit(creator, 'apply', { competitionId: comp, capacity: 20 }), /are locked/);
const before = await def(comp);
const newArt = `${creator}/${crypto.randomUUID()}.png`;
q = await edit(creator, 'quote', { competitionId: comp, title: 'Delta at Dusk', description: 'The same river delta, now at dusk, in ten pieces for ten players.', artworkPath: newArt });
assert.deepEqual([q.allowed, q.changed, q.locked, q.artLocked, q.prize], [true, true, true, false, before.prize]);
r = await edit(creator, 'apply', { competitionId: comp, title: 'Delta at Dusk', description: 'The same river delta, now at dusk, in ten pieces for ten players.', artworkPath: newArt });
assert.equal(r.status, 'saved');
const after = await def(comp);
assert.deepEqual([after.title, after.theme, after.artworkKey, after.coverKey], ['Delta at Dusk', `art:${newArt}`, newArt, newArt], 'A new artwork also becomes the cover unless one is given');
assert.deepEqual([after.fee, after.capacity, after.winners, after.prize, after.joined, after.launchFeeMicro], [before.fee, before.capacity, before.winners, before.prize, before.joined, before.launchFeeMicro], 'Rules, prize and seats untouched');
await assert.rejects(() => edit(creator, 'apply', { competitionId: comp, artworkPath: `${ada}/${crypto.randomUUID()}.png` }), /Upload the artwork again/);
// Once the draws start, the artwork is locked too; the words can still change.
await db.query(`update public.competitions set definition=definition||'{"status":"active"}'::jsonb where id=$1`, [comp]);
q = await edit(creator, 'quote', { competitionId: comp, artworkPath: `${creator}/${crypto.randomUUID()}.png` });
assert.equal(q.allowed, false); assert.match(q.reason, /artwork is locked/);
r = await edit(creator, 'apply', { competitionId: comp, title: 'Delta, Live' });
assert.equal((await def(comp)).title, 'Delta, Live');
await db.query(`update public.competitions set definition=definition||'{"status":"ended"}'::jsonb where id=$1`, [comp]);
await assert.rejects(() => edit(creator, 'apply', { competitionId: comp, title: 'Delta, Over' }), /has ended/);

// RYVO PRO: three free edits per competition, then the normal fee.
const pp = await service('select public.ryvo_pro_prepare($1,$2,$3) as data', [pro, 'pro.desk', b58()]);
await service('select public.ryvo_pro_settle($1,$2,$3) as data', [pp.id, b58() + b58(), b58()]);
const proComp = await launch(pro, 1000, 10, 1);
const start = await credits(pro);
for (const [i, title] of ['One', 'Two', 'Three'].map((t, i) => [i, `Delta ${t}`])) {
  q = await edit(pro, 'quote', { competitionId: proComp, title });
  assert.deepEqual([q.pro, q.creditFee, q.freeLeft], [true, 0, 3 - i]);
  r = await edit(pro, 'apply', { competitionId: proComp, title });
  assert.equal(r.freeLeft, 2 - i);
}
assert.equal(await credits(pro), start, 'Free edits cost nothing');
q = await edit(pro, 'quote', { competitionId: proComp, title: 'Delta Four' });
assert.deepEqual([q.creditFee, q.freeLeft], [500, 0]);
await edit(pro, 'apply', { competitionId: proComp, title: 'Delta Four' });
assert.equal(await credits(pro), start - 500);

// Admin: entry-fee options, edit fee and free PRO edits.
await assert.rejects(() => edit(creator, 'settings', { feeOptions: [100] }), /Administrator access required/);
await assert.rejects(() => edit(admin, 'settings', { feeOptions: [] }), /1 to 8 entry fees/);
await assert.rejects(() => edit(admin, 'settings', { feeOptions: [50] }), /between \$1 and \$100/);
const saved = await edit(admin, 'settings', { feeOptions: [500, 100, 200, 200], editFeeCredits: 1500, proFreeEdits: 2 });
assert.deepEqual([saved.feeOptions, saved.editFeeCredits, saved.proFreeEdits], [[100, 200, 500], 1500, 2]);
assert.ok((await prepareLaunch(creator, 1000)).amountMicro > 0, 'Quick picks only: any fee from $1 to $1,000 can be typed');
const cheap = await launch(creator, 100, 10, 1);
assert.equal((await def(cheap)).fee, 100);
assert.equal((await edit(creator, 'quote', { competitionId: cheap, title: 'Small delta' })).creditFee, 1500);
// A competition keeps its own fee even if it's no longer offered.
assert.equal((await edit(pro, 'quote', { competitionId: proComp, title: 'Delta Five' })).allowed, true);

console.log('Competition edit checks passed.');
