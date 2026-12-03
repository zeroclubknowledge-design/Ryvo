// Runs every migration in PGlite and checks short competition names (slugs):
// made from the title, unique, never a page name, and kept after an edit.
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
const draft = (who, fee, capacity = 10, winners = 1, title = 'Delta') => { const art = `${who}/${crypto.randomUUID()}.jpg`; return { title, description: 'A river delta at dawn, in ten pieces for ten players.', artist: 'Ada', fee, capacity, winners, total: 10, artworkPath: art, coverPath: art }; };
const prepareLaunch = (who, fee, capacity, winners, title) => { const id = `custom-${crypto.randomUUID()}`; return service('select public.ryvo_prepare_competition_payment($1,$2,$3,$4::jsonb,$5) as data', [who, 'launch', id, JSON.stringify(draft(who, fee, capacity, winners, title)), b58()]).then(p => ({ ...p, competitionId: id })); };
const launch = async (who, fee, capacity, winners, title) => { const p = await prepareLaunch(who, fee, capacity, winners, title); await service('select public.ryvo_settle_competition_payment($1,$2,$3) as data', [p.id, b58() + b58(), b58()]); return p.competitionId; };
const enter = async (who, comp) => { const p = await service('select public.ryvo_prepare_competition_payment($1,$2,$3,null,$4) as data', [who, 'entry', comp, b58()]); return p; };
const settle = (p) => service('select public.ryvo_settle_competition_payment($1,$2,$3) as data', [p.id, b58() + b58(), b58()]);

const slug = async (id) => (await def(id)).slug;

// Made from the title; a second one with the same title gets a number.
const a = await launch(creator, 1000, 10, 1, 'The Fisherman');
const b = await launch(pro, 1000, 10, 1, 'The  Fisher-man!');
assert.equal(await slug(a), 'thefisherman');
assert.equal(await slug(b), 'thefisherman2');
// Never the name of a page of the app.
assert.equal(await slug(await launch(creator, 1000, 10, 1, 'Wallet')), 'wallet2');
// Titles without letters or numbers still get a name.
assert.equal(await slug(await launch(creator, 1000, 10, 1, '🧩🧩🧩')), 'competition');

// An edit keeps the name, so links already shared keep working.
await db.query('insert into public.wallets(user_id,credits) values($1,5000) on conflict(user_id) do update set credits=5000', [creator]);
await edit(creator, 'apply', { competitionId: a, title: 'The Big Catch', expectedCredits: 500, expectedDeltaMicro: 0 });
assert.equal((await def(a)).title, 'The Big Catch');
assert.equal(await slug(a), 'thefisherman');
// Even an update that drops it.
await db.query(`update public.competitions set definition=definition-'slug' where id=$1`, [a]);
assert.equal(await slug(a), 'thefisherman');
// A name can't be swapped for another one.
await db.query(`update public.competitions set definition=jsonb_set(definition,'{slug}','"thefisherman"') where id=$1`, [b]);
assert.equal(await slug(b), 'thefisherman2');

console.log('Competition slug checks passed.');
