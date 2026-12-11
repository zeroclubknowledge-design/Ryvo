-- Run after 202612080040_no_finish_after_winners.sql in Supabase SQL Editor.
-- Merchants run on one balance: their RYVO Wallet (USDC).
--
--  One balance   each merchant's USDC float moves into their RYVO Wallet, and
--                from now on that one balance backs everything: P2P trades and
--                players paying entries/launches by bank transfer. Merchants add
--                and withdraw USDC like any player (Wallet → Add / Withdraw).
--                "Add float" deposits still work and land in the RYVO Wallet.
--  Instant       P2P USDC trades settle wallet to wallet, with no admin step:
--                 · player buys: the merchant taps "Payment received" and the
--                   USDC moves from the merchant's RYVO Wallet to the player's.
--                 · player sells: USDC is held from the player's RYVO Wallet and
--                   lands in the merchant's when the player confirms the money.
--  USDC only     new P2P orders and offers are USDC. SOL and RYVO Credit offers
--                are switched off; orders already open finish as before.
--                Merchants can withdraw SOL stock, and move RYVO Credit stock
--                into their own RYVO Credit balance.
--  Limits        a merchant's offers only show amounts their RYVO Wallet covers.
--  Timers        15 minutes for each step. Unpaid buys and sells the merchant
--                hasn't accepted are cancelled automatically and held USDC goes
--                back. Later steps can be sent to Ryvo for review.
--  Receipts      either side can attach payment screenshots to an order
--                (private storage bucket p2p-receipts; parties and admins only).
--  Reputation    offers show completed trades, completion rate and the
--                merchant's average minutes to do their part.
begin;
do $$ begin
 if to_regprocedure('public.ryvo_exchange(text,jsonb)') is null or to_regprocedure('public.ryvo_wallet_credit(uuid,bigint,text,text)') is null
    or to_regprocedure('public.ryvo_merchant_market(text,jsonb)') is null then
  raise exception 'Run the merchant, P2P and RYVO Wallet migrations (11, 14 and 19) in this Supabase project first.';
 end if;
end $$;

-- Order timestamps, deadlines and receipts.
alter table public.ryvo_exchange_orders add column if not exists paid_at timestamptz;
alter table public.ryvo_exchange_orders add column if not exists accepted_at timestamptz;
alter table public.ryvo_exchange_orders add column if not exists fiat_sent_at timestamptz;
alter table public.ryvo_exchange_orders add column if not exists completed_at timestamptz;
alter table public.ryvo_exchange_orders add column if not exists receipts text[] not null default '{}';
create index if not exists ryvo_exchange_orders_deadline on public.ryvo_exchange_orders(expires_at) where status in ('awaiting_payment','awaiting_deposit','funded');

create or replace function public.ryvo_exchange_stamp() returns trigger
language plpgsql set search_path='' as $$
begin
 if tg_op='INSERT' then new.expires_at:=now()+interval '15 minutes'; return new; end if;
 if new.status is distinct from old.status then
  if new.status in ('paid','accepted','fiat_sent','funded') then new.expires_at:=now()+interval '15 minutes'; end if;
  if new.status='paid' then new.paid_at:=coalesce(new.paid_at,now()); end if;
  if new.status='accepted' then new.accepted_at:=coalesce(new.accepted_at,now()); end if;
  if new.status='fiat_sent' then new.fiat_sent_at:=coalesce(new.fiat_sent_at,now()); end if;
  if new.status in ('completed','releasing') then new.completed_at:=coalesce(new.completed_at,now()); end if;
 end if;
 return new;
end $$;
drop trigger if exists ryvo_exchange_stamp on public.ryvo_exchange_orders;
create trigger ryvo_exchange_stamp before insert or update of status on public.ryvo_exchange_orders
 for each row execute function public.ryvo_exchange_stamp();

-- 1. Move every merchant's float into their RYVO Wallet (held amounts stay held).
do $$ declare k record; begin
 for k in select merchant_id, float_micro, reserved_micro from public.ryvo_merchant_desks where float_micro>0 for update loop
  insert into public.ryvo_usdc_earnings(user_id,available_micro,reserved_micro) values(k.merchant_id,0,0) on conflict (user_id) do nothing;
  update public.ryvo_usdc_earnings set available_micro=available_micro+(k.float_micro-k.reserved_micro), reserved_micro=reserved_micro+k.reserved_micro
  where user_id=k.merchant_id;
  if k.float_micro-k.reserved_micro>0 then
   insert into public.ryvo_usdc_entries(user_id,amount_micro,kind,reference) values(k.merchant_id,k.float_micro-k.reserved_micro,'transfer','float-merge:'||k.merchant_id||':'||extract(epoch from now())::bigint);
  end if;
  update public.ryvo_merchant_desks set float_micro=0, reserved_micro=0, updated_at=now() where merchant_id=k.merchant_id;
 end loop;
end $$;

-- 2. A merchant's USDC is their RYVO Wallet. change = net movement, hold = amount moved into/out of "held".
create or replace function public.ryvo_exchange_stock_change(merchant uuid,coin text,change bigint,hold bigint) returns void
language plpgsql security definer set search_path='' as $$ begin
 if coin='USDC' then
  insert into public.ryvo_usdc_earnings(user_id,available_micro,reserved_micro) values(merchant,0,0) on conflict (user_id) do nothing;
  update public.ryvo_usdc_earnings set available_micro=available_micro+change-hold, reserved_micro=reserved_micro+hold
  where user_id=merchant and available_micro+change-hold>=0 and reserved_micro+hold>=0;
  if not found then raise exception 'This merchant can''t cover that amount right now. Choose another merchant.'; end if;
 else
  insert into public.ryvo_exchange_stock(merchant_id,asset,units,reserved) values(merchant,coin,0,0) on conflict do nothing;
  update public.ryvo_exchange_stock set units=units+change,reserved=reserved+hold where merchant_id=merchant and asset=coin;
 end if;
end $$;
revoke all on function public.ryvo_exchange_stock_change(uuid,text,bigint,bigint) from public,anon,authenticated;

-- 3. Bank-transfer entry payments are covered from the merchant's RYVO Wallet.
create or replace function public.ryvo_close_fund(order_id uuid, final_status text, reason text) returns void
language plpgsql security definer set search_path='' as $$
declare o public.ryvo_merchant_orders;
begin
 select * into o from public.ryvo_merchant_orders where id=order_id for update;
 if o.status not in ('awaiting_payment','paid','disputed') then return; end if;
 perform public.ryvo_exchange_stock_change(o.merchant_id,'USDC',0,-o.amount_micro);
 update public.ryvo_competition_payments set status='expired' where id=o.payment_id and status='pending';
 update public.ryvo_merchant_orders set status=final_status, note=reason where id=o.id;
end $$;

create or replace function public.ryvo_complete_fund(order_id uuid, count_it boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare o public.ryvo_merchant_orders; p public.ryvo_competition_payments; settled jsonb;
begin
 select * into o from public.ryvo_merchant_orders where id=order_id for update;
 select * into p from public.ryvo_competition_payments where id=o.payment_id for update;
 update public.ryvo_usdc_earnings set reserved_micro=reserved_micro-o.amount_micro where user_id=o.merchant_id;
 insert into public.ryvo_usdc_entries(user_id,amount_micro,kind,reference) values(o.merchant_id,-o.amount_micro,'payment','merchant-fund:'||o.id) on conflict (reference) do nothing;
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
    'availableMicro',case when action='fund-merchants' then coalesce((select e.available_micro from public.ryvo_usdc_earnings e where e.user_id=k.merchant_id),0) else k.cashout_max_micro end,
    'completed',(select count(*) from public.ryvo_merchant_orders x where x.merchant_id=k.merchant_id and x.status='completed'),
    'minutes',(select round(avg(extract(epoch from (x.completed_at-x.created_at))/60)) from public.ryvo_merchant_orders x where x.merchant_id=k.merchant_id and x.status='completed' and x.created_at>now()-interval '30 days'))
    order by case when action='fund-merchants' then k.buy_rate_minor else -k.sell_rate_minor end)
   from public.ryvo_merchant_desks k join public.ryvo_merchants mm on mm.user_id=k.merchant_id
   where mm.status='approved' and k.online and k.merchant_id<>uid
     and (case when action='fund-merchants' then k.buy_rate_minor>0 and coalesce((select e.available_micro from public.ryvo_usdc_earnings e where e.user_id=k.merchant_id),0)>=amount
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
  if coalesce((select e.available_micro from public.ryvo_usdc_earnings e where e.user_id=d.merchant_id),0)<(prepared->>'amountMicro')::bigint then raise exception 'This merchant can''t cover that amount right now. Choose another.'; end if;
  update public.ryvo_competition_payments set expires_at=now()+interval '30 minutes' where id=(prepared->>'id')::uuid;
  perform public.ryvo_exchange_stock_change(d.merchant_id,'USDC',0,(prepared->>'amountMicro')::bigint);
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
  raise exception 'Your merchant USDC is in your RYVO Wallet now. Withdraw it from Wallet → Withdraw.';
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
   'floats',coalesce((select jsonb_agg(jsonb_build_object('name',mm.name,'floatMicro',coalesce((select e.available_micro+e.reserved_micro from public.ryvo_usdc_earnings e where e.user_id=k.merchant_id),0),'reservedMicro',coalesce((select e.reserved_micro from public.ryvo_usdc_earnings e where e.user_id=k.merchant_id),0),'online',k.online) order by k.merchant_id)
     from public.ryvo_merchant_desks k join public.ryvo_merchants mm on mm.user_id=k.merchant_id),'[]'));
 end if;
 raise exception 'Invalid request.';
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
  -- Merchant float is the RYVO Wallet now.
  perform public.ryvo_wallet_credit(dep.user_id,dep.amount_micro,'deposit','wallet-deposit:'||dep.id);
  insert into public.ryvo_audit(actor,action,subject) values(dep.user_id,'merchant:float-deposit',dep.id::text);
  return jsonb_build_object('status','confirmed');
 end if;
 if dep.kind='wallet' then
  insert into public.ryvo_usdc_entries(user_id,amount_micro,kind,reference,signature) values(dep.user_id,dep.amount_micro,'deposit','wallet-deposit:'||dep.id,sig);
  insert into public.ryvo_usdc_earnings(user_id,available_micro) values(dep.user_id,dep.amount_micro)
  on conflict(user_id) do update set available_micro=public.ryvo_usdc_earnings.available_micro+excluded.available_micro;
  return jsonb_build_object('status','confirmed','amountMicro',dep.amount_micro);
 end if;
 select * into o from public.ryvo_merchant_orders where id=dep.order_id for update;
 if o.status='awaiting_deposit' then
  update public.ryvo_merchant_orders set status='awaiting_merchant', expires_at=now()+interval '60 minutes' where id=o.id;
 else
  perform public.ryvo_credit_earnings(dep.user_id,dep.amount_micro,'late-deposit:'||dep.id);
 end if;
 return jsonb_build_object('status','confirmed');
end $$;

-- 4. Finishing a trade moves USDC between RYVO Wallets.
create or replace function public.ryvo_exchange_complete(order_id uuid) returns void
language plpgsql security definer set search_path='' as $$
declare o public.ryvo_exchange_orders;
begin
 select * into o from public.ryvo_exchange_orders where id=order_id for update;
 if o.status in ('completed','releasing') then return; end if;
 if o.side='buy' then
  if o.status not in ('paid','disputed') then raise exception 'The buyer must report payment first.'; end if;
  if o.asset='USDC' then
   update public.ryvo_usdc_earnings set reserved_micro=reserved_micro-o.units where user_id=o.merchant_id and reserved_micro>=o.units;
   if not found then raise exception 'The USDC held for this order is missing. Ask Ryvo to review.'; end if;
   insert into public.ryvo_usdc_entries(user_id,amount_micro,kind,reference) values(o.merchant_id,-o.units,'transfer','p2p-out:'||o.id);
   perform public.ryvo_wallet_credit(o.user_id,o.units,'transfer','p2p-in:'||o.id);
  else
   perform public.ryvo_exchange_stock_change(o.merchant_id,o.asset,-o.units,-o.units);
   if o.asset='RYVO' then
    update public.wallets set credits=credits+o.units where user_id=o.user_id;
    insert into public.wallet_entries(user_id,label,amount,currency,reference) values(o.user_id,'Bought RYVO Credit on P2P',o.units,'RYVO','exchange-buy:'||o.id);
   else
    insert into public.ryvo_treasury_payouts(user_id,kind,amount_micro,wallet,asset,exchange_order_id) values(o.user_id,'cashout',o.units,o.wallet,o.asset,o.id);
   end if;
  end if;
 else
  if o.status not in ('accepted','fiat_sent','disputed') then raise exception 'The merchant must accept the payout first.'; end if;
  if o.source='earnings' then
   update public.ryvo_usdc_earnings set reserved_micro=reserved_micro-o.units where user_id=o.user_id and reserved_micro>=o.units;
   if not found then raise exception 'The USDC held for this order is missing. Ask Ryvo to review.'; end if;
   insert into public.ryvo_usdc_entries(user_id,amount_micro,kind,reference) values(o.user_id,-o.units,'cashout','p2p-sell:'||o.id);
  end if;
  if o.asset='USDC' then perform public.ryvo_wallet_credit(o.merchant_id,o.units,'transfer','p2p-buy:'||o.id);
  else perform public.ryvo_exchange_stock_change(o.merchant_id,o.asset,o.units,0); end if;
 end if;
 update public.ryvo_exchange_orders set status=case when o.side='buy' and o.asset='SOL' then 'releasing' else 'completed' end where id=o.id;
end $$;
revoke all on function public.ryvo_exchange_complete(uuid) from public,anon,authenticated;

-- 5. Steps that run out of time: unpaid buys and unaccepted sells are cancelled; held USDC goes back.
create or replace function public.ryvo_exchange_expire() returns int
language plpgsql security definer set search_path='' as $$
declare r record; n int:=0;
begin
 for r in select id from public.ryvo_exchange_orders where status in ('awaiting_payment','awaiting_deposit','funded') and expires_at<now()
   order by expires_at limit 50 for update skip locked loop
  perform public.ryvo_exchange_refund(r.id,'Timed out: the 15-minute window passed');
  n:=n+1;
 end loop;
 return n;
end $$;
revoke all on function public.ryvo_exchange_expire() from public,anon,authenticated;
grant execute on function public.ryvo_exchange_expire() to service_role;

create or replace function public.ryvo_exchange(action text,payload jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); admin boolean; q public.ryvo_exchange_quotes; o public.ryvo_exchange_orders; d public.ryvo_merchant_desks; m public.ryvo_merchants;
 coin text:=payload->>'asset'; direction text:=payload->>'side'; amount bigint; scale bigint; free bigint; fiat bigint; result jsonb;
begin
 perform public.ryvo_exchange_expire();
 if action='market' then
  if coin is distinct from 'USDC' then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(x order by case when direction='buy' then x.price_minor else -x.price_minor end) from (
   select a.id,a.asset,a.side,a.currency,a.price_minor,a.min_units,a.max_units,a.terms,a.merchant_id,mm.name,
    case when a.asset='USDC' then coalesce((select e.available_micro from public.ryvo_usdc_earnings e where e.user_id=a.merchant_id),0) else coalesce(s.units-s.reserved,0) end available_units,
    (select count(*) from public.ryvo_exchange_orders where merchant_id=a.merchant_id and status='completed') completed,
    (select round(100.0*count(*) filter (where status='completed')/nullif(count(*),0)) from public.ryvo_exchange_orders
      where merchant_id=a.merchant_id and status in ('completed','cancelled','refunded') and created_at>now()-interval '90 days') completion_rate,
    (select round(avg(extract(epoch from case when side='buy' then completed_at-paid_at else fiat_sent_at-accepted_at end)/60)) from public.ryvo_exchange_orders
      where merchant_id=a.merchant_id and status='completed' and created_at>now()-interval '30 days') avg_minutes
   from public.ryvo_exchange_quotes a join public.ryvo_merchants mm on mm.user_id=a.merchant_id and mm.status='approved'
   join public.ryvo_merchant_desks k on k.merchant_id=a.merchant_id and k.online
   left join public.ryvo_exchange_stock s on s.merchant_id=a.merchant_id and s.asset=a.asset
   where a.enabled and a.asset=coin and a.side=direction and a.currency=payload->>'currency' and (uid is null or a.merchant_id<>uid)
    and (direction='sell' or case when a.asset='USDC' then coalesce((select e.available_micro from public.ryvo_usdc_earnings e where e.user_id=a.merchant_id),0) else coalesce(s.units-s.reserved,0) end>=a.min_units)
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
 if action='credit-stock' then raise exception 'RYVO Credit offers have ended. Players buy USDC from you and swap it in their wallet.'; end if;
 if action='save-quote' and coin is distinct from 'USDC' then raise exception 'Offers are USDC only.'; end if;
 if action='claim-credit' then
  -- Move free RYVO Credit stock into the merchant's own RYVO Credit balance.
  select coalesce(units-reserved,0) into amount from public.ryvo_exchange_stock where merchant_id=uid and asset='RYVO' for update;
  if coalesce(amount,0)<=0 then raise exception 'You have no free RYVO Credit stock.'; end if;
  update public.ryvo_exchange_stock set units=units-amount where merchant_id=uid and asset='RYVO';
  insert into public.wallets(user_id,credits) values(uid,0) on conflict(user_id) do nothing;
  update public.wallets set credits=credits+amount where user_id=uid;
  insert into public.wallet_entries(user_id,label,amount,currency,reference) values(uid,'RYVO Credit stock moved to your balance',amount,'RYVO','credit-stock-claim:'||gen_random_uuid());
  return jsonb_build_object('credits',amount);
 end if;
 if action='attach-receipt' then
  select * into o from public.ryvo_exchange_orders where id=(payload->>'id')::uuid for update;
  if not found or uid not in (o.user_id,o.merchant_id) then raise exception 'Order not found.'; end if;
  if coalesce(payload->>'path','') !~ ('^'||o.id::text||'/'||uid::text||'-[a-f0-9-]{36}\.(jpg|png|webp)$') then raise exception 'Upload a JPG, PNG or WebP receipt.'; end if;
  if not exists(select 1 from storage.objects where bucket_id='p2p-receipts' and name=payload->>'path') then raise exception 'Upload the receipt first.'; end if;
  if cardinality(o.receipts)>=6 then raise exception 'An order can hold up to 6 receipts.'; end if;
  update public.ryvo_exchange_orders set receipts=array_append(receipts,payload->>'path') where id=o.id and not (payload->>'path'=any(receipts));
  return jsonb_build_object('ok',true);
 end if;
 if action in ('save-quote','credit-stock','withdraw-stock') then
  if not exists(select 1 from public.ryvo_merchants where user_id=uid and status='approved') then raise exception 'Approved merchant access required.'; end if;
  select * into d from public.ryvo_merchant_desks where merchant_id=uid for update;
  if not found then raise exception 'Save your merchant desk first.'; end if;
  if action='save-quote' then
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
  if q.asset<>'USDC' then raise exception 'P2P trades USDC only now. To get RYVO Credit, buy USDC and swap it in your wallet.'; end if;
  if m.status<>'approved' or not d.online then raise exception 'This merchant is offline.'; end if;
  if (payload->>'expectedPrice')::numeric is distinct from q.price_minor then raise exception 'The price changed. Refresh the offer before trading.'; end if;
  amount:=(payload->>'units')::bigint;scale:=case q.asset when 'USDC' then 1000000 when 'SOL' then 1000000000 else 1 end;
  if amount is null or amount<q.min_units or amount>q.max_units then raise exception 'Choose an amount within this offer’s limits.'; end if;
  fiat:=case when q.side='buy' then ceil(amount::numeric*q.price_minor/scale) else floor(amount::numeric*q.price_minor/scale) end;
  if fiat<=0 or fiat>100000000000000 then raise exception 'Choose a valid trade amount.'; end if;
  if q.side='buy' then
   perform public.ryvo_exchange_stock_change(q.merchant_id,q.asset,0,amount);
  elsif q.asset='RYVO' then
   update public.wallets set credits=credits-amount where user_id=uid and credits>=amount;
   if not found then raise exception 'Not enough RYVO Credit.'; end if;
  elsif payload->>'source'='earnings' then
   if q.asset<>'USDC' then raise exception 'Only USDC can come from earnings.'; end if;
   update public.ryvo_usdc_earnings set available_micro=available_micro-amount,reserved_micro=reserved_micro+amount where user_id=uid and available_micro>=amount;
   if not found then raise exception 'Your RYVO Wallet doesn''t have that much USDC.'; end if;
  else raise exception 'Sell from your RYVO Wallet. Add USDC from Phantom in Wallet → Add first.';
  end if;
  if q.side='sell' and (length(trim(coalesce(payload->>'bankName','')))<2 or length(trim(coalesce(payload->>'accountName','')))<2 or length(trim(coalesce(payload->>'accountNumber','')))<3 or length(coalesce(payload->>'accountNumber',''))>64) then raise exception 'Add your complete bank details.'; end if;
  insert into public.ryvo_exchange_orders(request_id,quote_id,user_id,merchant_id,asset,side,units,currency,fiat_minor,price_minor,source,wallet,merchant_wallet,bank_name,account_name,account_number,terms,status)
  values((payload->>'requestId')::uuid,q.id,uid,q.merchant_id,q.asset,q.side,amount,q.currency,fiat,q.price_minor,
   'earnings',null,d.payout_wallet,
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

-- Notifications now say where the USDC landed.
create or replace function public.ryvo_notice_exchange() returns trigger
language plpgsql security definer set search_path='' as $$
declare v_amt text; v_fiat text;
begin
 if to_regprocedure('public.ryvo_notify(uuid,text,text,text,text,text)') is null then return new; end if;
 if tg_op='UPDATE' and new.status is not distinct from old.status then return new; end if;
 v_amt:=case new.asset when 'USDC' then to_char(new.units/1e6,'FM999,999,990.00')||' USDC'
  when 'SOL' then to_char(new.units/1e9,'FM999,999,990.0000')||' SOL' else to_char(new.units,'FM999,999,999,990')||' r/' end;
 v_fiat:=new.currency||' '||case when new.currency in ('JPY','KRW','UGX','XOF','XAF','RWF','VND','CLP') then to_char(new.fiat_minor,'FM999,999,999,990')
  else to_char(new.fiat_minor/100.0,'FM999,999,999,990.00') end;
 if new.side='sell' then
  if new.status='funded' then
   perform public.ryvo_notify(new.merchant_id,'p2p','A player is selling you '||v_amt,
    'Accept the order, then send '||v_fiat||' to '||new.account_name||' ('||new.bank_name||') and mark it sent.','/merchant/crypto','ex-funded:'||new.id);
  elsif new.status='fiat_sent' then
   perform public.ryvo_notify(new.user_id,'p2p','Your merchant sent '||v_fiat,
    'Check your bank account, then confirm the money arrived so the merchant receives your '||v_amt||'.','/wallet/p2p','ex-sent:'||new.id);
  elsif new.status='completed' then
   perform public.ryvo_notify(new.user_id,'p2p','Sale complete','You sold '||v_amt||' for '||v_fiat||'.','/wallet/p2p','ex-done:'||new.id);
   perform public.ryvo_notify(new.merchant_id,'p2p',v_amt||case when new.asset='USDC' then ' added to your RYVO Wallet' else ' added to your stock' end,'The player confirmed your '||v_fiat||' payment.','/merchant/crypto','ex-done-m:'||new.id);
  end if;
 else
  if new.status='paid' then
   perform public.ryvo_notify(new.merchant_id,'p2p','Check a payment of '||v_fiat,
    'A player says they paid for '||v_amt||'. Release it once the money is in your account.','/merchant/crypto','ex-paid:'||new.id);
  elsif new.status in ('releasing','completed') then
   perform public.ryvo_notify(new.user_id,'p2p',case when new.status='releasing' then v_amt||' is on its way' else v_amt||' added to your RYVO Wallet' end,
    case when new.status='releasing' then 'The merchant confirmed your payment. An admin will send it to your wallet.' else 'The merchant confirmed your payment.' end,
    '/wallet/p2p','ex-released:'||new.id);
  end if;
 end if;
 if new.status='disputed' then
  perform public.ryvo_notify_admins('P2P trade disputed',initcap(new.side)||' '||v_amt||' · '||v_fiat||'. Review it in the P2P desk.','/admin/p2p','ex-dispute:'||new.id);
 elsif new.status in ('cancelled','refunded') and tg_op='UPDATE' then
  perform public.ryvo_notify(new.user_id,'p2p','Trade '||new.status,
   case when new.side='sell' then 'Nothing was paid out, and the '||v_amt||' you put in has been returned.' else 'This '||v_amt||' order was closed.' end,'/wallet/p2p','ex-closed:'||new.id);
 end if;
 return new;
end $$;

revoke all on function public.ryvo_exchange(text,jsonb) from public,anon,authenticated;
grant execute on function public.ryvo_exchange(text,jsonb) to anon,authenticated;
revoke all on function public.ryvo_merchant_market(text,jsonb) from public,anon;
grant execute on function public.ryvo_merchant_market(text,jsonb) to authenticated;
revoke all on function public.ryvo_complete_fund(uuid,boolean), public.ryvo_close_fund(uuid,text,text), public.ryvo_treasury_deposit_confirm(uuid,text,text) from public,anon,authenticated;

-- 6. Switch off SOL and RYVO Credit offers.
update public.ryvo_exchange_quotes set enabled=false where asset<>'USDC' and enabled;

-- 7. Receipts: private bucket; only the two sides of an order (and admins) can see them.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('p2p-receipts','p2p-receipts',false,5242880,array['image/jpeg','image/png','image/webp'])
on conflict(id) do update set public=false,file_size_limit=5242880,allowed_mime_types=array['image/jpeg','image/png','image/webp'];
create or replace function public.ryvo_receipt_party(object_name text) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.ryvo_exchange_orders o
  where o.id::text=split_part(object_name,'/',1) and (auth.uid() in (o.user_id,o.merchant_id) or public.ryvo_is_admin(auth.uid())))
$$;
grant execute on function public.ryvo_receipt_party(text) to authenticated;
drop policy if exists ryvo_receipt_insert on storage.objects;
create policy ryvo_receipt_insert on storage.objects for insert to authenticated with check (
 bucket_id='p2p-receipts' and name ~ ('^[a-f0-9-]{36}/'||(select auth.uid())::text||'-[a-f0-9-]{36}\.(jpg|png|webp)$') and public.ryvo_receipt_party(name)
);
drop policy if exists ryvo_receipt_select on storage.objects;
create policy ryvo_receipt_select on storage.objects for select to authenticated using (
 bucket_id='p2p-receipts' and public.ryvo_receipt_party(name)
);

-- Where pg_cron is enabled, time out stale orders every minute.
do $$ begin
 if exists(select 1 from pg_extension where extname='pg_cron') then
  perform cron.schedule('ryvo-exchange-expire','* * * * *','select public.ryvo_exchange_expire()');
 end if;
exception when others then null;
end $$;

commit;

-- Verify: each merchant's RYVO Wallet and their USDC offers.
select mm.name, round(coalesce(e.available_micro,0)/1e6,2) as available_usdc, round(coalesce(e.reserved_micro,0)/1e6,2) as held_usdc,
       (select count(*) from public.ryvo_exchange_quotes q where q.merchant_id=mm.user_id and q.asset='USDC' and q.enabled) as usdc_offers
from public.ryvo_merchants mm left join public.ryvo_usdc_earnings e on e.user_id=mm.user_id
where mm.status='approved' order by mm.name;
