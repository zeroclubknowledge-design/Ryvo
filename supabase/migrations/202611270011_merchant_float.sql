-- Run in Supabase SQL Editor after 202611220010_population_referrals.sql.
-- Merchants work through a float held in Ryvo's treasury.
--
--  Float     A merchant sends USDC to the treasury (the same address entry
--            payments go to). Once it confirms on Solana, it shows as their float.
--  Fund      A player joining or launching a competition can pay a merchant in
--            local currency instead of USDC. The merchant's float must cover the
--            amount; it is reserved while the player pays. When the merchant
--            confirms the money arrived, the float pays the competition.
--  Cash-out  A player sells USDC (from their Ryvo earnings, or sent from their
--            wallet to the treasury) to a merchant. Ryvo holds it while the
--            merchant pays the player. When the player confirms receipt, the
--            USDC is queued for an admin to send to the merchant's Phantom wallet.
--  Rewards   Each counted transaction ($2 or more, not the merchant's own
--            accounts, at most 3 per player per merchant a day) earns 0.5 RYVO
--            Token. Every 100th counted transaction adds $10, withdrawable once
--            it reaches $10; the count then starts again.
-- The old wallet-to-wallet P2P market is retired: its ads are switched off.
-- Entry fees now start at $2.
-- Units: USDC in micro (1e6); local currency in minor units (kobo for NGN).
begin;
do $$ begin
 if to_regclass('public.ryvo_merchants') is null or to_regclass('public.ryvo_usdc_earnings') is null
   or to_regclass('public.ryvo_competition_payments') is null or to_regclass('public.ryvo_p2p_ads') is null then
  raise exception 'Run the earlier migrations (through 202611220010_population_referrals.sql) in this Supabase project first.';
 end if;
end $$;

-- $2 entries -------------------------------------------------------------
create or replace function public.ryvo_prepare_competition_payment(actor uuid,pay_kind text,competition text,launch_draft jsonb,ref text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c public.competitions; d jsonb; fee int; cap int; win int; share int; total int; amount bigint; p public.ryvo_competition_payments;
 art_path text; cover_path text;
begin
 if actor is null then raise exception 'Sign in to continue.'; end if;
 if pay_kind='launch' then
  if competition !~ '^custom-[a-f0-9-]{36}$' then raise exception 'Invalid competition.'; end if;
  if exists(select 1 from public.competitions where id=competition) then raise exception 'This competition already exists.'; end if;
  if (select count(*) from public.competitions where creator_id=actor and created_at>now()-interval '1 day')>=5 then raise exception 'You can launch up to five competitions a day.'; end if;
  fee:=(launch_draft->>'fee')::int; cap:=(launch_draft->>'capacity')::int; win:=(launch_draft->>'winners')::int; share:=10; total:=(launch_draft->>'total')::int;
  art_path:=launch_draft->>'artworkPath'; cover_path:=launch_draft->>'coverPath';
  if length(trim(coalesce(launch_draft->>'title','')))not between 3 and 70
   or length(trim(coalesce(launch_draft->>'description','')))not between 20 and 1200
   or length(trim(coalesce(launch_draft->>'artist','')))not between 2 and 80
   or fee not in (200,500,1000,2000)
   or total not between 10 and 50 or cap not between 2 and 10000 or win not between 1 and cap
   or art_path !~ ('^'||actor::text||'/[a-f0-9-]{36}\.(jpg|png|webp)$')
   or cover_path !~ ('^'||actor::text||'/[a-f0-9-]{36}\.(jpg|png|webp)$')
  then raise exception 'Check your artwork, title, story, 10–50 pieces, player capacity, winner slots and entry fee.'; end if;
  -- Launch fee in cents (same formula as web/lib/launch-fee.ts).
  amount:=ceil(100 + cap*1 + win*10 + cap::numeric*total*0.05)::bigint*10000;
  d:=jsonb_build_object('title',trim(launch_draft->>'title'),'description',trim(launch_draft->>'description'),'artist',trim(launch_draft->>'artist'),
   'fee',fee,'capacity',cap,'winners',win,'creatorShare',share,'total',total,'artworkPath',art_path,'coverPath',cover_path);
 elsif pay_kind='entry' then
  select * into c from public.competitions where id=competition and published;
  if not found then raise exception 'This competition is unavailable.'; end if;
  if c.definition->>'status'<>'open' then raise exception 'Registration for this competition has closed.'; end if;
  if (c.definition->>'joined')::int>=(c.definition->>'capacity')::int then raise exception 'This competition is full.'; end if;
  if exists(select 1 from public.competition_entries where competition_id=competition and user_id=actor) then raise exception 'You have already joined this competition.'; end if;
  amount:=(c.definition->>'fee')::bigint*10000;
  update public.ryvo_competition_payments set status='expired' where user_id=actor and competition_id=competition and kind='entry' and status='pending';
 else
  raise exception 'Invalid payment.';
 end if;
 insert into public.ryvo_competition_payments(user_id,kind,competition_id,amount_micro,reference,draft,expires_at)
 values(actor,pay_kind,competition,amount,ref,d,now()+interval '15 minutes') returning * into p;
 return jsonb_build_object('id',p.id,'amountMicro',p.amount_micro,'reference',p.reference,'expiresAt',p.expires_at);
end $$;
revoke all on function public.ryvo_prepare_competition_payment(uuid,text,text,jsonb,text) from public,anon,authenticated;
grant execute on function public.ryvo_prepare_competition_payment(uuid,text,text,jsonb,text) to service_role;

-- Tables ----------------------------------------------------------------
create table if not exists public.ryvo_merchant_desks(
 merchant_id uuid primary key references public.ryvo_merchants(user_id),
 currency text not null default 'NGN' check(currency ~ '^[A-Z]{3}$'),
 buy_rate_minor bigint not null default 0 check(buy_rate_minor between 0 and 100000000000),   -- what a player pays the merchant per 1 USDC
 sell_rate_minor bigint not null default 0 check(sell_rate_minor between 0 and 100000000000), -- what the merchant pays a player per 1 USDC
 float_micro bigint not null default 0 check(float_micro>=0),
 reserved_micro bigint not null default 0 check(reserved_micro>=0),
 cashout_max_micro bigint not null default 500000000 check(cashout_max_micro between 2000000 and 1000000000000),
 payout_wallet text check(payout_wallet ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
 phantom_username text check(phantom_username ~ '^[a-z0-9_]{3,30}$'),
 online boolean not null default false,
 tokens numeric(18,1) not null default 0,
 reward_cycle int not null default 0 check(reward_cycle between 0 and 99),
 counted_total int not null default 0,
 bonus_micro bigint not null default 0 check(bonus_micro>=0),
 updated_at timestamptz not null default now(),
 check(reserved_micro<=float_micro)
);
create table if not exists public.ryvo_merchant_orders(
 id uuid primary key default gen_random_uuid(),
 kind text not null check(kind in ('fund','cashout')),
 user_id uuid not null references auth.users(id),
 merchant_id uuid not null references public.ryvo_merchants(user_id),
 amount_micro bigint not null check(amount_micro between 1 and 1000000000000),
 currency text not null, rate_minor bigint not null check(rate_minor>0), fiat_minor bigint not null check(fiat_minor>0),
 payment_id uuid unique references public.ryvo_competition_payments(id),
 purpose text not null default '',
 source text check(source in ('earnings','wallet')),
 user_wallet text check(user_wallet ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
 -- Who receives the local currency: the merchant (fund) or the player (cash-out).
 bank_name text not null, account_name text not null, account_number text not null,
 status text not null check(status in ('awaiting_payment','paid','awaiting_deposit','awaiting_merchant','fiat_sent','completed','cancelled','expired','disputed','refunded')),
 counted boolean not null default false,
 note text,
 created_at timestamptz not null default now(), expires_at timestamptz not null,
 paid_at timestamptz, completed_at timestamptz
);
create index if not exists ryvo_merchant_orders_user on public.ryvo_merchant_orders(user_id,created_at desc);
create index if not exists ryvo_merchant_orders_merchant on public.ryvo_merchant_orders(merchant_id,created_at desc);
create table if not exists public.ryvo_treasury_deposits(
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id),
 kind text not null check(kind in ('float','cashout')),
 order_id uuid references public.ryvo_merchant_orders(id),
 amount_micro bigint not null check(amount_micro between 1000000 and 1000000000000),
 reference text not null unique check(reference ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
 status text not null default 'pending' check(status in ('pending','confirmed','expired')),
 signature text unique, payer text,
 created_at timestamptz not null default now(), expires_at timestamptz not null, confirmed_at timestamptz
);
create table if not exists public.ryvo_treasury_payouts(
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id),
 kind text not null check(kind in ('cashout','float','bonus','refund')),
 order_id uuid references public.ryvo_merchant_orders(id),
 amount_micro bigint not null check(amount_micro>0),
 wallet text not null check(wallet ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
 phantom_username text,
 status text not null default 'queued' check(status in ('queued','paid')),
 reference text unique, signature text unique,
 created_at timestamptz not null default now(), paid_at timestamptz
);
create table if not exists public.ryvo_token_entries(
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id),
 amount numeric(18,1) not null,
 reason text not null,
 reference text not null unique,
 created_at timestamptz not null default now()
);
alter table public.ryvo_merchant_desks enable row level security;
alter table public.ryvo_merchant_orders enable row level security;
alter table public.ryvo_treasury_deposits enable row level security;
alter table public.ryvo_treasury_payouts enable row level security;
alter table public.ryvo_token_entries enable row level security;
revoke all on public.ryvo_merchant_desks, public.ryvo_merchant_orders, public.ryvo_treasury_deposits, public.ryvo_treasury_payouts, public.ryvo_token_entries from anon, authenticated;

-- Retire the wallet-to-wallet market.
update public.ryvo_p2p_ads set enabled=false, updated_at=now() where enabled;
update public.ryvo_p2p_orders set status='cancelled', closed_reason='The P2P market moved to merchant floats' where status='awaiting_payment';
do $$ declare n int; begin
 select count(*) into n from public.ryvo_p2p_orders where status in ('paid','disputed');
 if n>0 then raise notice '% old P2P order(s) are paid or disputed. Settle them with the merchant directly.', n; end if;
end $$;

-- Helpers ----------------------------------------------------------------
create or replace function public.ryvo_random_reference() returns text language sql volatile set search_path='' as $$
 select string_agg(substr('123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz',1+floor(random()*58)::int,1),'') from generate_series(1,44)
$$;

create or replace function public.ryvo_credit_earnings(target uuid, micro bigint, ref text) returns void
language sql security definer set search_path='' as $$
 insert into public.ryvo_usdc_entries(user_id,amount_micro,kind,reference) values(target,micro,'refund',ref);
 insert into public.ryvo_usdc_earnings(user_id,available_micro) values(target,micro)
 on conflict(user_id) do update set available_micro=public.ryvo_usdc_earnings.available_micro+excluded.available_micro;
$$;

-- Give a cash-out's USDC back to the player: earnings return to their balance;
-- USDC they sent from their wallet is queued to be sent back to it.
create or replace function public.ryvo_refund_cashout(order_id uuid, reason text) returns void
language plpgsql security definer set search_path='' as $$
declare o public.ryvo_merchant_orders;
begin
 select * into o from public.ryvo_merchant_orders where id=order_id for update;
 if o.status in ('awaiting_merchant','fiat_sent','disputed') then
  if o.source='earnings' then
   update public.ryvo_usdc_earnings set reserved_micro=reserved_micro-o.amount_micro, available_micro=available_micro+o.amount_micro where user_id=o.user_id;
  else
   insert into public.ryvo_treasury_payouts(user_id,kind,order_id,amount_micro,wallet) values(o.user_id,'refund',o.id,o.amount_micro,o.user_wallet);
  end if;
  update public.ryvo_merchant_orders set status='refunded', note=reason where id=o.id;
 elsif o.status='awaiting_deposit' then
  update public.ryvo_merchant_orders set status='cancelled', note=reason where id=o.id;
  update public.ryvo_treasury_deposits set status='expired' where order_id=o.id and status='pending';
 end if;
end $$;

-- Close a funding order that never got paid: free the float and the competition payment.
create or replace function public.ryvo_close_fund(order_id uuid, final_status text, reason text) returns void
language plpgsql security definer set search_path='' as $$
declare o public.ryvo_merchant_orders;
begin
 select * into o from public.ryvo_merchant_orders where id=order_id for update;
 if o.status not in ('awaiting_payment','paid','disputed') then return; end if;
 update public.ryvo_merchant_desks set reserved_micro=reserved_micro-o.amount_micro, updated_at=now() where merchant_id=o.merchant_id;
 update public.ryvo_competition_payments set status='expired' where id=o.payment_id and status='pending';
 update public.ryvo_merchant_orders set status=final_status, note=reason where id=o.id;
end $$;

create or replace function public.ryvo_merchant_expire() returns void language plpgsql security definer set search_path='' as $$
declare r record;
begin
 for r in select id from public.ryvo_merchant_orders where kind='fund' and status='awaiting_payment' and expires_at<now() loop
  perform public.ryvo_close_fund(r.id,'expired','Payment window closed');
 end loop;
 for r in select id from public.ryvo_merchant_orders where kind='cashout' and status in ('awaiting_deposit','awaiting_merchant') and expires_at<now() loop
  perform public.ryvo_refund_cashout(r.id,'The merchant didn''t pay in time');
 end loop;
 update public.ryvo_treasury_deposits set status='expired' where status='pending' and kind='float' and expires_at<now();
end $$;

-- Count a completed transaction toward the merchant's rewards.
create or replace function public.ryvo_count_merchant_order(order_id uuid) returns void
language plpgsql security definer set search_path='' as $$
declare o public.ryvo_merchant_orders; d public.ryvo_merchant_desks; m public.ryvo_merchants; player_wallet text;
begin
 select * into o from public.ryvo_merchant_orders where id=order_id for update;
 if o.status<>'completed' or o.counted or o.amount_micro<2000000 or o.user_id=o.merchant_id then return; end if;
 select * into d from public.ryvo_merchant_desks where merchant_id=o.merchant_id for update;
 select * into m from public.ryvo_merchants where user_id=o.merchant_id;
 select address into player_wallet from public.ryvo_wallet_connections where user_id=o.user_id;
 -- The merchant's own wallets or bank account on the player's side never count.
 if coalesce(o.user_wallet,player_wallet,'-') in (coalesce(d.payout_wallet,'+'),coalesce((select address from public.ryvo_wallet_connections where user_id=o.merchant_id),'+'))
   or coalesce(player_wallet,'-')=coalesce(d.payout_wallet,'+')
   or (o.kind='cashout' and o.account_number=m.account_number) then return; end if;
 if (select count(*) from public.ryvo_merchant_orders where merchant_id=o.merchant_id and user_id=o.user_id and counted and completed_at>now()-interval '1 day')>=3 then return; end if;
 update public.ryvo_merchant_orders set counted=true where id=o.id;
 insert into public.ryvo_token_entries(user_id,amount,reason,reference) values(o.merchant_id,0.5,'Merchant transaction','merchant-order:'||o.id);
 update public.ryvo_merchant_desks set tokens=tokens+0.5, counted_total=counted_total+1,
  reward_cycle=(reward_cycle+1)%100,
  bonus_micro=bonus_micro+case when reward_cycle=99 then 10000000 else 0 end, updated_at=now()
 where merchant_id=o.merchant_id;
end $$;

-- Merchant confirms a funding payment arrived: the float pays the competition.
create or replace function public.ryvo_complete_fund(order_id uuid, count_it boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare o public.ryvo_merchant_orders; p public.ryvo_competition_payments; settled jsonb;
begin
 select * into o from public.ryvo_merchant_orders where id=order_id for update;
 select * into p from public.ryvo_competition_payments where id=o.payment_id for update;
 update public.ryvo_merchant_desks set float_micro=float_micro-o.amount_micro, reserved_micro=reserved_micro-o.amount_micro, updated_at=now() where merchant_id=o.merchant_id;
 update public.ryvo_merchant_orders set status='completed', completed_at=now() where id=o.id;
 if p.status='expired' then update public.ryvo_competition_payments set status='pending' where id=p.id; end if;
 settled:=public.ryvo_settle_competition_payment(p.id,'merchant-float:'||o.id||':'||p.reference,null);
 if settled->>'status'='refund_due' then
  -- The competition filled while the player paid: their money becomes USDC earnings.
  perform public.ryvo_credit_earnings(o.user_id,o.amount_micro,'merchant-refund:'||o.id);
  update public.ryvo_merchant_orders set note='The competition filled first. The amount was added to your Ryvo earnings.' where id=o.id;
 end if;
 if count_it then perform public.ryvo_count_merchant_order(o.id); end if;
 insert into public.ryvo_audit(actor,action,subject) values(o.merchant_id,'merchant:fund-completed',o.id::text);
 return settled;
end $$;

-- Player confirms the merchant paid them: queue the USDC for the merchant.
create or replace function public.ryvo_complete_cashout(order_id uuid, count_it boolean) returns void
language plpgsql security definer set search_path='' as $$
declare o public.ryvo_merchant_orders; d public.ryvo_merchant_desks;
begin
 select * into o from public.ryvo_merchant_orders where id=order_id for update;
 select * into d from public.ryvo_merchant_desks where merchant_id=o.merchant_id;
 if o.source='earnings' then
  update public.ryvo_usdc_earnings set reserved_micro=reserved_micro-o.amount_micro where user_id=o.user_id;
  insert into public.ryvo_usdc_entries(user_id,amount_micro,kind,reference) values(o.user_id,-o.amount_micro,'cashout','merchant-cashout:'||o.id);
 end if;
 update public.ryvo_merchant_orders set status='completed', completed_at=now() where id=o.id;
 insert into public.ryvo_treasury_payouts(user_id,kind,order_id,amount_micro,wallet,phantom_username)
 values(o.merchant_id,'cashout',o.id,o.amount_micro,d.payout_wallet,d.phantom_username);
 if count_it then perform public.ryvo_count_merchant_order(o.id); end if;
 insert into public.ryvo_audit(actor,action,subject) values(o.user_id,'merchant:cashout-completed',o.id::text);
end $$;

-- Main entry point for players, merchants and admins ---------------------
create or replace function public.ryvo_merchant_market(action text, payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); is_admin boolean; amount bigint; o public.ryvo_merchant_orders; d public.ryvo_merchant_desks;
 m public.ryvo_merchants; prepared jsonb; pay public.ryvo_competition_payments; r record; e public.ryvo_usdc_earnings; title text;
begin
 if uid is null then raise exception 'Sign in to continue.'; end if;
 perform public.ryvo_merchant_expire();
 select exists(select 1 from public.ryvo_staff where user_id=uid and role='admin') into is_admin;
 amount:=nullif(payload->>'amountMicro','')::bigint;

 -- Players -------------------------------------------------------------
 if action in ('fund-merchants','cashout-merchants') then
  if amount is null or amount<2000000 then raise exception 'The minimum is $2.'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id',k.merchant_id,'name',mm.name,'currency',k.currency,
    'rate',case when action='fund-merchants' then k.buy_rate_minor else k.sell_rate_minor end,
    'fiatMinor',case when action='fund-merchants' then ceil(amount::numeric*k.buy_rate_minor/1000000) else floor(amount::numeric*k.sell_rate_minor/1000000) end,
    'availableMicro',case when action='fund-merchants' then k.float_micro-k.reserved_micro else k.cashout_max_micro end,
    'completed',(select count(*) from public.ryvo_merchant_orders x where x.merchant_id=k.merchant_id and x.status='completed'),
    'minutes',(select round(avg(extract(epoch from (x.completed_at-x.created_at))/60)) from public.ryvo_merchant_orders x where x.merchant_id=k.merchant_id and x.status='completed' and x.created_at>now()-interval '30 days'))
    order by case when action='fund-merchants' then k.buy_rate_minor else -k.sell_rate_minor end)
   from public.ryvo_merchant_desks k join public.ryvo_merchants mm on mm.user_id=k.merchant_id
   where mm.status='approved' and k.online and k.merchant_id<>uid
     and (case when action='fund-merchants' then k.buy_rate_minor>0 and k.float_micro-k.reserved_micro>=amount
          else k.sell_rate_minor>0 and k.cashout_max_micro>=amount and k.payout_wallet is not null end)),'[]');
 end if;

 if action='fund-open' then
  if (select count(*) from public.ryvo_merchant_orders where user_id=uid and status in ('awaiting_payment','paid','awaiting_deposit','awaiting_merchant','fiat_sent','disputed'))>=3 then
   raise exception 'Finish your open merchant orders before starting another.'; end if;
  select * into d from public.ryvo_merchant_desks where merchant_id=(payload->>'merchantId')::uuid for update;
  select * into m from public.ryvo_merchants where user_id=d.merchant_id;
  if d.merchant_id is null or m.status<>'approved' or not d.online or d.buy_rate_minor<=0 then raise exception 'This merchant isn''t taking orders right now.'; end if;
  if d.merchant_id=uid then raise exception 'You can''t pay yourself.'; end if;
  prepared:=public.ryvo_prepare_competition_payment(uid,payload->>'kind',payload->>'competitionId',
   case when payload->>'kind'='launch' then payload->'draft' else null end,public.ryvo_random_reference());
  if payload ? 'expectedMicro' and payload->>'expectedMicro'<>prepared->>'amountMicro' then
   raise exception 'The price changed to % USDC. Refresh the page and review it before paying.', round((prepared->>'amountMicro')::numeric/1000000,2); end if;
  -- An earlier funding order for this competition is replaced by this one.
  for r in select x.id from public.ryvo_merchant_orders x join public.ryvo_competition_payments cp on cp.id=x.payment_id
   where x.user_id=uid and x.kind='fund' and x.status='awaiting_payment' and cp.competition_id=payload->>'competitionId' loop
   perform public.ryvo_close_fund(r.id,'cancelled','Replaced by a newer order');
  end loop;
  select * into d from public.ryvo_merchant_desks where merchant_id=d.merchant_id for update;
  if d.float_micro-d.reserved_micro<(prepared->>'amountMicro')::bigint then raise exception 'This merchant can''t cover that amount right now. Choose another.'; end if;
  update public.ryvo_competition_payments set expires_at=now()+interval '30 minutes' where id=(prepared->>'id')::uuid;
  update public.ryvo_merchant_desks set reserved_micro=reserved_micro+(prepared->>'amountMicro')::bigint, updated_at=now() where merchant_id=d.merchant_id;
  title:=case when payload->>'kind'='launch' then 'Launch · '||coalesce(payload->'draft'->>'title','')
   else 'Entry · '||coalesce((select definition->>'title' from public.competitions where id=payload->>'competitionId'),'') end;
  insert into public.ryvo_merchant_orders(kind,user_id,merchant_id,amount_micro,currency,rate_minor,fiat_minor,payment_id,purpose,bank_name,account_name,account_number,status,expires_at)
  values('fund',uid,d.merchant_id,(prepared->>'amountMicro')::bigint,d.currency,d.buy_rate_minor,
   ceil((prepared->>'amountMicro')::numeric*d.buy_rate_minor/1000000),(prepared->>'id')::uuid,left(title,120),
   m.bank_name,m.account_name,m.account_number,'awaiting_payment',now()+interval '30 minutes') returning * into o;
  return jsonb_build_object('id',o.id);
 end if;

 if action='cashout-open' then
  if amount is null or amount<2000000 then raise exception 'The minimum cash-out is $2.'; end if;
  if (select count(*) from public.ryvo_merchant_orders where user_id=uid and status in ('awaiting_payment','paid','awaiting_deposit','awaiting_merchant','fiat_sent','disputed'))>=3 then
   raise exception 'Finish your open merchant orders before starting another.'; end if;
  if length(trim(coalesce(payload->>'bankName','')))<2 or length(trim(coalesce(payload->>'accountName','')))<2 or coalesce(payload->>'accountNumber','') !~ '^[0-9]{6,20}$' then
   raise exception 'Add the bank account the merchant should pay.'; end if;
  select * into d from public.ryvo_merchant_desks where merchant_id=(payload->>'merchantId')::uuid;
  select * into m from public.ryvo_merchants where user_id=d.merchant_id;
  if d.merchant_id is null or m.status<>'approved' or not d.online or d.sell_rate_minor<=0 or d.payout_wallet is null then raise exception 'This merchant isn''t buying right now.'; end if;
  if d.merchant_id=uid then raise exception 'You can''t sell to yourself.'; end if;
  if amount>d.cashout_max_micro then raise exception 'This merchant buys up to % USDC per order.', round(d.cashout_max_micro::numeric/1000000,2); end if;
  if payload->>'source'='earnings' then
   select * into e from public.ryvo_usdc_earnings where user_id=uid for update;
   if coalesce(e.available_micro,0)<amount then raise exception 'You have % USDC available in Ryvo earnings.', round(coalesce(e.available_micro,0)::numeric/1000000,2); end if;
   update public.ryvo_usdc_earnings set available_micro=available_micro-amount, reserved_micro=reserved_micro+amount where user_id=uid;
  elsif payload->>'source'='wallet' then
   if coalesce(payload->>'wallet','') !~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$' then raise exception 'Connect the wallet you''re selling from.'; end if;
  else raise exception 'Choose where the USDC comes from.'; end if;
  insert into public.ryvo_merchant_orders(kind,user_id,merchant_id,amount_micro,currency,rate_minor,fiat_minor,purpose,source,user_wallet,bank_name,account_name,account_number,status,expires_at)
  values('cashout',uid,d.merchant_id,amount,d.currency,d.sell_rate_minor,floor(amount::numeric*d.sell_rate_minor/1000000),'Cash-out',payload->>'source',
   case when payload->>'source'='wallet' then payload->>'wallet' end,trim(payload->>'bankName'),trim(payload->>'accountName'),payload->>'accountNumber',
   case when payload->>'source'='wallet' then 'awaiting_deposit' else 'awaiting_merchant' end,
   now()+case when payload->>'source'='wallet' then interval '15 minutes' else interval '60 minutes' end) returning * into o;
  return jsonb_build_object('id',o.id,'status',o.status);
 end if;

 if action='earnings' then
  return coalesce((select jsonb_build_object('availableMicro',available_micro,'reservedMicro',reserved_micro) from public.ryvo_usdc_earnings where user_id=uid),jsonb_build_object('availableMicro',0,'reservedMicro',0));
 end if;

 if action='my-orders' then
  return coalesce((select jsonb_agg(to_jsonb(x)-'counted'||jsonb_build_object('merchant',(select name from public.ryvo_merchants where user_id=x.merchant_id),
    'competitionId',(select competition_id from public.ryvo_competition_payments where id=x.payment_id)) order by x.created_at desc)
   from (select * from public.ryvo_merchant_orders where user_id=uid order by created_at desc limit 30) x),'[]');
 end if;

 if action in ('mark-paid','cancel','confirm-received','dispute','confirm-payment','decline','fiat-sent','resolve') then
  select * into o from public.ryvo_merchant_orders where id=(payload->>'id')::uuid for update;
  if not found or (uid not in (o.user_id,o.merchant_id) and not is_admin) then raise exception 'Order not found.'; end if;
  if action='mark-paid' then
   if o.user_id<>uid or o.kind<>'fund' or o.status<>'awaiting_payment' then raise exception 'This order can''t be marked paid now.'; end if;
   update public.ryvo_merchant_orders set status='paid', paid_at=now() where id=o.id;
  elsif action='cancel' then
   if o.user_id<>uid then raise exception 'Order not found.'; end if;
   if o.kind='fund' and o.status='awaiting_payment' then perform public.ryvo_close_fund(o.id,'cancelled','Cancelled by you');
   elsif o.kind='cashout' and o.status in ('awaiting_deposit','awaiting_merchant') then perform public.ryvo_refund_cashout(o.id,'Cancelled by you');
   else raise exception 'Once money has moved, open an appeal instead of cancelling.'; end if;
  elsif action='confirm-received' then
   if o.user_id<>uid or o.kind<>'cashout' or o.status not in ('awaiting_merchant','fiat_sent') then raise exception 'This order can''t be confirmed now.'; end if;
   perform public.ryvo_complete_cashout(o.id,true);
  elsif action='confirm-payment' then
   if o.merchant_id<>uid or o.kind<>'fund' or o.status not in ('awaiting_payment','paid') then raise exception 'This order can''t be confirmed now.'; end if;
   return public.ryvo_complete_fund(o.id,true);
  elsif action='fiat-sent' then
   if o.merchant_id<>uid or o.kind<>'cashout' or o.status<>'awaiting_merchant' then raise exception 'This order can''t be updated now.'; end if;
   update public.ryvo_merchant_orders set status='fiat_sent', paid_at=now() where id=o.id;
  elsif action='decline' then
   if o.merchant_id<>uid then raise exception 'Order not found.'; end if;
   if o.kind='fund' and o.status='awaiting_payment' then perform public.ryvo_close_fund(o.id,'cancelled','The merchant declined this order');
   elsif o.kind='cashout' and o.status='awaiting_merchant' then perform public.ryvo_refund_cashout(o.id,'The merchant declined this order');
   else raise exception 'Once money has moved, open an appeal instead.'; end if;
  elsif action='dispute' then
   if uid not in (o.user_id,o.merchant_id) then raise exception 'Order not found.'; end if;
   if not ((o.kind='fund' and o.status='paid') or (o.kind='cashout' and o.status='fiat_sent')) then raise exception 'Appeals open once money has been sent.'; end if;
   update public.ryvo_merchant_orders set status='disputed', note=left(coalesce(payload->>'reason','Appeal opened'),300) where id=o.id;
  else
   if not is_admin then raise exception 'Administrator access required.'; end if;
   if o.status<>'disputed' then raise exception 'Only orders under appeal are resolved here.'; end if;
   if payload->>'outcome'='complete' then
    if o.kind='fund' then perform public.ryvo_complete_fund(o.id,false); else perform public.ryvo_complete_cashout(o.id,false); end if;
   elsif payload->>'outcome'='cancel' then
    if o.kind='fund' then perform public.ryvo_close_fund(o.id,'cancelled','Cancelled by Ryvo after appeal'); else perform public.ryvo_refund_cashout(o.id,'Refunded by Ryvo after appeal'); end if;
   else raise exception 'Choose an outcome.'; end if;
  end if;
  insert into public.ryvo_audit(actor,action,subject) values(uid,'merchant:'||action,o.id::text);
  return jsonb_build_object('status','ok');
 end if;

 -- Merchants ------------------------------------------------------------
 select * into m from public.ryvo_merchants where user_id=uid;
 if action in ('desk','save-desk','withdraw-float','withdraw-bonus') then
  if not found or m.status<>'approved' then raise exception 'Only approved merchants can use the merchant desk.'; end if;
  insert into public.ryvo_merchant_desks(merchant_id) values(uid) on conflict do nothing;
 end if;
 if action='desk' then
  select * into d from public.ryvo_merchant_desks where merchant_id=uid;
  return jsonb_build_object('desk',to_jsonb(d),'merchant',jsonb_build_object('name',m.name,'bank',m.bank_name,'accountName',m.account_name,'accountNumber',m.account_number),
   'orders',coalesce((select jsonb_agg(to_jsonb(x)||jsonb_build_object('player',coalesce((select raw_user_meta_data->>'username' from auth.users where id=x.user_id),'Player')) order by x.created_at desc)
     from (select * from public.ryvo_merchant_orders where merchant_id=uid order by created_at desc limit 50) x),'[]'),
   'deposits',coalesce((select jsonb_agg(to_jsonb(x)-'reference' order by x.created_at desc) from (select * from public.ryvo_treasury_deposits where user_id=uid and kind='float' and status='confirmed' order by created_at desc limit 20) x),'[]'),
   'payouts',coalesce((select jsonb_agg(to_jsonb(x)-'reference' order by x.created_at desc) from (select * from public.ryvo_treasury_payouts where user_id=uid order by created_at desc limit 30) x),'[]'));
 end if;
 if action='save-desk' then
  if coalesce(payload->>'currency','') !~ '^[A-Z]{3}$' then raise exception 'Choose a currency.'; end if;
  if nullif(payload->>'payoutWallet','') is not null and payload->>'payoutWallet' !~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$' then raise exception 'Enter a valid Solana wallet address.'; end if;
  if nullif(payload->>'phantomUsername','') is not null and lower(ltrim(payload->>'phantomUsername','@')) !~ '^[a-z0-9_]{3,30}$' then raise exception 'Enter your Phantom username, like @ryvo_merchant.'; end if;
  if nullif(payload->>'payoutWallet','') is null and ((payload->>'online')::boolean or exists(select 1 from public.ryvo_merchant_orders
    where merchant_id=uid and kind='cashout' and status in ('awaiting_deposit','awaiting_merchant','fiat_sent','disputed'))) then
   raise exception 'Add your Phantom wallet address. Ryvo pays your cash-out orders into it.'; end if;
  update public.ryvo_merchant_desks set currency=payload->>'currency',
   buy_rate_minor=greatest(0,coalesce((payload->>'buyRate')::bigint,0)), sell_rate_minor=greatest(0,coalesce((payload->>'sellRate')::bigint,0)),
   cashout_max_micro=greatest(2000000,coalesce((payload->>'cashoutMaxMicro')::bigint,500000000)),
   payout_wallet=nullif(payload->>'payoutWallet',''), phantom_username=nullif(lower(ltrim(payload->>'phantomUsername','@')),''),
   online=coalesce((payload->>'online')::boolean,false), updated_at=now()
  where merchant_id=uid returning * into d;
  return to_jsonb(d);
 end if;
 if action='withdraw-float' then
  select * into d from public.ryvo_merchant_desks where merchant_id=uid for update;
  if d.payout_wallet is null then raise exception 'Add your Phantom wallet address first.'; end if;
  if amount is null or amount<1000000 then raise exception 'Withdraw at least $1.'; end if;
  if amount>d.float_micro-d.reserved_micro then raise exception 'You have % USDC free to withdraw.', round((d.float_micro-d.reserved_micro)::numeric/1000000,2); end if;
  update public.ryvo_merchant_desks set float_micro=float_micro-amount, updated_at=now() where merchant_id=uid;
  insert into public.ryvo_treasury_payouts(user_id,kind,amount_micro,wallet,phantom_username) values(uid,'float',amount,d.payout_wallet,d.phantom_username);
  insert into public.ryvo_audit(actor,action,subject) values(uid,'merchant:withdraw-float',amount::text);
  return jsonb_build_object('status','queued');
 end if;
 if action='withdraw-bonus' then
  select * into d from public.ryvo_merchant_desks where merchant_id=uid for update;
  if d.payout_wallet is null then raise exception 'Add your Phantom wallet address first.'; end if;
  if d.bonus_micro<10000000 then raise exception 'Your reward unlocks at $10.'; end if;
  insert into public.ryvo_treasury_payouts(user_id,kind,amount_micro,wallet,phantom_username) values(uid,'bonus',d.bonus_micro,d.payout_wallet,d.phantom_username);
  update public.ryvo_merchant_desks set bonus_micro=0, updated_at=now() where merchant_id=uid;
  insert into public.ryvo_audit(actor,action,subject) values(uid,'merchant:withdraw-bonus',d.bonus_micro::text);
  return jsonb_build_object('status','queued');
 end if;

 -- Admins ---------------------------------------------------------------
 if action='admin-queue' then
  if not is_admin then raise exception 'Administrator access required.'; end if;
  return jsonb_build_object(
   'payouts',coalesce((select jsonb_agg(to_jsonb(x)-'reference'||jsonb_build_object('name',coalesce((select name from public.ryvo_merchants where user_id=x.user_id),(select raw_user_meta_data->>'username' from auth.users where id=x.user_id),'Player')) order by x.created_at)
     from public.ryvo_treasury_payouts x where x.status='queued'),'[]'),
   'paid',coalesce((select jsonb_agg(to_jsonb(x)-'reference' order by x.paid_at desc) from (select * from public.ryvo_treasury_payouts where status='paid' order by paid_at desc limit 20) x),'[]'),
   'disputes',coalesce((select jsonb_agg(to_jsonb(x)||jsonb_build_object('merchant',(select name from public.ryvo_merchants where user_id=x.merchant_id)) order by x.created_at)
     from public.ryvo_merchant_orders x where x.status='disputed'),'[]'),
   'floats',coalesce((select jsonb_agg(jsonb_build_object('name',mm.name,'floatMicro',k.float_micro,'reservedMicro',k.reserved_micro,'online',k.online) order by k.float_micro desc)
     from public.ryvo_merchant_desks k join public.ryvo_merchants mm on mm.user_id=k.merchant_id),'[]'));
 end if;
 raise exception 'Invalid request.';
end $$;

-- Server-only: treasury deposits and payouts, after on-chain checks --------
create or replace function public.ryvo_treasury_deposit_open(actor uuid, deposit_kind text, order_id uuid, amount bigint, ref text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare o public.ryvo_merchant_orders; dep public.ryvo_treasury_deposits;
begin
 if deposit_kind='float' then
  if not exists(select 1 from public.ryvo_merchants where user_id=actor and status='approved') then raise exception 'Only approved merchants can add float.'; end if;
  if amount is null or amount<1000000 then raise exception 'Add at least $1.'; end if;
 elsif deposit_kind='cashout' then
  select * into o from public.ryvo_merchant_orders where id=order_id for update;
  if not found or o.user_id<>actor or o.kind<>'cashout' or o.status<>'awaiting_deposit' then raise exception 'Order not found.'; end if;
  amount:=o.amount_micro;
  update public.ryvo_treasury_deposits set status='expired' where ryvo_treasury_deposits.order_id=o.id and status='pending';
 else raise exception 'Invalid deposit.'; end if;
 insert into public.ryvo_treasury_deposits(user_id,kind,order_id,amount_micro,reference,expires_at)
 values(actor,deposit_kind,case when deposit_kind='cashout' then order_id end,amount,ref,now()+interval '15 minutes') returning * into dep;
 return jsonb_build_object('id',dep.id,'amountMicro',dep.amount_micro,'reference',dep.reference,'wallet',o.user_wallet);
end $$;

create or replace function public.ryvo_treasury_deposit_confirm(deposit uuid, sig text, payer_wallet text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare dep public.ryvo_treasury_deposits; o public.ryvo_merchant_orders;
begin
 select * into dep from public.ryvo_treasury_deposits where id=deposit for update;
 if not found then raise exception 'Deposit not found.'; end if;
 if dep.status='confirmed' then return jsonb_build_object('status','confirmed'); end if;
 update public.ryvo_treasury_deposits set status='confirmed', signature=sig, payer=payer_wallet, confirmed_at=now() where id=dep.id;
 if dep.kind='float' then
  insert into public.ryvo_merchant_desks(merchant_id,float_micro) values(dep.user_id,dep.amount_micro)
  on conflict(merchant_id) do update set float_micro=public.ryvo_merchant_desks.float_micro+excluded.float_micro, updated_at=now();
  insert into public.ryvo_audit(actor,action,subject) values(dep.user_id,'merchant:float-deposit',dep.id::text);
  return jsonb_build_object('status','confirmed');
 end if;
 select * into o from public.ryvo_merchant_orders where id=dep.order_id for update;
 if o.status='awaiting_deposit' then
  update public.ryvo_merchant_orders set status='awaiting_merchant', expires_at=now()+interval '60 minutes' where id=o.id;
 else
  -- The USDC landed after the order closed: it isn't lost, it becomes Ryvo earnings.
  perform public.ryvo_credit_earnings(dep.user_id,dep.amount_micro,'late-deposit:'||dep.id);
 end if;
 return jsonb_build_object('status','confirmed');
end $$;

create or replace function public.ryvo_treasury_payout_ref(payout uuid, admin uuid, ref text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare x public.ryvo_treasury_payouts;
begin
 if not exists(select 1 from public.ryvo_staff where user_id=admin and role='admin') then raise exception 'Administrator access required.'; end if;
 select * into x from public.ryvo_treasury_payouts where id=payout for update;
 if not found or x.status<>'queued' then raise exception 'This payout isn''t waiting to be sent.'; end if;
 update public.ryvo_treasury_payouts set reference=ref where id=x.id;
 return jsonb_build_object('amountMicro',x.amount_micro,'wallet',x.wallet);
end $$;

create or replace function public.ryvo_treasury_payout_paid(payout uuid, admin uuid, sig text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare x public.ryvo_treasury_payouts;
begin
 select * into x from public.ryvo_treasury_payouts where id=payout for update;
 if not found then raise exception 'Payout not found.'; end if;
 if x.status='paid' then return jsonb_build_object('status','paid'); end if;
 update public.ryvo_treasury_payouts set status='paid', signature=sig, paid_at=now() where id=x.id;
 insert into public.ryvo_audit(actor,action,subject) values(admin,'treasury:payout',x.id::text);
 return jsonb_build_object('status','paid');
end $$;

revoke all on function public.ryvo_merchant_market(text,jsonb), public.ryvo_merchant_expire(), public.ryvo_count_merchant_order(uuid),
 public.ryvo_complete_fund(uuid,boolean), public.ryvo_complete_cashout(uuid,boolean), public.ryvo_close_fund(uuid,text,text),
 public.ryvo_refund_cashout(uuid,text), public.ryvo_credit_earnings(uuid,bigint,text), public.ryvo_random_reference(),
 public.ryvo_treasury_deposit_open(uuid,text,uuid,bigint,text), public.ryvo_treasury_deposit_confirm(uuid,text,text),
 public.ryvo_treasury_payout_ref(uuid,uuid,text), public.ryvo_treasury_payout_paid(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.ryvo_merchant_market(text,jsonb) to authenticated;
grant execute on function public.ryvo_treasury_deposit_open(uuid,text,uuid,bigint,text), public.ryvo_treasury_deposit_confirm(uuid,text,text),
 public.ryvo_treasury_payout_ref(uuid,uuid,text), public.ryvo_treasury_payout_paid(uuid,uuid,text) to service_role;
commit;
