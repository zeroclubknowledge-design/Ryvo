-- Run in Supabase SQL Editor after 202612110041_merchant_one_balance.sql.
--
-- Fix: paying an entry or launch by bank transfer, cashing out through a
-- merchant, and the admin payout queue all failed with
--   column reference "e.available_micro" is ambiguous
-- Migration 41 read a merchant's balance under the short name "e", which this
-- function already uses for the player's own balance. The balance is now read
-- as "ue". Nothing else changes: same rules, same amounts, no data touched.
-- Safe to run again.
begin;
do $$ begin
 if to_regprocedure('public.ryvo_exchange_stock_change(uuid,text,bigint,bigint)') is null or to_regprocedure('public.ryvo_exchange_expire()') is null then
  raise exception 'Run 202612110041_merchant_one_balance.sql in this Supabase project first.';
 end if;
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
    'availableMicro',case when action='fund-merchants' then coalesce((select ue.available_micro from public.ryvo_usdc_earnings ue where ue.user_id=k.merchant_id),0) else k.cashout_max_micro end,
    'completed',(select count(*) from public.ryvo_merchant_orders x where x.merchant_id=k.merchant_id and x.status='completed'),
    'minutes',(select round(avg(extract(epoch from (x.completed_at-x.created_at))/60)) from public.ryvo_merchant_orders x where x.merchant_id=k.merchant_id and x.status='completed' and x.created_at>now()-interval '30 days'))
    order by case when action='fund-merchants' then k.buy_rate_minor else -k.sell_rate_minor end)
   from public.ryvo_merchant_desks k join public.ryvo_merchants mm on mm.user_id=k.merchant_id
   where mm.status='approved' and k.online and k.merchant_id<>uid
     and (case when action='fund-merchants' then k.buy_rate_minor>0 and coalesce((select ue.available_micro from public.ryvo_usdc_earnings ue where ue.user_id=k.merchant_id),0)>=amount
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
  if coalesce((select ue.available_micro from public.ryvo_usdc_earnings ue where ue.user_id=d.merchant_id),0)<(prepared->>'amountMicro')::bigint then raise exception 'This merchant can''t cover that amount right now. Choose another.'; end if;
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
   'floats',coalesce((select jsonb_agg(jsonb_build_object('name',mm.name,'floatMicro',coalesce((select ue.available_micro+ue.reserved_micro from public.ryvo_usdc_earnings ue where ue.user_id=k.merchant_id),0),'reservedMicro',coalesce((select ue.reserved_micro from public.ryvo_usdc_earnings ue where ue.user_id=k.merchant_id),0),'online',k.online) order by k.merchant_id)
     from public.ryvo_merchant_desks k join public.ryvo_merchants mm on mm.user_id=k.merchant_id),'[]'));
 end if;
 raise exception 'Invalid request.';
end $$;
revoke all on function public.ryvo_merchant_market(text,jsonb) from public, anon;
grant execute on function public.ryvo_merchant_market(text,jsonb) to authenticated;

commit;
