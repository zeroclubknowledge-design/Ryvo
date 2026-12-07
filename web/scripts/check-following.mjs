// Runs every migration in PGlite and checks referral linking and rewards.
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


const ids=[1,2,3].map(n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`);
const [follower,player,stranger]=ids;
for(const [i,id] of ids.entries())await db.query('insert into auth.users(id,email,raw_user_meta_data) values($1,$2,$3)',[id,`${i}@private.invalid`,JSON.stringify({name:`Player ${i}`,username:`player${i}`,bio:'Public bio',avatar_path:`${stranger}/avatar-00000000-0000-4000-8000-000000000000.jpg`,bank:'Private Bank'})]);
async function call(id,action,payload={}){await db.exec('set role authenticated');await db.query(`select set_config('request.jwt.claim.sub',$1,false)`,[id]);try{return (await db.query('select public.ryvo_social($1,$2::jsonb) data',[action,JSON.stringify(payload)])).rows[0].data}finally{await db.exec('reset role')}}
await assert.rejects(()=>call(follower,'follow',{id:follower}),/own profile/);
await call(follower,'follow',{id:player});await call(follower,'follow',{id:player});
assert.equal((await call(follower,'profile',{id:player})).followers,1);
const profile=await call(follower,'profile',{id:player});assert.equal(profile.email,undefined);assert.equal(profile.bank,undefined);assert.equal(profile.avatar_path,null);assert.equal(profile.following,true);
assert.equal((await call(follower,'players',{scope:'following'})).length,1);
await db.query(`insert into public.competitions(id,creator_id,definition,published) values('follow-test',$1,'{"id":"follow-test","title":"New Game"}',false)`,[player]);
assert.equal((await call(follower,'inbox')).unread,0);
await db.query(`update public.competitions set published=true where id='follow-test'`);
assert.equal((await call(follower,'inbox')).unread,1);assert.equal((await call(stranger,'inbox')).unread,0);
await db.exec(`update public.competitions set published=false where id='follow-test';update public.competitions set published=true where id='follow-test'`);
assert.equal((await call(follower,'inbox')).unread,1,'Republishing must not duplicate notifications');
const payment=(await db.query(`insert into public.ryvo_competition_payments(user_id,kind,competition_id,amount_micro,reference,expires_at) values($1,'entry','follow-test',2000000,'11111111111111111111111111111111',now()+interval '10 minutes') returning id`,[player])).rows[0].id;
await db.query(`insert into public.competition_entries(competition_id,user_id,payment_id,paid_micro,credits) values('follow-test',$1,$2,2000000,2000)`,[player,payment]);
let inbox=await call(follower,'inbox');assert.equal(inbox.unread,2);assert.equal(inbox.items.filter(n=>n.kind==='joined').length,1);
await call(stranger,'read',{id:inbox.items[0].id});assert.equal((await call(follower,'inbox')).unread,2,'Cannot mark another player\'s notification read');
await call(follower,'read',{id:inbox.items[0].id});assert.equal((await call(follower,'inbox')).unread,1);
await call(follower,'read');assert.equal((await call(follower,'inbox')).unread,0);
await call(follower,'unfollow',{id:player});await call(follower,'unfollow',{id:player});
await db.query(`insert into public.competitions(id,creator_id,definition,published) values('follow-second',$1,'{"id":"follow-second"}',true)`,[player]);
assert.equal((await call(follower,'inbox')).items.length,2,'Unfollow stops future notifications');
await db.exec('set role authenticated');await assert.rejects(()=>db.query('select * from public.ryvo_player_notifications'),/permission denied/);await assert.rejects(()=>db.query(`insert into public.ryvo_player_follows values('${stranger}','${player}',now())`),/permission denied/);await db.exec('reset role');
await db.exec('set role anon');await assert.rejects(()=>db.query(`select public.ryvo_social('players')`),/permission denied/);await db.exec('reset role');
// Public progress is derived from confirmed, visible boards, not profile metadata.
await db.query('update public.wallets set tokens=75,credits=9000,earnings=123.45 where user_id=$1',[player]);
for(const [id,published,pieces,joined] of [
 ['public-complete',true,[0,1,2,3,4,5,6,7,8,9],true],
 ['public-duplicates',true,[0,0,0,0,0,0,0,0,0,0],true],
 ['public-hidden',false,[0,1,2,3,4,5,6,7,8,9],true],
 ['public-unpaid',true,[0,1,2,3,4,5,6,7,8,9],false],
]){
 await db.query('insert into public.competitions(id,creator_id,definition,published) values($1,$2,$3,$4)',[id,player,JSON.stringify({id,total:10}),published]);
 await db.query('insert into public.player_boards(competition_id,user_id,pieces) values($1,$2,$3)',[id,player,pieces]);
 if(joined)await db.query('insert into public.competition_entries(competition_id,user_id,payment_id,paid_micro,credits) values($1,$2,null,0,0)',[id,player]);
}
async function playerStats(viewer,target){
 await db.exec('set role authenticated');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[viewer]);
 try{return (await db.query('select public.ryvo_player_stats($1) data',[target])).rows[0].data}finally{await db.exec('reset role')}
}
const totals=await playerStats(follower,player);
// follow-test has a confirmed entry but no total/pieces; it counts as a board only.
assert.deepEqual(totals,{boards:3,completed:1,tokens:75});
assert.deepEqual(await playerStats(player,player),totals);
assert.deepEqual(Object.keys(totals).sort(),['boards','completed','tokens']);
await assert.rejects(()=>playerStats('',player),/Sign in/);
await assert.rejects(()=>playerStats(follower,'00000000-0000-4000-8000-999999999999'),/Player not found/);
await db.exec('set role anon');await assert.rejects(()=>db.query('select public.ryvo_player_stats($1)',[player]),/permission denied/);await db.exec('reset role');
await db.exec(await readFile(new URL('202612070030_public_player_stats.sql',dir),'utf8'));
assert.deepEqual(await playerStats(stranger,player),totals,'Stats migration can be rerun safely');
console.log('Public profile checks passed: real totals, unique pieces, hidden/unpaid board exclusion, wallet privacy, sign-in requirements and migration reruns.');
console.log('Following checks passed: profiles, privacy, follows, confirmed activity, deduplication, unread ownership and unfollow.');
await db.close();
