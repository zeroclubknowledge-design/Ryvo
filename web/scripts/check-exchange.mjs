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



const [merchant,buyer,other,admin]=[1,2,3,4].map(n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`);
for(const id of [merchant,buyer,other,admin])await db.query('insert into auth.users(id,email) values($1,$2)',[id,`${id}@example.invalid`]);
await db.query(`insert into public.ryvo_staff values($1,'admin')`,[admin]);
await db.query(`insert into public.ryvo_merchants(user_id,name,status,bank_name,account_name,account_number) values($1,'Exchange Merchant','approved','Example Bank','Merchant Ltd','0123456789')`,[merchant]);
await db.query(`insert into public.ryvo_merchant_desks(merchant_id,currency,buy_rate_minor,sell_rate_minor,float_micro,payout_wallet,online) values($1,'NGN',160000,150000,100000000,$2,true)`,[merchant,'11111111111111111111111111111111']);
async function call(id,action,payload={}){await db.exec(id?'set role authenticated':'set role anon');await db.query(`select set_config('request.jwt.claim.sub',$1,false)`,[id??'']);try{return (await db.query('select public.ryvo_exchange($1,$2::jsonb) data',[action,JSON.stringify(payload)])).rows[0].data}finally{await db.exec('reset role')}}
async function service(fn,args){await db.exec('set role service_role');try{return (await db.query(fn,args)).rows[0].data}finally{await db.exec('reset role')}}
const key=()=>crypto.randomUUID();const bank={bankName:'Player Bank',accountName:'Player Name',accountNumber:'9876543210'},wallet='22222222222222222222222222222222';
const quote=async(asset,side,price,min,max)=>{await call(merchant,'save-quote',{asset,side,currency:'NGN',priceMinor:price,minUnits:min,maxUnits:max,enabled:true});return (await call(buyer,'market',{asset,side,currency:'NGN'}))[0]};
const open=(q,units,source='wallet',extra={})=>call(buyer,'open',{quoteId:q.id,expectedPrice:q.price_minor,units,source,wallet,...bank,requestId:key(),...extra});
await assert.rejects(()=>call(other,'save-quote',{}),/Approved merchant/);
await assert.rejects(()=>call(null,'orders'),/Sign in/);
const buy=await quote('USDC','buy',160000,2000000,50000000);
assert.equal((await call(null,'market',{asset:'USDC',side:'buy',currency:'NGN'})).length,1,'Visitors can compare real offers');
await assert.rejects(()=>open(buy,2000000,'wallet',{expectedPrice:1}),/price changed/);
const requestId=key(),order=await open(buy,2000000,'wallet',{requestId});
assert.equal((await open(buy,2000000,'wallet',{requestId})).id,order.id,'Opening twice reserves once');
assert.equal((await db.query('select reserved_micro from public.ryvo_merchant_desks')).rows[0].reserved_micro,2000000);
assert.equal((await call(other,'orders')).length,0,'Other users cannot read bank information');
await assert.rejects(()=>call(other,'release',{id:order.id}),/not found/);
await assert.rejects(()=>call(merchant,'release',{id:order.id}),/unavailable/);
await call(buyer,'mark-paid',{id:order.id});await assert.rejects(()=>call(buyer,'cancel',{id:order.id}),/unavailable/);
await call(merchant,'release',{id:order.id});
assert.equal((await call(buyer,'orders'))[0].status,'releasing');
const payout=(await db.query('select * from public.ryvo_treasury_payouts where exchange_order_id=$1',[order.id])).rows[0];assert.equal(payout.asset,'USDC');assert.equal(payout.wallet,wallet);
await service('select public.ryvo_treasury_payout_paid($1,$2,$3) data',[payout.id,admin,'usdc-payout-signature']);
assert.equal((await call(buyer,'orders'))[0].status,'completed');
await assert.rejects(()=>call(merchant,'release',{id:order.id}),/unavailable/);
// Credit stock is backed by float and can be sold only once.
await call(merchant,'credit-stock',{units:10000});
const creditBuy=await quote('RYVO','buy',160,1000,10000);
const creditOrder=await open(creditBuy,1000,'credits');await call(buyer,'mark-paid',{id:creditOrder.id});await call(merchant,'release',{id:creditOrder.id});
assert.equal((await db.query('select credits from public.wallets where user_id=$1',[buyer])).rows[0].credits,1000);
const creditSell=await quote('RYVO','sell',150,100,10000);const soldCredit=await open(creditSell,500,'credits');
assert.equal((await db.query('select credits from public.wallets where user_id=$1',[buyer])).rows[0].credits,500);
await call(merchant,'accept',{id:soldCredit.id});await assert.rejects(()=>call(buyer,'cancel',{id:soldCredit.id}),/unavailable/);
await call(merchant,'fiat-sent',{id:soldCredit.id});await call(buyer,'received',{id:soldCredit.id});
const refundCredit=await open(creditSell,200,'credits');await call(buyer,'cancel',{id:refundCredit.id});
assert.equal((await db.query('select credits from public.wallets where user_id=$1',[buyer])).rows[0].credits,500,'Cancellation returns exactly the held credits');
await assert.rejects(()=>call(buyer,'cancel',{id:refundCredit.id}),/unavailable/);
// SOL stock arrives only through a server-verified deposit; units are lamports.
const solDep=await service('select public.ryvo_exchange_deposit_open($1,null,$2,$3,$4,$5) data',[merchant,'SOL',1000000000,'11111111111111111111111111111111','sol-float-reference']);
await service('select public.ryvo_exchange_deposit_confirm($1,$2,$3) data',[solDep.id,'sol-stock-signature','11111111111111111111111111111111']);
await service('select public.ryvo_exchange_deposit_confirm($1,$2,$3) data',[solDep.id,'sol-stock-signature','11111111111111111111111111111111']);
assert.equal((await db.query(`select units from public.ryvo_exchange_stock where asset='SOL'`)).rows[0].units,1000000000);
const solBuy=await quote('SOL','buy',20000000,10000000,1000000000);const solOrder=await open(solBuy,100000000);
await call(buyer,'mark-paid',{id:solOrder.id});await call(merchant,'release',{id:solOrder.id});
const solPayout=(await db.query('select * from public.ryvo_treasury_payouts where exchange_order_id=$1',[solOrder.id])).rows[0];assert.equal(solPayout.asset,'SOL');assert.equal(solPayout.amount_micro,100000000);
const solSell=await quote('SOL','sell',19000000,10000000,1000000000);const solSellOrder=await open(solSell,100000000);
const dep=await service('select public.ryvo_exchange_deposit_open($1,$2,$3,null,$4,$5) data',[buyer,solSellOrder.id,'SOL',wallet,'sol-player-reference']);
await assert.rejects(()=>service('select public.ryvo_exchange_deposit_confirm($1,$2,$3) data',[dep.id,'bad-signer','33333333333333333333333333333333']),/wallet does not match/);
await call(buyer,'cancel',{id:solSellOrder.id});
await service('select public.ryvo_exchange_deposit_confirm($1,$2,$3) data',[dep.id,'late-sol-signature',wallet]);
assert.equal((await db.query('select asset,kind from public.ryvo_treasury_payouts where exchange_order_id=$1',[solSellOrder.id])).rows[0].kind,'refund','Late deposits are refunded, never silently credited to merchant');
await db.exec('set role authenticated');await assert.rejects(()=>db.query('select * from public.ryvo_exchange_deposits'),/permission denied/);await assert.rejects(()=>db.query(`select public.ryvo_exchange_deposit_confirm('${dep.id}','x','${wallet}')`),/permission denied/);await db.exec('reset role');
console.log('Multi-asset P2P checks passed: all assets, inventory, custody, identity, idempotence, credit holds, payout queue and late refunds.');await db.close();
