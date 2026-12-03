// Runs every migration in PGlite and checks tasks and RYVO Credit airdrops:
// claims, admin review, one reward per task per player, and airdrops.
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
await db.exec(await readFile(new URL('202612030024_tasks_airdrops.sql', dir), 'utf8'));

const uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [ada, bola, chi, admin] = [1, 2, 3, 9].map(uid);
for (const [id, name] of [[ada, 'ada'], [bola, 'bola'], [chi, 'chi'], [admin, 'admin']])
  await db.query('insert into auth.users(id,email,raw_user_meta_data) values($1,$2,$3)', [id, `${name}@example.invalid`, JSON.stringify({ username: name })]);
await db.query(`insert into public.ryvo_staff(user_id,role) values($1,'admin')`, [admin]);
const call = async (id, action, payload = {}) => {
  await db.exec(id ? 'set role authenticated' : 'set role anon');
  await db.query(`select set_config('request.jwt.claim.sub',$1,false)`, [id ?? '']);
  try { return (await db.query('select public.ryvo_tasks($1,$2::jsonb) as data', [action, JSON.stringify(payload)])).rows[0].data; }
  finally { await db.exec('reset role'); }
};
const credits = async (id) => Number((await db.query('select credits from public.wallets where user_id=$1', [id])).rows[0]?.credits ?? 0);
const history = async (id) => (await db.query(`select label,amount::int from public.wallet_entries where user_id=$1 and currency='RYVO' order by date`, [id])).rows;

// The two launch tasks exist (once, even after a rerun) but stay hidden until they have a link and are switched on.
let a = await call(admin, 'admin');
assert.deepEqual(a.tasks.map(t => [t.title, t.active, t.reward]), [['Follow RYVO on X', false, 500], ['Repost the pinned post', false, 500]]);
assert.equal((await call(null, 'list')).tasks.length, 0);
const [follow, repost] = a.tasks;
await assert.rejects(() => call(admin, 'save-task', { ...follow, active: true, actionUrl: '' }), /Add the X link/);
await assert.rejects(() => call(ada, 'save-task', { ...follow, active: true }), /Administrator access required/);
await call(admin, 'save-task', { ...follow, actionUrl: 'https://x.com/ryvo', active: true });
a = await call(admin, 'save-task', { ...repost, actionUrl: 'https://x.com/ryvo/status/1', reward: 750, active: true });
let list = await call(null, 'list');
assert.deepEqual(list.tasks.map(t => [t.title, t.reward, t.claim]), [['Follow RYVO on X', 500, null], ['Repost the pinned post', 750, null]]);

// A player claims; nothing is paid until an admin approves.
await assert.rejects(() => call(null, 'claim', { taskId: follow.id, xUsername: 'ada' }), /Sign in/);
await assert.rejects(() => call(ada, 'claim', { taskId: follow.id, xUsername: 'not valid!' }), /X username/);
list = await call(ada, 'claim', { taskId: follow.id, xUsername: '@Ada_Art' });
assert.deepEqual([list.tasks[0].claim.status, list.xUsername], ['pending', 'ada_art']);
await assert.rejects(() => call(ada, 'claim', { taskId: follow.id, xUsername: 'ada_art' }), /already waiting/);
assert.equal(await credits(ada), 0);
assert.equal((await call(admin, 'queue')).pending, 1);

// Approve: the reward lands once, with a history line.
a = await call(admin, 'admin');
const claim = a.claims.find(c => c.xUsername === 'ada_art');
assert.deepEqual([claim.task, claim.ryvoUsername, claim.reward], ['Follow RYVO on X', 'ada', 500]);
await assert.rejects(() => call(ada, 'review', { claimId: claim.id, decision: 'approve' }), /Administrator access required/);
await call(admin, 'review', { claimId: claim.id, decision: 'approve' });
assert.equal(await credits(ada), 500);
await assert.rejects(() => call(admin, 'review', { claimId: claim.id, decision: 'approve' }), /already been reviewed/);
await assert.rejects(() => call(ada, 'claim', { taskId: follow.id, xUsername: 'ada_art' }), /already been rewarded/);
assert.equal(await credits(ada), 500, 'Paid once');
assert.equal((await call(admin, 'queue')).pending, 0);

// Reject: the player sees the note and can try again.
await call(bola, 'claim', { taskId: repost.id, xUsername: 'bola' });
let c2 = (await call(admin, 'admin')).claims.find(c => c.xUsername === 'bola');
await call(admin, 'review', { claimId: c2.id, decision: 'reject', note: 'We could not find your repost.' });
list = await call(bola, 'list');
assert.deepEqual([list.tasks[1].claim.status, list.tasks[1].claim.note], ['rejected', 'We could not find your repost.']);
await call(bola, 'claim', { taskId: repost.id, xUsername: 'bola', proofUrl: 'https://x.com/bola/status/2' });
c2 = (await call(admin, 'admin')).claims.find(c => c.xUsername === 'bola' && c.status === 'pending');
await call(admin, 'review', { claimId: c2.id, decision: 'approve' });
assert.equal(await credits(bola), 750);

// A switched-off task can't be claimed.
await call(admin, 'save-task', { ...follow, actionUrl: 'https://x.com/ryvo', active: false });
await assert.rejects(() => call(chi, 'claim', { taskId: follow.id, xUsername: 'chi' }), /isn't available/);

// Airdrops: by username or email, with a note in the player's history.
await assert.rejects(() => call(ada, 'airdrop', { recipient: 'chi', credits: 100, note: 'Hi' }), /Administrator access required/);
await assert.rejects(() => call(admin, 'airdrop', { recipient: 'nobody', credits: 100, note: 'Hi' }), /No player/);
await assert.rejects(() => call(admin, 'airdrop', { recipient: 'chi', credits: 0, note: 'Hi' }), /1 to 10,000,000/);
await assert.rejects(() => call(admin, 'airdrop', { recipient: 'chi', credits: 100, note: ' ' }), /short note/);
await call(admin, 'airdrop', { recipient: '@CHI', credits: 2000, note: 'Welcome to RYVO' });
a = await call(admin, 'airdrop', { recipient: 'chi@example.invalid', credits: 300, note: 'Launch day' });
assert.equal(await credits(chi), 2300);
assert.deepEqual((await history(chi)).map(r => [r.label, r.amount]), [['Airdrop · Welcome to RYVO', 2000], ['Airdrop · Launch day', 300]]);
assert.equal(a.airdrops.length, 2);
assert.ok((await db.query(`select count(*)::int n from public.ryvo_audit where action in ('airdrop','task:approve','task:reject','task:save')`)).rows[0].n >= 8);

console.log('Task and airdrop checks passed.');
