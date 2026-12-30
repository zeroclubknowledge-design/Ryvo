// Runs every migration in PGlite and checks the round start alert and
// Telegram groups (migration 48).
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
const [creator, ada, bola, chi, admin] = [1, 2, 3, 4, 9].map(uid);
for (const [id, name] of [[creator, 'creator'], [ada, 'ada'], [bola, 'bola'], [chi, 'chi'], [admin, 'admin']])
  await db.query('insert into auth.users(id,email,raw_user_meta_data) values($1,$2,$3)', [id, `${name}@example.invalid`, JSON.stringify({ username: name })]);
await db.query(`insert into public.ryvo_staff(user_id,role) values($1,'admin')`, [admin]);
const b58 = () => { const a = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'; return Array.from({ length: 44 }, () => a[Math.floor(Math.random() * 58)]).join(''); };
const service = async (sql, params) => { await db.exec('set role service_role'); try { return (await db.query(sql, params)).rows[0]?.data; } finally { await db.exec('reset role'); } };
const as = async (id, sql, params) => { await db.exec(id ? 'set role authenticated' : 'set role anon'); await db.query(`select set_config('request.jwt.claim.sub',$1,false)`, [id ?? '']); try { return (await db.query(sql, params)).rows[0]?.data; } finally { await db.exec('reset role'); } };
const comp = (id, action, payload = {}) => as(id, 'select public.ryvo_competition($1,$2::jsonb) as data', [action, JSON.stringify(payload)]);
const draft = (who, fee, extra = {}) => { const art = `${who}/${crypto.randomUUID()}.jpg`; return { title: 'Lagoon', description: 'A quiet lagoon at first light, in ten pieces.', artist: 'Ada', fee, capacity: 3, winners: 2, total: 10, artworkPath: art, coverPath: art, ...extra }; };
const prepare = (who, d) => { const id = `custom-${crypto.randomUUID()}`; return service('select public.ryvo_prepare_competition_payment($1,$2,$3,$4::jsonb,$5) as data', [who, 'launch', id, JSON.stringify(d), b58()]).then(p => ({ ...p, competitionId: id })); };
const settle = (p) => service('select public.ryvo_settle_competition_payment($1,$2,$3) as data', [p.id, b58() + b58(), b58()]);
const enter = (who, c) => service('select public.ryvo_prepare_competition_payment($1,$2,$3,null,$4) as data', [who, 'entry', c, b58()]);
const group = (id, action, payload) => as(id, 'select public.ryvo_group($1,$2::jsonb) as data', [action, JSON.stringify(payload)]);
const inbox = async (id) => (await as(id, `select public.ryvo_notices('list') as data`)).items.map((n) => n.title);
const file = await readFile(new URL('202612300048_round_start_telegram.sql', dir), 'utf8');
await db.exec(file); // Rerunnable.

// A paid round: 3 players.
let p = await prepare(creator, draft(creator, 500));
await settle(p);
const paid = p.competitionId, LINK = 'https://t.me/+AbCdEfGhIjKlMnOp';
await settle(await enter(ada, paid));

// Only the creator or an admin sets the link, and only a Telegram group link.
await assert.rejects(() => group(ada, 'set', { competitionId: paid, url: LINK }), /Only the creator or an admin/);
await assert.rejects(() => group(null, 'set', { competitionId: paid, url: LINK }), /Only the creator or an admin/);
for (const bad of ['https://evil.example/t.me/abcdef', 'javascript:alert(1)', 't.me/+15551234567', 't.me/share/url', 't.me/joinchat', 't.me/proxy', 't.me/groupname/12', 'https://t.me.evil.com/groupname', 'hello'])
  await assert.rejects(() => group(creator, 'set', { competitionId: paid, url: bad }), /Telegram group link/, bad);
await assert.rejects(() => group(creator, 'set', { competitionId: paid, url: 't.me/some_bot' }), /opens a bot/);
assert.deepEqual(await group(creator, 'set', { competitionId: paid, url: ' telegram.me/+AbCdEfGhIjKlMnOp/?x=1 ' }), { hasGroup: true, canManage: true, url: LINK });

// Players in the round see it; everyone else only learns it exists.
assert.equal((await group(ada, 'get', { competitionId: paid })).url, LINK);
for (const who of [bola, null]) assert.deepEqual(await group(who, 'get', { competitionId: paid }), { hasGroup: true, canManage: false, url: null });
await assert.rejects(() => as(ada, 'select url as data from public.ryvo_competition_groups', []), /permission denied/);
assert.ok(!JSON.stringify((await db.query('select definition from public.competitions where id=$1', [paid])).rows).includes('t.me'), 'The link is not in the public record');

// Players already in are told once, however often the link changes.
await group(admin, 'set', { competitionId: paid, url: 't.me/ryvo_lagoon' });
assert.deepEqual((await inbox(ada)).filter((t) => /group/.test(t)), ['Join the Lagoon group']);

// The last place starts the round: all players and the creator hear once.
await settle(await enter(bola, paid));
assert.ok(!(await inbox(ada)).includes('Lagoon is live'), 'Not before the round is full');
await settle(await enter(chi, paid));
await db.query(`update public.competitions set definition=definition||'{"edits":1}' where id=$1`, [paid]);
for (const who of [ada, bola, chi, creator]) assert.equal((await inbox(who)).filter((t) => t === 'Lagoon is live').length, 1);
assert.ok(!(await inbox(admin)).includes('Lagoon is live'));

// A free round starts the same way.
const free = `custom-${crypto.randomUUID()}`;
await comp(admin, 'launch', { competitionId: free, draft: { ...draft(admin, 0), title: 'Freebie' } });
for (const who of [ada, bola, chi]) await comp(who, 'join-free', { competitionId: free });
for (const who of [ada, bola, chi, admin]) assert.equal((await inbox(who)).filter((t) => t === 'Freebie is live').length, 1);

// The link can be removed, and is frozen once the round has ended.
assert.deepEqual(await group(creator, 'set', { competitionId: paid, url: '' }), { hasGroup: false, canManage: true, url: null });
await db.query(`update public.competitions set definition=definition||'{"status":"ended"}' where id=$1`, [paid]);
await assert.rejects(() => group(creator, 'set', { competitionId: paid, url: LINK }), /has ended/);

console.log('Round start alert and Telegram groups: all checks passed.');
await db.close();
