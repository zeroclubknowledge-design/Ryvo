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
await db.query(`insert into public.ryvo_merchant_desks(merchant_id,currency,buy_rate_minor,sell_rate_minor,payout_wallet,online) values($1,'NGN',160000,150000,$2,true)`,[merchant,'11111111111111111111111111111111']);
async function call(id,action,payload={}){await db.exec(id?'set role authenticated':'set role anon');await db.query(`select set_config('request.jwt.claim.sub',$1,false)`,[id??'']);try{return (await db.query('select public.ryvo_exchange($1,$2::jsonb) data',[action,JSON.stringify(payload)])).rows[0].data}finally{await db.exec('reset role')}}
async function service(fn,args){await db.exec('set role service_role');try{return (await db.query(fn,args)).rows[0].data}finally{await db.exec('reset role')}}
const key=()=>crypto.randomUUID();const bank={bankName:'Player Bank',accountName:'Player Name',accountNumber:'9876543210'},wallet='22222222222222222222222222222222';
const usdc=async id=>{const e=(await db.query('select available_micro a,reserved_micro r from public.ryvo_usdc_earnings where user_id=$1',[id])).rows[0];return [Number(e?.a??0),Number(e?.r??0)]};
const credits=async id=>Number((await db.query('select credits from public.wallets where user_id=$1',[id])).rows[0]?.credits??0);
const stock=async asset=>{const e=(await db.query('select units,reserved from public.ryvo_exchange_stock where merchant_id=$1 and asset=$2',[merchant,asset])).rows[0];return [Number(e?.units??0),Number(e?.reserved??0)]};
const status=async id=>(await db.query('select status from public.ryvo_exchange_orders where id=$1',[id])).rows[0].status;
const quote=async(side,price,min,max)=>{await call(merchant,'save-quote',{asset:'USDC',side,currency:'NGN',priceMinor:price,minUnits:min,maxUnits:max,enabled:true});return (await call(buyer,'market',{asset:'USDC',side,currency:'NGN'}))[0]};
const open=(q,units,extra={})=>call(buyer,'open',{quoteId:q.id,expectedPrice:q.price_minor,units,source:'earnings',...bank,requestId:key(),...extra});
// The merchant's stock is their RYVO Wallet.
await db.query('select public.ryvo_wallet_credit($1,100000000,$2,$3)',[merchant,'deposit','test-merchant-funds']);

// Offers: approved merchants, USDC only.
await assert.rejects(()=>call(other,'save-quote',{asset:'USDC'}),/Approved merchant/);
for(const asset of ['SOL','RYVO'])await assert.rejects(()=>call(merchant,'save-quote',{asset,side:'buy',currency:'NGN',priceMinor:1,minUnits:1,maxUnits:2}),/USDC only/);
await assert.rejects(()=>call(merchant,'credit-stock',{units:10000}),/have ended/);
await assert.rejects(()=>call(null,'orders'),/Sign in/);

// Buying: the merchant's USDC is held, then moves straight to the player's RYVO Wallet.
const buy=await quote('buy',160000,2000000,500000000);
assert.equal((await call(null,'market',{asset:'USDC',side:'buy',currency:'NGN'})).length,1,'Visitors can compare real offers');
assert.equal((await call(null,'market',{asset:'SOL',side:'buy',currency:'NGN'})).length,0);
await assert.rejects(()=>open(buy,2000000,{expectedPrice:1}),/price changed/);
await assert.rejects(()=>open(buy,200000000),/can't cover that amount/);
const buyerStart=(await usdc(buyer))[0],requestId=key(),order=await open(buy,2000000,{requestId});
assert.equal((await open(buy,2000000,{requestId})).id,order.id,'Opening twice reserves once');
assert.equal(Number(order.fiat_minor),320000,'$2 at ₦1,600');
assert.deepEqual(await usdc(merchant),[98000000,2000000]);
assert.equal((await call(other,'orders')).length,0,'Other users cannot read bank information');
await assert.rejects(()=>call(other,'release',{id:order.id}),/not found/);
await assert.rejects(()=>call(merchant,'release',{id:order.id}),/unavailable/);
await call(buyer,'mark-paid',{id:order.id});await assert.rejects(()=>call(buyer,'cancel',{id:order.id}),/unavailable/);
await call(merchant,'release',{id:order.id});
assert.equal(await status(order.id),'completed','No admin step');
assert.deepEqual([await usdc(merchant),await usdc(buyer)],[[98000000,0],[buyerStart+2000000,0]]);
await assert.rejects(()=>call(merchant,'release',{id:order.id}),/unavailable/);
assert.equal((await db.query('select count(*)::int n from public.ryvo_treasury_payouts')).rows[0].n,0);

// Unpaid buys: cancelling or running out of time gives the held USDC back, once.
const cancelled=await open(buy,3000000);await call(buyer,'cancel',{id:cancelled.id});
assert.deepEqual(await usdc(merchant),[98000000,0]);
const late=await open(buy,3000000);
await db.query(`update public.ryvo_exchange_orders set expires_at=now()-interval '1 minute' where id=$1`,[late.id]);
await call(buyer,'orders');assert.equal(await status(late.id),'cancelled');
await call(buyer,'orders');assert.deepEqual(await usdc(merchant),[98000000,0]);

// Selling: the player's USDC is held until they confirm the bank payment.
await db.query('select public.ryvo_wallet_credit($1,10000000,$2,$3)',[buyer,'deposit','test-buyer-funds']);
const funds=(await usdc(buyer))[0],sell=await quote('sell',150000,1000000,50000000);
await assert.rejects(()=>open(sell,1000000,{source:'wallet'}),/Sell from your RYVO Wallet/);
await assert.rejects(()=>open(sell,50000000),/doesn't have that much/);
await assert.rejects(()=>open(sell,1000000,{accountNumber:''}),/complete bank details/);
assert.deepEqual(await usdc(buyer),[funds,0],'A refused order holds nothing');
const sold=await open(sell,5000000);
assert.deepEqual(await usdc(buyer),[funds-5000000,5000000]);
await call(merchant,'accept',{id:sold.id});await assert.rejects(()=>call(buyer,'cancel',{id:sold.id}),/unavailable/);
await call(merchant,'fiat-sent',{id:sold.id});await call(buyer,'received',{id:sold.id});
assert.deepEqual([await usdc(buyer),await usdc(merchant)],[[funds-5000000,0],[103000000,0]]);
await assert.rejects(()=>call(buyer,'received',{id:sold.id}),/unavailable/);
const back=await open(sell,2000000);await call(buyer,'cancel',{id:back.id});
assert.deepEqual(await usdc(buyer),[funds-5000000,0],'Cancellation returns exactly the held USDC');
await assert.rejects(()=>call(buyer,'cancel',{id:back.id}),/unavailable/);
// Disputes: only an admin resolves them.
const argued=await open(sell,2000000);await call(merchant,'accept',{id:argued.id});await call(buyer,'dispute',{id:argued.id,reason:'No money'});
await assert.rejects(()=>call(merchant,'resolve',{id:argued.id,outcome:'complete'}),/unavailable/);
await call(admin,'resolve',{id:argued.id,outcome:'refund'});
assert.deepEqual([await usdc(buyer),await usdc(merchant)],[[funds-5000000,0],[103000000,0]]);

// Orders opened in SOL and RYVO Credit before the change still finish as they did.
const old=async(asset,side,units,state,source='wallet')=>(await db.query(`with q as (insert into public.ryvo_exchange_quotes(merchant_id,asset,side,currency,price_minor,min_units,max_units,enabled) values($1,$3,$4,'NGN',160,1,1000000000,true) on conflict(merchant_id,asset,side,currency) do update set enabled=true returning id)
 insert into public.ryvo_exchange_orders(request_id,quote_id,user_id,merchant_id,asset,side,units,currency,fiat_minor,price_minor,source,wallet,merchant_wallet,bank_name,account_name,account_number,terms,status)
 select gen_random_uuid(),q.id,$2,$1,$3,$4,$5,'NGN',1000,160,$7,$8,'11111111111111111111111111111111','Bank','Name','0123456789','',$6 from q returning *`,[merchant,buyer,asset,side,units,state,source,wallet])).rows[0];
// SOL stock arrives only through a server-verified deposit; units are lamports.
const solDep=await service('select public.ryvo_exchange_deposit_open($1,null,$2,$3,$4,$5) data',[merchant,'SOL',1000000000,'11111111111111111111111111111111','sol-float-reference']);
for(let i=0;i<2;i++)await service('select public.ryvo_exchange_deposit_confirm($1,$2,$3) data',[solDep.id,'sol-stock-signature','11111111111111111111111111111111']);
assert.deepEqual(await stock('SOL'),[1000000000,0],'Confirming twice adds once');
const solBuy=await old('SOL','buy',100000000,'awaiting_payment');
await db.query(`update public.ryvo_exchange_stock set reserved=100000000 where merchant_id=$1 and asset='SOL'`,[merchant]);
await assert.rejects(()=>call(buyer,'open',{quoteId:solBuy.quote_id,expectedPrice:160,units:1000,source:'wallet',wallet,...bank,requestId:key()}),/USDC only now/);
await call(buyer,'mark-paid',{id:solBuy.id});await call(merchant,'release',{id:solBuy.id});
assert.deepEqual([await status(solBuy.id),await stock('SOL')],['releasing',[900000000,0]]);
const payout=(await db.query('select * from public.ryvo_treasury_payouts where exchange_order_id=$1',[solBuy.id])).rows[0];
assert.deepEqual([payout.asset,Number(payout.amount_micro),payout.wallet],['SOL',100000000,wallet]);
await service('select public.ryvo_treasury_payout_paid($1,$2,$3) data',[payout.id,admin,'sol-payout-signature']);
assert.equal(await status(solBuy.id),'completed');
const solSell=await old('SOL','sell',100000000,'awaiting_deposit');
const dep=await service('select public.ryvo_exchange_deposit_open($1,$2,$3,null,$4,$5) data',[buyer,solSell.id,'SOL',wallet,'sol-player-reference']);
await assert.rejects(()=>service('select public.ryvo_exchange_deposit_confirm($1,$2,$3) data',[dep.id,'bad-signer','33333333333333333333333333333333']),/wallet does not match/);
await call(buyer,'cancel',{id:solSell.id});
await service('select public.ryvo_exchange_deposit_confirm($1,$2,$3) data',[dep.id,'late-sol-signature',wallet]);
assert.equal((await db.query('select kind from public.ryvo_treasury_payouts where exchange_order_id=$1',[solSell.id])).rows[0].kind,'refund','Late deposits are refunded, never silently credited to merchant');
// RYVO Credit: a held sale is refunded in full, and stock moves to the merchant's own balance once.
const before=await credits(buyer),creditSell=await old('RYVO','sell',200,'funded','credits');
await call(buyer,'cancel',{id:creditSell.id});assert.equal(await credits(buyer),before+200);
await db.query(`insert into public.ryvo_exchange_stock(merchant_id,asset,units,reserved) values($1,'RYVO',1000,100) on conflict(merchant_id,asset) do update set units=1000,reserved=100`,[merchant]);
const mine=await credits(merchant);
assert.equal(Number((await call(merchant,'claim-credit')).credits),900,'Credit held for an open order stays');
assert.equal(await credits(merchant),mine+900);
await assert.rejects(()=>call(merchant,'claim-credit'),/no free RYVO Credit stock/);

await db.exec('set role authenticated');await assert.rejects(()=>db.query('select * from public.ryvo_exchange_deposits'),/permission denied/);await assert.rejects(()=>db.query(`select public.ryvo_exchange_deposit_confirm('${dep.id}','x','${wallet}')`),/permission denied/);await db.exec('reset role');
console.log('P2P checks passed: USDC wallet-to-wallet trades, holds, timeouts, disputes, idempotence, and older SOL and credit orders.');await db.close();
