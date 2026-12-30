// Runs every migration in PGlite and checks what happens to unfinished boards
// at round end (2 board pieces -> 1 Universal piece) and 10 Universal -> 1 token.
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
const as = async (id, fn, action, payload) => { await db.exec('set role authenticated'); await db.query(`select set_config('request.jwt.claim.sub',$1,false)`, [id]); try { return (await db.query(`select public.${fn}($1,$2::jsonb) as data`, [action, JSON.stringify(payload)])).rows[0].data; } finally { await db.exec('reset role'); } };
const universal = async (id, source) => Number((await db.query(`select count(*)::int n from public.ryvo_universal_entitlements where user_id=$1 and redeemed_at is null and ($2::text is null or source=$2)`, [id, source ?? null])).rows[0].n);

// A $2, 3-player, 16-piece competition with 2 winner slots, so one finisher doesn't end the round.
const id = `custom-${crypto.randomUUID()}`, art = `${creator}/${crypto.randomUUID()}.jpg`;
const launch = await service('select public.ryvo_prepare_competition_payment($1,$2,$3,$4::jsonb,$5) as data', [creator, 'launch', id,
  JSON.stringify({ title: 'Lagoon', description: 'A lagoon at noon, in sixteen pieces for three players.', artist: 'Ada', fee: 200, capacity: 3, winners: 2, total: 16, artworkPath: art, coverPath: art }), b58()]);
await service('select public.ryvo_settle_competition_payment($1,$2,$3) as data', [launch.id, b58() + b58(), b58()]);
for (const who of [ada, bola, cara]) {
  const p = await service('select public.ryvo_prepare_competition_payment($1,$2,$3,null,$4) as data', [who, 'entry', id, b58()]);
  await service('select public.ryvo_settle_competition_payment($1,$2,$3) as data', [p.id, b58() + b58(), b58()]);
}
const c = { competitionId: id };
assert.equal((await as(ada, 'ryvo_board', 'state', c)).live, true);

// Ada: 13 different pieces plus 4 duplicates. Bola: complete, with 5 spare copies. Cara: 1 piece.
const range = (n) => [...Array(n).keys()];
await db.query('update public.player_boards set pieces=$2 where competition_id=$1 and user_id=$3', [id, [...range(13), 0, 1, 2, 3], ada]);
await db.query('update public.player_boards set pieces=$2 where competition_id=$1 and user_id=$3', [id, [...range(16), 0, 1, 2, 3, 4], bola]);
await db.query('update public.player_boards set pieces=$2 where competition_id=$1 and user_id=$3', [id, [5], cara]);
await db.query('select public.ryvo_board_check_finish($1,$2)', [id, bola]);
const before = { ada: await universal(ada), bola: await universal(bola), cara: await universal(cara) };

// While the round runs, nothing converts.
assert.equal((await as(ada, 'ryvo_board', 'state', c)).settlement, null);
assert.equal(await universal(ada, 'board'), 0);

// The round ends: the first call after it settles every unfinished board.
await db.query(`update public.competitions set definition=definition||'{"endsAt":"2000-01-01T00:00:00Z"}' where id=$1`, [id]);
const s = await as(cara, 'ryvo_board', 'state', c);
assert.deepEqual(s.settlement, { uniquePieces: 1, universal: 0, sparePieces: 0, winner: false }, 'One piece makes no Universal piece');
assert.equal(s.status, 'ended');
assert.deepEqual((await as(ada, 'ryvo_board', 'state', c)).settlement, { uniquePieces: 13, universal: 6, sparePieces: 4, winner: false }, '13 different pieces make 6; duplicates do not count');
assert.equal(await universal(ada, 'board'), 6);
assert.equal(await universal(ada), before.ada + 6);
assert.deepEqual((await as(bola, 'ryvo_board', 'state', c)).settlement, { uniquePieces: 16, universal: 2, sparePieces: 5, winner: true }, 'A winner keeps the board; every 2 spare copies make 1');
assert.equal(await universal(bola), before.bola + 2);
assert.equal(await universal(cara), before.cara);
const exp = (await db.query(`select bool_and(expires_at=issued_at+interval '720 hours') ok from public.ryvo_universal_entitlements where source='board'`)).rows[0].ok;
assert.equal(exp, true, 'Converted pieces expire after 30 days');

// Settling again changes nothing.
await as(ada, 'ryvo_board', 'state', c);
assert.equal(await as(ada, 'ryvo_universal', 'state', {}).then(() => universal(ada, 'board')), 6);
assert.equal(Number((await db.query('select public.ryvo_board_settle_due() n')).rows[0].n), 0);

// Universal state reports the conversion and the batch size.
const u = await as(ada, 'ryvo_universal', 'state', {});
assert.equal(u.tokenBatch, 10);
assert.equal(u.fromBoards[0].universal, 6);
assert.equal(u.fromBoards[0].title, 'Lagoon');

// 10 Universal pieces make 1 RYVO Token; fewer are refused.
const have = await universal(ada);
if (have < 10) await assert.rejects(() => as(ada, 'ryvo_universal', 'to-token', {}), /You need 10 Universal pieces/);
for (let i = have; i < 11; i++) await db.query(`insert into public.ryvo_universal_entitlements(user_id,source,source_reference,issued_at,expires_at) values($1,'referral',$2,now(),now()+interval '720 hours')`, [ada, `t-${i}-${Math.random()}`]);
const t = await as(ada, 'ryvo_universal', 'to-token', {});
assert.deepEqual([t.tokenMicro, t.pieces], [1000000, 10]);
assert.equal(await universal(ada), 1, 'Ten were used, one is left');
assert.equal(Number((await db.query('select token_micro from public.wallets where user_id=$1', [ada])).rows[0].token_micro), 1000000);
await assert.rejects(() => as(ada, 'ryvo_universal', 'to-token', {}), /You have 1/);

// A round that ends with no calls is settled by the sweep the app runs on load.
await db.exec('set role authenticated');
await assert.rejects(() => db.query('select public.ryvo_board_settle($1)', [id]), /permission denied/);
await assert.rejects(() => db.query('select * from public.ryvo_board_settlements'), /permission denied/);
await db.exec('reset role');
console.log('Unfinished board checks passed.');
