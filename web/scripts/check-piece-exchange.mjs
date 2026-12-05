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

const [seller,buyer,outsider]=[1,2,3].map(n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`);
for(const [i,id] of [seller,buyer,outsider].entries())await db.query('insert into auth.users(id,email,raw_user_meta_data) values($1,$2,$3)',[id,`${i}@example.invalid`,JSON.stringify({username:`player${i}`})]);
const cid='custom-bid-test';
await db.query(`insert into public.competitions(id,creator_id,definition,published) values($1,$2,$3,true)`,[cid,seller,JSON.stringify({id:cid,title:'Bid test',total:10,fee:1000,capacity:2,joined:2,winners:1,remaining:1,status:'active',endsAt:new Date(Date.now()+86400000).toISOString()})]);
for(const id of [seller,buyer]){await db.query('insert into public.competition_entries(competition_id,user_id,payment_id,paid_micro,credits) values($1,$2,null,0,0)',[cid,id]);await db.query('insert into public.player_boards(competition_id,user_id,pieces) values($1,$2,$3)',[cid,id,id===seller?[0,0,0,2]:[1]]);}
await db.exec('update public.wallets set credits=10000');
async function rpc(id,fn,action,payload={}){await db.exec('set role authenticated');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id]);try{return (await db.query(`select public.${fn}($1,$2::jsonb) data`,[action,JSON.stringify(payload)])).rows[0].data}finally{await db.exec('reset role')}}
const ex=(id,action,payload={})=>rpc(id,'ryvo_piece_exchange',action,{competitionId:cid,...payload});
const market=(id,action,payload={})=>rpc(id,'ryvo_board_market',action,{competitionId:cid,...payload});
const balance=async id=>Number((await db.query('select credits from public.wallets where user_id=$1',[id])).rows[0].credits);
const a=await market(seller,'list',{piece:0,price:100});await market(seller,'list',{piece:0,price:300});
let state=await ex(buyer,'state');assert.deepEqual([state.prices[0].marketPrice,state.prices[0].bestAsk,state.prices[0].asks],[200,100,2]);assert.equal(state.prices.some(p=>p.piece===9),false,'No invented prices for an empty market');
const bid=await ex(buyer,'bid',{piece:0,price:500,requestId:'test-order-0001'});assert.equal(await balance(buyer),9500);
assert.equal((await ex(buyer,'bid',{piece:0,price:500,requestId:'test-order-0001'})).bidId,bid.bidId);assert.equal(await balance(buyer),9500,'Repeating a bid never holds credit twice');
await assert.rejects(()=>ex(outsider,'bid',{piece:0,price:200,requestId:'test-order-other'}),/Join this competition/);
await assert.rejects(()=>ex(buyer,'accept-bid',{bidId:bid.bidId,expectedPrice:500}),/own bid/);
await assert.rejects(()=>ex(seller,'accept-bid',{bidId:bid.bidId,expectedPrice:500}),/unlisted spare/);
await market(seller,'cancel',{listingId:a.listingId});
await assert.rejects(()=>ex(seller,'accept-bid',{bidId:bid.bidId,expectedPrice:300}),/Refresh the bid price/);
await ex(seller,'accept-bid',{bidId:bid.bidId,expectedPrice:500});assert.equal(await balance(seller),10500);assert.equal(await balance(buyer),9500);
assert.equal((await db.query('select pieces from public.player_boards where competition_id=$1 and user_id=$2',[cid,buyer])).rows[0].pieces.includes(0),true);
await ex(seller,'accept-bid',{bidId:bid.bidId,expectedPrice:500});assert.equal(await balance(seller),10500,'Filling twice pays once');
state=await ex(buyer,'state');assert.equal(state.trades[0].price,500);assert.equal(state.held,0);
const cancel=await ex(buyer,'bid',{piece:3,price:200,requestId:'test-order-0002'});
await assert.rejects(()=>ex(seller,'cancel-bid',{bidId:cancel.bidId}),/another player/);
await ex(buyer,'cancel-bid',{bidId:cancel.bidId});await ex(buyer,'cancel-bid',{bidId:cancel.bidId});assert.equal(await balance(buyer),9500,'Cancel refunds exactly once');
const expire=await ex(buyer,'bid',{piece:3,price:250,requestId:'test-order-0003'});await db.query("update public.ryvo_piece_bids set expires_at=now()-interval '1 second' where id=$1",[expire.bidId]);await ex(buyer,'state');assert.equal(await balance(buyer),9500,'Expired bids return held credit');
await ex(buyer,'bid',{piece:4,price:700,requestId:'test-order-0004'});await db.query("update public.competitions set published=false where id=$1",[cid]);
await db.exec('set role authenticated');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[buyer]);await db.query('select public.ryvo_release_piece_bids()');await db.exec('reset role');assert.equal(await balance(buyer),9500,'Deleted competitions return held bid credit');
await db.exec('set role authenticated');await assert.rejects(()=>db.query('update public.ryvo_piece_bids set price_credits=1'),/permission denied/);await db.exec('reset role');
console.log('Piece exchange checks passed: real aggregate prices, funded bids, replay protection, spare ownership, cancellation, expiry, deletion refunds and permissions.');await db.close();
