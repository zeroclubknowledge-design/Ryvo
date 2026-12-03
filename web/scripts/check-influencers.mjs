// Runs every migration in PGlite and checks the RYVO Influencer 20: applying
// with an X username, the verification post, admin review, the seat limit,
// activation and removal.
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
await db.exec(await readFile(new URL('202612030022_influencer_20.sql', dir), 'utf8'));

const uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [ada, bola, chi, admin] = [1, 2, 3, 9].map(uid);
for (const [id, name] of [[ada, 'ada'], [bola, 'bola'], [chi, 'chi'], [admin, 'admin']])
  await db.query('insert into auth.users(id,email,raw_user_meta_data) values($1,$2,$3)', [id, `${name}@example.invalid`, JSON.stringify({ username: name })]);
await db.query(`insert into public.ryvo_staff(user_id,role) values($1,'admin')`, [admin]);
const call = async (id, action, payload = {}) => {
  await db.exec(id ? 'set role authenticated' : 'set role anon');
  await db.query(`select set_config('request.jwt.claim.sub',$1,false)`, [id ?? '']);
  try { return (await db.query('select public.ryvo_influencer($1,$2::jsonb) as data', [action, JSON.stringify(payload)])).rows[0].data; }
  finally { await db.exec('reset role'); }
};
const post = (handle) => `https://x.com/${handle}/status/1865432109876543210`;

// Anyone can see the programme and check a username.
let s = await call(null, 'state');
assert.deepEqual([s.seats, s.taken, s.open, Number(s.revenuePercent), s.months, s.mine], [20, 0, true, 20, 3, null]);
assert.equal((await call(null, 'check', { xUsername: '@AdaArt' })).status, 'none');
await assert.rejects(() => call(null, 'check', { xUsername: 'not a handle!' }), /Enter an X username/);
await assert.rejects(() => call(null, 'start', { xUsername: 'adaart' }), /Sign in to apply/);

// Ada applies: a code, then the post link from her own account.
s = await call(ada, 'start', { xUsername: '@AdaArt' });
assert.equal(s.mine.xUsername, 'adaart'); assert.match(s.mine.code, /^[A-Z0-9]{4}$/); assert.equal(s.mine.status, 'draft');
assert.equal(s.username, 'ada');
await assert.rejects(() => call(bola, 'start', { xUsername: 'adaart' }), /already applied from another RYVO account/);
await assert.rejects(() => call(ada, 'submit', { postUrl: post('someoneelse') }), /from @adaart/);
await assert.rejects(() => call(ada, 'submit', { postUrl: 'https://x.com/adaart' }), /from @adaart/);
await assert.rejects(() => call(ada, 'activate'), /hasn't been approved/);
s = await call(ada, 'submit', { postUrl: 'https://twitter.com/AdaArt/status/1865432109876543210?s=20' });
assert.equal(s.mine.status, 'pending');
assert.deepEqual(await call(bola, 'check', { xUsername: 'adaart' }).then(c => [c.status, c.yours]), ['pending', false]);
assert.equal((await call(ada, 'check', { xUsername: 'adaart' })).yours, true);
await assert.rejects(() => call(ada, 'start', { xUsername: 'other' }), /already have an application/);

// Only admins review.
await assert.rejects(() => call(ada, 'list'), /Administrator access required/);
await assert.rejects(() => call(ada, 'review', { userId: ada, decision: 'approve' }), /Administrator access required/);
let list = await call(admin, 'list');
assert.equal(list.applications.length, 1);
assert.equal(list.applications[0].ryvoUsername, 'ada');
list = await call(admin, 'review', { userId: ada, decision: 'approve' });
assert.equal(list.taken, 1);
s = await call(ada, 'activate');
assert.equal(s.mine.status, 'active'); assert.ok(s.mine.activatedAt);
assert.equal((await call(null, 'check', { xUsername: 'adaart' })).status, 'active');

// Rejected applicants can try again with a fresh code.
await call(bola, 'start', { xUsername: 'bola_x' });
await call(bola, 'submit', { postUrl: post('bola_x') });
await call(admin, 'review', { userId: bola, decision: 'reject', note: 'Engagement too low for now.' });
s = await call(bola, 'state');
assert.deepEqual([s.mine.status, s.mine.note], ['rejected', 'Engagement too low for now.']);

s = await call(bola, 'start', { xUsername: 'bola_x' });
assert.equal(s.mine.status, 'draft');

// The seat limit holds: with 1 seat taken and seats set to 1, nobody else is approved.
await call(admin, 'settings', { seats: 1 });
await assert.rejects(() => call(admin, 'settings', { seats: 0 }));
await call(chi, 'start', { xUsername: 'chi' });
await call(chi, 'submit', { postUrl: post('chi') });
await assert.rejects(() => call(admin, 'review', { userId: chi, decision: 'approve' }), /All 1 seats are taken/);
// Removing a member frees the seat.
await call(admin, 'review', { userId: ada, decision: 'remove' });
list = await call(admin, 'review', { userId: chi, decision: 'approve' });
assert.equal(list.taken, 1);
// A removed X account can be claimed again.
assert.equal((await call(null, 'check', { xUsername: 'adaart' })).status, 'none');

// Closing applications.
await call(admin, 'settings', { seats: 20, open: false });
await assert.rejects(() => call(bola, 'start', { xUsername: 'bola_x' }), /closed/);
const audit = (await db.query(`select count(*)::int n from public.ryvo_audit where action like 'influencer:%'`)).rows[0].n;
assert.ok(audit >= 6);

console.log('Influencer 20 checks passed.');
