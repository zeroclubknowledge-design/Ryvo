-- Multi-asset merchant offers. USDC uses the existing treasury float;
-- SOL has its own treasury-backed stock; RYVO Credit stays in the app ledger.
begin;
alter table public.ryvo_treasury_payouts add column if not exists asset text not null default 'USDC' check(asset in ('USDC','SOL'));
create table if not exists public.ryvo_exchange_stock(
 merchant_id uuid references public.ryvo_merchants(user_id),asset text check(asset in ('SOL','RYVO')),
 units bigint not null default 0 check(units>=0),reserved bigint not null default 0 check(reserved>=0 and reserved<=units),primary key(merchant_id,asset)
);
create table if not exists public.ryvo_exchange_quotes(
 id uuid primary key default gen_random_uuid(),merchant_id uuid not null references public.ryvo_merchants(user_id),
 asset text not null check(asset in ('USDC','SOL','RYVO')),side text not null check(side in ('buy','sell')),
 currency text not null check(currency in ('NGN','GHS','KES','ZAR','UGX','TZS','GBP','USD','CAD','EUR')),
 price_minor numeric(24,9) not null check(price_minor>0 and price_minor<=1000000000000),
 min_units bigint not null check(min_units>0),max_units bigint not null check(max_units>=min_units and max_units<=1000000000000),
 enabled boolean not null default true,terms text not null default '' check(length(terms)<=300),
 unique(merchant_id,asset,side,currency)
);
create table if not exists public.ryvo_exchange_orders(
 id uuid primary key default gen_random_uuid(),request_id uuid not null unique,quote_id uuid not null references public.ryvo_exchange_quotes(id),
 user_id uuid not null references auth.users(id),merchant_id uuid not null references public.ryvo_merchants(user_id),
 asset text not null check(asset in ('USDC','SOL','RYVO')),side text not null check(side in ('buy','sell')),
 units bigint not null check(units>0),currency text not null,fiat_minor bigint not null check(fiat_minor>0),price_minor numeric(24,9) not null,
 source text not null check(source in ('wallet','earnings','credits')),wallet text,merchant_wallet text,
 bank_name text not null,account_name text not null,account_number text not null,terms text not null,
 status text not null check(status in ('awaiting_payment','paid','awaiting_deposit','funded','accepted','fiat_sent','releasing','completed','cancelled','refunded','disputed')),
 note text,created_at timestamptz not null default now(),expires_at timestamptz not null default now()+interval '30 minutes'
);
create index if not exists ryvo_exchange_player_orders on public.ryvo_exchange_orders(user_id,created_at desc);
create index if not exists ryvo_exchange_merchant_orders on public.ryvo_exchange_orders(merchant_id,created_at desc);
create table if not exists public.ryvo_exchange_deposits(
 id uuid primary key default gen_random_uuid(),user_id uuid not null references auth.users(id),order_id uuid references public.ryvo_exchange_orders(id),
 asset text not null check(asset in ('USDC','SOL')),units bigint not null check(units>0 and units<=1000000000000),wallet text not null,
 reference text not null unique,status text not null default 'pending' check(status in ('pending','confirmed')),signature text unique,
 created_at timestamptz not null default now()
);
alter table public.ryvo_treasury_payouts add column if not exists exchange_order_id uuid references public.ryvo_exchange_orders(id);
alter table public.ryvo_exchange_stock enable row level security;
alter table public.ryvo_exchange_quotes enable row level security;
alter table public.ryvo_exchange_orders enable row level security;
alter table public.ryvo_exchange_deposits enable row level security;
revoke all on public.ryvo_exchange_stock,public.ryvo_exchange_quotes,public.ryvo_exchange_orders,public.ryvo_exchange_deposits from public,anon,authenticated;

-- Carry approved merchants’ existing USDC prices into the new market.
-- SOL and Credit offers are opt-in and require real stock before players can buy.
insert into public.ryvo_exchange_quotes(merchant_id,asset,side,currency,price_minor,min_units,max_units,enabled)
select merchant_id,'USDC','buy',currency,buy_rate_minor,2000000,greatest(2000000,cashout_max_micro),true
from public.ryvo_merchant_desks where buy_rate_minor>0 on conflict do nothing;
insert into public.ryvo_exchange_quotes(merchant_id,asset,side,currency,price_minor,min_units,max_units,enabled)
select merchant_id,'USDC','sell',currency,sell_rate_minor,2000000,greatest(2000000,cashout_max_micro),true
from public.ryvo_merchant_desks where sell_rate_minor>0 on conflict do nothing;

-- These helpers are deliberately unavailable to browser roles.
create or replace function public.ryvo_exchange_stock_change(merchant uuid,coin text,change bigint,hold bigint) returns void
language plpgsql security definer set search_path='' as $$ begin
 if coin='USDC' then
  update public.ryvo_merchant_desks set float_micro=float_micro+change,reserved_micro=reserved_micro+hold where merchant_id=merchant;
  if not found then raise exception 'Set up your merchant desk first.'; end if;
 else
  insert into public.ryvo_exchange_stock(merchant_id,asset,units,reserved) values(merchant,coin,0,0) on conflict do nothing;
  update public.ryvo_exchange_stock set units=units+change,reserved=reserved+hold where merchant_id=merchant and asset=coin;
 end if;
end $$;
create or replace function public.ryvo_exchange_refund(order_id uuid,reason text) returns void
language plpgsql security definer set search_path='' as $$
declare o public.ryvo_exchange_orders;
begin
 select * into o from public.ryvo_exchange_orders where id=order_id for update;
 if o.status in ('completed','refunded','cancelled','releasing') then raise exception 'This order is already closed or releasing.'; end if;
 if o.side='buy' then
  perform public.ryvo_exchange_stock_change(o.merchant_id,o.asset,0,-o.units);
  update public.ryvo_exchange_orders set status='cancelled',note=reason where id=o.id;
 else
  if o.source='credits' then
   update public.wallets set credits=credits+o.units where user_id=o.user_id;
   insert into public.wallet_entries(user_id,label,amount,currency,reference) values(o.user_id,'P2P credit refund',o.units,'RYVO','exchange-refund:'||o.id);
  elsif o.source='earnings' then
   update public.ryvo_usdc_earnings set available_micro=available_micro+o.units,reserved_micro=reserved_micro-o.units where user_id=o.user_id;
  elsif o.status<>'awaiting_deposit' then
   insert into public.ryvo_treasury_payouts(user_id,kind,amount_micro,wallet,asset,exchange_order_id) values(o.user_id,'refund',o.units,o.wallet,o.asset,o.id);
  end if;
  update public.ryvo_exchange_orders set status=case when o.status='awaiting_deposit' then 'cancelled' else 'refunded' end,note=reason where id=o.id;
 end if;
end $$;
create or replace function public.ryvo_exchange_complete(order_id uuid) returns void
language plpgsql security definer set search_path='' as $$
declare o public.ryvo_exchange_orders;
begin
 select * into o from public.ryvo_exchange_orders where id=order_id for update;
 if o.status in ('completed','releasing') then return; end if;
 if o.side='buy' then
  if o.status not in ('paid','disputed') then raise exception 'The buyer must report payment first.'; end if;
  perform public.ryvo_exchange_stock_change(o.merchant_id,o.asset,-o.units,-o.units);
  if o.asset='RYVO' then
   update public.wallets set credits=credits+o.units where user_id=o.user_id;
   insert into public.wallet_entries(user_id,label,amount,currency,reference) values(o.user_id,'Bought RYVO Credit on P2P',o.units,'RYVO','exchange-buy:'||o.id);
  else
   insert into public.ryvo_treasury_payouts(user_id,kind,amount_micro,wallet,asset,exchange_order_id) values(o.user_id,'cashout',o.units,o.wallet,o.asset,o.id);
  end if;
 else
  if o.status not in ('accepted','fiat_sent','disputed') then raise exception 'The merchant must accept the payout first.'; end if;
  if o.source='earnings' then update public.ryvo_usdc_earnings set reserved_micro=reserved_micro-o.units where user_id=o.user_id; end if;
  perform public.ryvo_exchange_stock_change(o.merchant_id,o.asset,o.units,0);
 end if;
 update public.ryvo_exchange_orders set status=case when o.side='buy' and o.asset<>'RYVO' then 'releasing' else 'completed' end where id=o.id;
end $$;

create or replace function public.ryvo_exchange(action text,payload jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); admin boolean; q public.ryvo_exchange_quotes; o public.ryvo_exchange_orders; d public.ryvo_merchant_desks; m public.ryvo_merchants;
 coin text:=payload->>'asset'; direction text:=payload->>'side'; amount bigint; scale bigint; free bigint; fiat bigint; result jsonb;
begin
 if action='market' then
  return coalesce((select jsonb_agg(x order by case when direction='buy' then x.price_minor else -x.price_minor end) from (
   select a.id,a.asset,a.side,a.currency,a.price_minor,a.min_units,a.max_units,a.terms,a.merchant_id,mm.name,
    case when a.asset='USDC' then k.float_micro-k.reserved_micro else coalesce(s.units-s.reserved,0) end available_units,
    (select count(*) from public.ryvo_exchange_orders where merchant_id=a.merchant_id and status='completed') completed
   from public.ryvo_exchange_quotes a join public.ryvo_merchants mm on mm.user_id=a.merchant_id and mm.status='approved'
   join public.ryvo_merchant_desks k on k.merchant_id=a.merchant_id and k.online
   left join public.ryvo_exchange_stock s on s.merchant_id=a.merchant_id and s.asset=a.asset
   where a.enabled and a.asset=coin and a.side=direction and a.currency=payload->>'currency' and (uid is null or a.merchant_id<>uid)
    and (direction='sell' or case when a.asset='USDC' then k.float_micro-k.reserved_micro else coalesce(s.units-s.reserved,0) end>=a.min_units)
  ) x),'[]'::jsonb);
 end if;
 if uid is null then raise exception 'Sign in to trade with a merchant.' using errcode='42501'; end if;
 select exists(select 1 from public.ryvo_staff where user_id=uid and role='admin') into admin;
 if action='orders' then
  return coalesce((select jsonb_agg(x order by x.created_at desc) from (select tx.*,mm.name merchant from public.ryvo_exchange_orders tx join public.ryvo_merchants mm on mm.user_id=tx.merchant_id where tx.user_id=uid or tx.merchant_id=uid or (admin and payload->>'admin'='true') order by tx.created_at desc limit 100) x),'[]');
 end if;
 if action='desk' then
  if not exists(select 1 from public.ryvo_merchants where user_id=uid and status='approved') then raise exception 'Approved merchant access required.'; end if;
  return jsonb_build_object('quotes',coalesce((select jsonb_agg(a) from public.ryvo_exchange_quotes a where merchant_id=uid),'[]'),
   'stock',coalesce((select jsonb_agg(s) from public.ryvo_exchange_stock s where merchant_id=uid),'[]'));
 end if;
 if action in ('save-quote','credit-stock','withdraw-stock') then
  if not exists(select 1 from public.ryvo_merchants where user_id=uid and status='approved') then raise exception 'Approved merchant access required.'; end if;
  select * into d from public.ryvo_merchant_desks where merchant_id=uid for update;
  if not found then raise exception 'Save your merchant desk first.'; end if;
  if action='save-quote' then
   if d.payout_wallet is null then raise exception 'Save your payout wallet first.'; end if;
   insert into public.ryvo_exchange_quotes(merchant_id,asset,side,currency,price_minor,min_units,max_units,enabled,terms)
   values(uid,coin,direction,payload->>'currency',(payload->>'priceMinor')::numeric,(payload->>'minUnits')::bigint,(payload->>'maxUnits')::bigint,coalesce((payload->>'enabled')::boolean,false),trim(coalesce(payload->>'terms','')))
   on conflict(merchant_id,asset,side,currency) do update set price_minor=excluded.price_minor,min_units=excluded.min_units,max_units=excluded.max_units,enabled=excluded.enabled,terms=excluded.terms;
  elsif action='credit-stock' then
   amount:=(payload->>'units')::bigint;
   if amount is null or amount<=0 or amount>1000000000 then raise exception 'Choose 1 to 1,000,000,000 credits.'; end if;
   if d.float_micro-d.reserved_micro<amount*1000 then raise exception 'Not enough free USDC float. 1 USDC supplies 1,000 credits.'; end if;
   perform public.ryvo_exchange_stock_change(uid,'USDC',-amount*1000,0);
   perform public.ryvo_exchange_stock_change(uid,'RYVO',amount,0);
  else
   amount:=(payload->>'units')::bigint;
   if coin is distinct from 'SOL' or amount is null or amount<=0 or d.payout_wallet is null then raise exception 'Choose a SOL amount and save your payout wallet.'; end if;
   perform public.ryvo_exchange_stock_change(uid,'SOL',-amount,0);
   insert into public.ryvo_treasury_payouts(user_id,kind,amount_micro,wallet,asset) values(uid,'float',amount,d.payout_wallet,'SOL');
  end if;
 elsif action='open' then
  -- Serialize this player's open orders and reserve balances atomically.
  perform 1 from public.wallets where user_id=uid for update;
  select to_jsonb(x) into result from public.ryvo_exchange_orders x where request_id=(payload->>'requestId')::uuid and user_id=uid;
  if result is not null then return result; end if;
  if (select count(*) from public.ryvo_exchange_orders where user_id=uid and status not in ('completed','cancelled','refunded'))>=3 then raise exception 'Finish your open P2P orders first.'; end if;
  select * into q from public.ryvo_exchange_quotes where id=(payload->>'quoteId')::uuid and enabled for update;
  if not found or q.merchant_id=uid then raise exception 'This merchant offer is unavailable.'; end if;
  select * into m from public.ryvo_merchants where user_id=q.merchant_id;
  select * into d from public.ryvo_merchant_desks where merchant_id=q.merchant_id for update;
  if m.status<>'approved' or not d.online or d.payout_wallet is null then raise exception 'This merchant is offline.'; end if;
  if (payload->>'expectedPrice')::numeric is distinct from q.price_minor then raise exception 'The price changed. Refresh the offer before trading.'; end if;
  amount:=(payload->>'units')::bigint;scale:=case q.asset when 'USDC' then 1000000 when 'SOL' then 1000000000 else 1 end;
  if amount is null or amount<q.min_units or amount>q.max_units then raise exception 'Choose an amount within this offer’s limits.'; end if;
  fiat:=case when q.side='buy' then ceil(amount::numeric*q.price_minor/scale) else floor(amount::numeric*q.price_minor/scale) end;
  if fiat<=0 or fiat>100000000000000 then raise exception 'Choose a valid trade amount.'; end if;
  if q.asset<>'RYVO' and (q.side='buy' or payload->>'source'='wallet') and coalesce(payload->>'wallet','') !~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$' then raise exception 'Connect your Solana wallet.'; end if;
  if q.side='buy' then
   perform public.ryvo_exchange_stock_change(q.merchant_id,q.asset,0,amount);
  elsif q.asset='RYVO' then
   update public.wallets set credits=credits-amount where user_id=uid and credits>=amount;
   if not found then raise exception 'Not enough RYVO Credit.'; end if;
  elsif payload->>'source'='earnings' then
   if q.asset<>'USDC' then raise exception 'Only USDC can come from earnings.'; end if;
   update public.ryvo_usdc_earnings set available_micro=available_micro-amount,reserved_micro=reserved_micro+amount where user_id=uid and available_micro>=amount;
   if not found then raise exception 'Not enough USDC earnings.'; end if;
  elsif payload->>'source' is distinct from 'wallet' then raise exception 'Choose a valid source.';
  end if;
  if q.side='sell' and (length(trim(coalesce(payload->>'bankName','')))<2 or length(trim(coalesce(payload->>'accountName','')))<2 or length(trim(coalesce(payload->>'accountNumber','')))<3 or length(coalesce(payload->>'accountNumber',''))>64) then raise exception 'Add your complete bank details.'; end if;
  insert into public.ryvo_exchange_orders(request_id,quote_id,user_id,merchant_id,asset,side,units,currency,fiat_minor,price_minor,source,wallet,merchant_wallet,bank_name,account_name,account_number,terms,status)
  values((payload->>'requestId')::uuid,q.id,uid,q.merchant_id,q.asset,q.side,amount,q.currency,fiat,q.price_minor,
   case when q.asset='RYVO' then 'credits' else coalesce(payload->>'source','wallet') end,payload->>'wallet',d.payout_wallet,
   case when q.side='buy' then m.bank_name else left(trim(payload->>'bankName'),80) end,
   case when q.side='buy' then m.account_name else left(trim(payload->>'accountName'),100) end,
   case when q.side='buy' then m.account_number else trim(payload->>'accountNumber') end,q.terms,
   case when q.side='buy' then 'awaiting_payment' when q.asset='RYVO' or payload->>'source'='earnings' then 'funded' else 'awaiting_deposit' end) returning to_jsonb(ryvo_exchange_orders.*) into result;
  if q.side='sell' and q.asset='RYVO' then insert into public.wallet_entries(user_id,label,amount,currency,reference) values(uid,'RYVO Credit held for P2P sale',-amount,'RYVO','exchange-hold:'||(result->>'id')); end if;
  return result;
 else
  select * into o from public.ryvo_exchange_orders where id=(payload->>'id')::uuid for update;
  if not found or (o.user_id<>uid and o.merchant_id<>uid and not admin) then raise exception 'Order not found.'; end if;
  if action='mark-paid' and o.user_id=uid and o.side='buy' and o.status='awaiting_payment' then
   update public.ryvo_exchange_orders set status='paid' where id=o.id;
  elsif action='accept' and o.merchant_id=uid and o.side='sell' and o.status='funded' then
   update public.ryvo_exchange_orders set status='accepted' where id=o.id;
  elsif action='fiat-sent' and o.merchant_id=uid and o.status='accepted' then
   update public.ryvo_exchange_orders set status='fiat_sent' where id=o.id;
  elsif action='release' and o.merchant_id=uid and o.side='buy' and o.status='paid' then
   perform public.ryvo_exchange_complete(o.id);
  elsif action='received' and o.user_id=uid and o.side='sell' and o.status in ('accepted','fiat_sent') then
   perform public.ryvo_exchange_complete(o.id);
  elsif action='cancel' and uid in (o.user_id,o.merchant_id) and o.status in ('awaiting_payment','awaiting_deposit','funded') then
   perform public.ryvo_exchange_refund(o.id,'Cancelled before payment acceptance');
  elsif action='dispute' and uid in (o.user_id,o.merchant_id) and o.status in ('paid','funded','accepted','fiat_sent') then
   update public.ryvo_exchange_orders set status='disputed',note=left(trim(payload->>'reason'),300) where id=o.id;
  elsif action='resolve' and admin and o.status='disputed' then
   if payload->>'outcome'='complete' then perform public.ryvo_exchange_complete(o.id);
   elsif payload->>'outcome'='refund' then perform public.ryvo_exchange_refund(o.id,'Refunded after admin review');
   else raise exception 'Choose a resolution.'; end if;
  else raise exception 'This action is unavailable for this order.'; end if;
 end if;
 insert into public.ryvo_audit(actor,action,subject) values(uid,'exchange:'||action,coalesce(payload->>'id',uid::text));
 return jsonb_build_object('ok',true);
end $$;

create or replace function public.ryvo_exchange_deposit_open(actor uuid,order_id uuid,coin text,amount bigint,payer text,ref text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare o public.ryvo_exchange_orders; dep public.ryvo_exchange_deposits;
begin
 if coin not in ('USDC','SOL') or coin is null or payer !~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$' then raise exception 'Invalid wallet deposit.'; end if;
 if order_id is null then
  if not exists(select 1 from public.ryvo_merchants where user_id=actor and status='approved') then raise exception 'Approved merchant access required.'; end if;
 else
  select * into o from public.ryvo_exchange_orders where id=order_id for update;
  if o.user_id is distinct from actor or o.status<>'awaiting_deposit' or o.asset<>coin or o.wallet<>payer then raise exception 'Deposit order not available.'; end if;
  amount:=o.units;
  -- Reuse one reference for recovery; repeated prepares cannot create multiple deposits.
  select * into dep from public.ryvo_exchange_deposits where ryvo_exchange_deposits.order_id=o.id order by created_at limit 1;
  if found then return to_jsonb(dep); end if;
 end if;
 insert into public.ryvo_exchange_deposits(user_id,order_id,asset,units,wallet,reference) values(actor,order_id,coin,amount,payer,ref) returning * into dep;
 return to_jsonb(dep);
end $$;
create or replace function public.ryvo_exchange_deposit_confirm(deposit uuid,sig text,payer text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare dep public.ryvo_exchange_deposits; o public.ryvo_exchange_orders;
begin
 select * into dep from public.ryvo_exchange_deposits where id=deposit for update;
 if not found or payer is distinct from dep.wallet then raise exception 'Deposit wallet does not match.'; end if;
 if dep.status='confirmed' then return jsonb_build_object('status','confirmed'); end if;
 update public.ryvo_exchange_deposits set status='confirmed',signature=sig where id=dep.id;
 if dep.order_id is null then perform public.ryvo_exchange_stock_change(dep.user_id,dep.asset,dep.units,0);
 else
  select * into o from public.ryvo_exchange_orders where id=dep.order_id for update;
  if o.status='awaiting_deposit' then update public.ryvo_exchange_orders set status='funded' where id=o.id;
  else insert into public.ryvo_treasury_payouts(user_id,kind,amount_micro,wallet,asset,exchange_order_id) values(dep.user_id,'refund',dep.units,dep.wallet,dep.asset,o.id); end if;
 end if;
 return jsonb_build_object('status','confirmed');
end $$;
create or replace function public.ryvo_exchange_payout_event() returns trigger language plpgsql security definer set search_path='' as $$ begin
 if new.exchange_order_id is not null and new.status='paid' and old.status<>'paid' then
  update public.ryvo_exchange_orders set status='completed' where id=new.exchange_order_id and status='releasing';
 end if;return new;
end $$;
drop trigger if exists ryvo_exchange_payout_done on public.ryvo_treasury_payouts;
create trigger ryvo_exchange_payout_done after update of status on public.ryvo_treasury_payouts for each row execute function public.ryvo_exchange_payout_event();
revoke all on function public.ryvo_exchange_stock_change(uuid,text,bigint,bigint),public.ryvo_exchange_refund(uuid,text),public.ryvo_exchange_complete(uuid),public.ryvo_exchange_payout_event(),public.ryvo_exchange_deposit_open(uuid,uuid,text,bigint,text,text),public.ryvo_exchange_deposit_confirm(uuid,text,text),public.ryvo_exchange(text,jsonb) from public,anon,authenticated;
grant execute on function public.ryvo_exchange(text,jsonb) to anon,authenticated;
grant execute on function public.ryvo_exchange_deposit_open(uuid,uuid,text,bigint,text,text),public.ryvo_exchange_deposit_confirm(uuid,text,text) to service_role;
commit;
