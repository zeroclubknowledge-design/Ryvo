// Runs every migration in PGlite and checks live board play: draws, pricing,
// supply, idempotency, Universal pieces and finishing order.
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
const [creator, ada, bola, outsider, chi, dayo] = [1, 2, 3, 4, 5, 6].map(uid);
for (const [id, name] of [[creator, 'creator'], [ada, 'ada'], [bola, 'bola'], [outsider, 'outsider'], [chi, 'chi'], [dayo, 'dayo']])
  await db.query('insert into auth.users(id,email,raw_user_meta_data) values($1,$2,$3)', [id, `${name}@example.invalid`, JSON.stringify({ username: name })]);
const b58 = () => { const a = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'; return Array.from({ length: 44 }, () => a[Math.floor(Math.random() * 58)]).join(''); };
const service = async (sql, params) => { await db.exec('set role service_role'); try { return (await db.query(sql, params)).rows[0]?.data; } finally { await db.exec('reset role'); } };
const board = async (id, action, payload) => { await db.exec('set role authenticated'); await db.query(`select set_config('request.jwt.claim.sub',$1,false)`, [id]); try { return (await db.query('select public.ryvo_board($1,$2::jsonb) as data', [action, JSON.stringify(payload)])).rows[0].data; } finally { await db.exec('reset role'); } };
const credits = async (id) => Number((await db.query('select credits from public.wallets where user_id=$1', [id])).rows[0]?.credits ?? 0);
let n = 0; const req = () => `req-${++n}-${Math.random().toString(36).slice(2, 10)}`;

// A $2, 4-player, 10-piece competition with 2 winner slots: 2 copies of each piece.
const id = `custom-${crypto.randomUUID()}`, art = `${creator}/${crypto.randomUUID()}.jpg`;
const launch = await service('select public.ryvo_prepare_competition_payment($1,$2,$3,$4::jsonb,$5) as data', [creator, 'launch', id,
  JSON.stringify({ title: 'Harbour', description: 'A harbour at dusk, in ten pieces for four players.', artist: 'Ada', fee: 200, capacity: 4, winners: 2, total: 10, artworkPath: art, coverPath: art }), b58()]);
await service('select public.ryvo_settle_competition_payment($1,$2,$3) as data', [launch.id, b58() + b58(), b58()]);
const join = async (who) => { const p = await service('select public.ryvo_prepare_competition_payment($1,$2,$3,null,$4) as data', [who, 'entry', id, b58()]); await service('select public.ryvo_settle_competition_payment($1,$2,$3) as data', [p.id, b58() + b58(), b58()]); };
const c = { competitionId: id };

// An orphan board (or a creator’s artwork) must never grant paid entry.
await db.query('insert into public.player_boards(user_id,competition_id,pieces) values($1,$2,$3)',[outsider,id,[0]]);
assert.equal((await board(creator,'state',c)).joined,false,'Paying to launch is not paying to play');
assert.equal((await board(outsider,'state',c)).joined,false,'Board storage is not proof of registration');
await db.query('delete from public.player_boards where user_id=$1',[outsider]);
await join(ada);
let s = await board(ada, 'state', c);
assert.deepEqual([s.joined, s.live, s.status, s.price, s.credits], [true, false, 'open', 200, 2000], 'Joined, waiting for places; 2,000 r/ issued, 200 r/ a draw');
await assert.rejects(() => board(ada, 'draw', { ...c, requestId: req() }), /every place is filled/);
await join(bola); await join(chi); await join(dayo);
assert.equal((await board(ada, 'state', c)).live, true, 'The last place starts the round');
await assert.rejects(() => board(outsider, 'draw', { ...c, requestId: req() }), /Join this competition/);

// Draws: price, credit, piece and ledger; a repeated request is not charged twice.
const r1 = req();
const first = await board(ada, 'draw', { ...c, requestId: r1 });
assert.ok(first.piece >= 0 && first.piece < 10); assert.equal(first.price, 200);
assert.equal(await credits(ada), 1800);
assert.deepEqual(await board(ada, 'draw', { ...c, requestId: r1 }), { piece: first.piece, repeat: true });
assert.equal(await credits(ada), 1800, 'A repeated request is not charged');
assert.equal((await db.query(`select count(*)::int n from public.wallet_entries where user_id=$1 and reference like 'draw:%'`, [ada])).rows[0].n, 1);
s = await board(ada, 'state', c);
assert.deepEqual([s.pieces, s.draws, s.remaining], [[first.piece], 1, 19], 'Supply: 2 copies × 10 pieces, one drawn');
assert.deepEqual([s.copies, s.supply], [2, 20], 'Half of 4 players = 2 copies of each piece');
// Swap one undrawn piece for extra copies of another, so nobody completes the board by luck below.
const scarce = (first.piece + 1) % 10, plenty = (first.piece + 2) % 10;
await db.query('update public.ryvo_board_supply set remaining=case piece when $2 then 0 else 4 end where competition_id=$1 and piece in ($2,$3)', [id, scarce, plenty]);

// One full set of draws costs exactly the entry credit; then credit runs out.
for (let i = 1; i < 10; i++) await board(ada, 'draw', { ...c, requestId: req() });
assert.equal(await credits(ada), 0, 'Ten draws cost the full 2,000 r/');
await assert.rejects(() => board(ada, 'draw', { ...c, requestId: req() }), /You need 200 r\//);

// Supply never goes negative: with extra credit, the 20 copies run out.
await db.query('update public.wallets set credits=100000 where user_id in ($1,$2)', [ada, bola]);
for (let i = 0; i < 10; i++) await board(bola, 'draw', { ...c, requestId: req() });
const supply = (await db.query('select sum(remaining)::int left, min(remaining)::int low from public.ryvo_board_supply where competition_id=$1', [id])).rows[0];
assert.deepEqual([supply.left, supply.low >= 0], [0, true]);
await assert.rejects(() => board(ada, 'draw', { ...c, requestId: req() }), /has been drawn/);
const held = (await db.query('select sum(cardinality(pieces))::int n from public.player_boards where competition_id=$1', [id])).rows[0].n;
assert.equal(held, 20, 'Every drawn copy is on a board');

// Universal pieces open as a random copy from what's left. Nobody picks the slot.
const missing = async (who) => { const st = await board(who, 'state', c); return [...Array(10).keys()].filter((i) => !st.pieces.includes(i)); };
const give = async (who, k) => { for (let i = 0; i < k; i++) await db.query(`insert into public.ryvo_universal_entitlements(user_id,source,source_reference,issued_at,expires_at) values($1,'welcome',$2,now(),now()+interval '720 hours')`, [who, `t-${who}-${i}-${Math.random()}`]); };
const heldBefore = (await board(ada, 'state', c)).universal;
await give(ada, 1);
await assert.rejects(() => board(ada, 'unlock', { ...c, requestId: req() }), /still yours for another board/, 'An empty supply keeps the Universal piece');
assert.equal((await board(ada, 'state', c)).universal, heldBefore + 1);
// Put back exactly the copies one player is missing, so their unlocks finish the board; finishing is recorded in order.
const refill = async (pieces) => { await db.query('update public.ryvo_board_supply set remaining=0 where competition_id=$1', [id]); for (const p of pieces) await db.query('update public.ryvo_board_supply set remaining=remaining+1 where competition_id=$1 and piece=$2', [id, p]); };
const adaMissing = await missing(ada);
await refill(adaMissing); await give(ada, adaMissing.length - 1);
for (const _ of adaMissing) await board(ada, 'unlock', { ...c, requestId: req() });
assert.deepEqual(await missing(ada), []);
const adaFinish = (await board(ada, 'state', c)).finish;
assert.deepEqual([adaFinish.place, adaFinish.winner], [1, true], 'First to finish takes a winner slot');
assert.equal((await board(ada, 'state', c)).live, true, 'One slot is still open, so the round goes on');
const bolaMissing = await missing(bola);
await refill(bolaMissing); await give(bola, bolaMissing.length);
// The old call with a chosen slot is now the same random unlock.
for (const _ of bolaMissing) await board(bola, 'use-universal', { ...c, piece: 0, requestId: req() });
s = await board(bola, 'state', c);
assert.deepEqual([s.finish.place, s.finish.winner], [2, true], 'The second finisher takes the last slot');
assert.deepEqual([s.live, s.ended, s.status], [false, true, 'ended'], 'The last winner slot ends the round');
assert.equal((await board(chi, 'state', c)).finish, null);
await refill([0]); await give(chi, 1);
for (const action of ['draw', 'unlock']) await assert.rejects(() => board(chi, action, { ...c, requestId: req() }), /has ended/, 'Nobody can finish after the winners');
assert.equal(s.leaders[0].name, 'ada'); assert.equal(s.leaders[0].place, 1);
assert.equal(Number((await db.query('select definition->>$2 r from public.competitions where id=$1', [id, 'remaining'])).rows[0].r), 0, 'No winner slots remain');
await assert.rejects(() => board(outsider, 'unlock', { ...c, requestId: req() }), /Join this competition|no Universal/);

// Rounds past their end date are closed too.
await db.query(`update public.competitions set definition=definition||'{"status":"active","endsAt":"2000-01-01T00:00:00Z"}' where id=$1`, [id]);
assert.equal((await board(ada, 'state', c)).status, 'ended');
await assert.rejects(() => board(ada, 'draw', { ...c, requestId: req() }), /has ended/);

// Tables are reachable only through ryvo_board.
await db.exec('set role authenticated');
await assert.rejects(() => db.query('select * from public.ryvo_board_supply'), /permission denied/);
await db.exec('reset role');
console.log('Board checks passed.');
