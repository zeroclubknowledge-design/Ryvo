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
const files = (await readdir(dir)).filter(f => f.endsWith('.sql')).sort();
for (const file of files.filter(f => f < '202611280015')) await db.exec(await readFile(new URL(file, dir), 'utf8'));



const [creator,referrer,buyer,plain,admin]=[1,2,3,4,5].map(n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`);
for(const [i,id] of [creator,referrer,buyer,plain,admin].entries())await db.query('insert into auth.users(id,email,raw_user_meta_data) values($1,$2,$3)',[id,`${i}@example.invalid`,JSON.stringify({username:`user${i}`,referred_by:id===buyer?'user1':undefined})]);
await db.query(`insert into public.ryvo_staff values($1,'admin')`,[admin]);
const b58=()=>{const a='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';return Array.from({length:44},()=>a[Math.floor(Math.random()*58)]).join('')};
await db.query(`insert into public.competitions(id,creator_id,definition,published) values('legacy-economy',$1,'{"id":"legacy-economy","title":"Earlier game","fee":1000,"capacity":2,"joined":1,"winners":1,"winnerShare":23.4,"prize":468,"status":"active"}',true)`,[creator]);
const oldPayment=(await db.query(`insert into public.ryvo_competition_payments(user_id,kind,competition_id,amount_micro,reference,expires_at,status) values($1,'entry','legacy-economy',10000000,$2,now(),'paid') returning id`,[buyer,b58()])).rows[0].id;
await db.query(`insert into public.ryvo_entry_splits(payment_id,competition_id,creator_id,amount_micro,winners_micro,creator_micro,ryvo_micro,referral_micro,referrer_id,pool_micro,winner_share) values($1,'legacy-economy',$2,10000000,2340000,1000000,5000000,2500000,$3,1660000,23.4)`,[oldPayment,creator,referrer]);
await db.exec(await readFile(new URL('../../supabase/migrations/202611280015_economic_phases.sql',import.meta.url),'utf8'));
await db.exec(await readFile(new URL('../../supabase/migrations/202611280015_economic_phases.sql',import.meta.url),'utf8'));
// Later migrations build on 0015, so they run after it, as they do in Supabase.
for (const file of files.filter(f => f > '202611280015_economic_phases.sql')) await db.exec(await readFile(new URL(file, dir), 'utf8'));
const legacy=(await db.query('select * from public.ryvo_entry_splits where payment_id=$1',[oldPayment])).rows[0];assert.equal(legacy.winners_micro,2340000);assert.equal(legacy.referral_micro,2500000);assert.equal(legacy.economy_version,1);
const cases=[[0,1,50,30,10],[1,1,50,30,10],[1000,1,50,30,10],[1001,2,40,30,20],[10000,2,40,30,20],[10001,3,30,40,20],[100000,3,30,40,20],[100001,4,20,40,30],[1000000,4,20,40,30],[1000001,5,10,40,40]];
for(const [users,phase,r,w,ry] of cases){const e=(await db.query('select public.ryvo_economics_for_users($1) data',[users])).rows[0].data;assert.deepEqual([e.phase,e.referrals,e.winners,e.creator,e.ryvo],[phase,r,w,10,ry]);assert.equal(e.referrals+e.winners+e.creator+e.ryvo,100);}
const defaults=(await db.query('select public.ryvo_current_economics() data')).rows[0].data;assert.equal(defaults.unassignedPolicy,'ryvo');assert.equal(defaults.phaseTiming,'entry');
// A local test-only population source avoids creating a million fake accounts.
const population=async users=>db.exec(`create or replace function public.ryvo_current_economics() returns jsonb language sql stable security definer set search_path='' as $$ select public.ryvo_economics_for_users(${users})||jsonb_build_object('unassignedPolicy',unassigned_referrals,'phaseTiming',phase_timing) from public.ryvo_economic_policy where id=1 $$`);
async function service(fn,params){await db.exec('set role service_role');try{return (await db.query(fn,params)).rows[0].data}finally{await db.exec('reset role')}}
const settle=(id)=>service('select public.ryvo_settle_competition_payment($1,$2,$3) data',[id,b58()+b58(),b58()]);
async function launch(){const id=`custom-${crypto.randomUUID()}`,path=`${creator}/${crypto.randomUUID()}.jpg`;const p=await service('select public.ryvo_prepare_competition_payment($1,$2,$3,$4::jsonb,$5) data',[creator,'launch',id,JSON.stringify({title:'Economic phase test',description:'A test artwork for verifying the allocation of entries.',artist:'Creator',fee:1000,capacity:2,winners:1,total:12,artworkPath:path,coverPath:path}),b58()]);await settle(p.id);await db.query("update public.competitions set created_at=now()-interval '2 days' where id=$1",[id]);return id;}
async function join(id,user){const p=await service('select public.ryvo_prepare_competition_payment($1,$2,$3,null,$4) data',[user,'entry',id,b58()]);await settle(p.id);return p.id;}
await db.exec("update public.ryvo_economic_policy set unassigned_referrals='reserve'");
for(const users of [1000,1001,10001,100001,1000001]){await population(users);const e=(await db.query('select public.ryvo_current_economics() data')).rows[0].data,id=await launch(),pid=await join(id,buyer);const row=(await db.query('select * from public.ryvo_entry_splits where payment_id=$1',[pid])).rows[0];assert.equal(row.referral_micro,100000*e.referrals);assert.equal(row.winners_micro,100000*e.winners);assert.equal(row.ryvo_micro,100000*e.ryvo);assert.equal(row.creator_micro,1000000);assert.equal(row.economic_phase,e.phase);assert.equal(row.platform_users,users);assert.equal(row.winners_micro+row.creator_micro+row.ryvo_micro+row.referral_micro+row.referral_reserve_micro+row.pool_micro,10000000);const before=(await db.query('select available_micro from public.ryvo_usdc_earnings where user_id=$1',[referrer])).rows[0].available_micro;await settle(pid);assert.equal((await db.query('select available_micro from public.ryvo_usdc_earnings where user_id=$1',[referrer])).rows[0].available_micro,before,'Repeated payment must not pay again');}
// Cross a phase boundary within one competition; the funded pool is the sum of real allocations.
await population(10000);const cross=await launch();await join(cross,buyer);await population(10001);await join(cross,plain);const def=(await db.query('select definition from public.competitions where id=$1',[cross])).rows[0].definition;assert.equal(def.prize,700);assert.equal(def.fundedWinnerMicro,7000000);assert.equal(def.status,'active');
const reserve=(await db.query('select referral_reserve_micro from public.ryvo_entry_splits s join public.ryvo_competition_payments p on p.id=s.payment_id where p.user_id=$1 and s.competition_id=$2',[plain,cross])).rows[0];assert.equal(reserve.referral_reserve_micro,3000000);
// Alternative policies are explicit, persisted choices; a reserve policy never becomes extra RYVO.
for(const policy of ['ryvo','winners']){await db.query('update public.ryvo_economic_policy set unassigned_referrals=$1',[policy]);const id=await launch(),pid=await join(id,plain),row=(await db.query('select * from public.ryvo_entry_splits where payment_id=$1',[pid])).rows[0];assert.equal(row.referral_reserve_micro,0);assert.equal(policy==='ryvo'?row.ryvo_micro:row.winners_micro,policy==='ryvo'?5000000:7000000);}
await db.exec("update public.ryvo_economic_policy set unassigned_referrals='reserve',phase_timing='launch'");await population(1000);const locked=await launch();await population(10001);const pid=await join(locked,buyer);assert.equal((await db.query('select economic_phase from public.ryvo_entry_splits where payment_id=$1',[pid])).rows[0].economic_phase,1,'Launch-lock policy uses the recorded launch phase');
const creatorBalance=(await db.query('select available_micro from public.ryvo_usdc_earnings where user_id=$1',[creator])).rows[0].available_micro;
const creatorTotal=(await db.query('select sum(creator_micro)::bigint total from public.ryvo_entry_splits where economy_version=2 and creator_id=$1',[creator])).rows[0].total;assert.equal(creatorBalance,creatorTotal);
await db.query("select set_config('request.jwt.claim.sub',$1,false)",[admin]);
const economy=(await db.query("select public.ryvo_economy('report') data")).rows[0].data;assert.ok(economy.totals.referralReserve>=3000000);assert.equal(economy.current.phase,3);
await db.exec('set role authenticated');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[buyer]);await assert.rejects(()=>db.query('update public.ryvo_economic_policy set phase_timing=\'launch\''),/permission denied/);await assert.rejects(()=>db.query('update public.ryvo_entry_splits set referral_micro=0'),/permission denied/);await db.exec('reset role');
console.log('Economic phase checks passed: all boundaries, full-entry allocations, historical preservation, replay safety, cross-phase pools, creator credits and referral reserve policies.');await db.close();
