-- Run in Supabase SQL Editor after 202612010018_ryvo_pro.sql.
-- The RYVO Wallet: a USDC balance held by Ryvo (ryvo_usdc_earnings.available_micro).
--
--  Add       USDC from the player's Solana wallet to the Ryvo treasury lands in
--            their RYVO Wallet (treasury deposit kind 'wallet').
--  Spend     entries, launches and RYVO PRO paid from the RYVO Wallet: instant,
--            no network fee. A payment that lands after a competition fills
--            goes straight back to the RYVO Wallet.
--  Swap      USDC -> RYVO Credit at 1,000 r/ per $1, one way.
--  Send      RYVO PRO members send by username from RYVO Wallet to RYVO Wallet:
--            instant and free.
--  Withdraw  to a Solana wallet: the amount leaves the balance at once and is
--            queued for the treasury to send (admin payouts queue).
--  Universal pieces now convert only to RYVO Token; a piece sold to another
--            player pays the seller the RYVO Credit the buyer paid.
begin;
do $$ begin
 if to_regclass('public.ryvo_pro_members') is null then
  raise exception 'Run 202612010018_ryvo_pro.sql in this Supabase project first.';
 end if;
end $$;

alter table public.ryvo_treasury_deposits drop constraint if exists ryvo_treasury_deposits_kind_check;
alter table public.ryvo_treasury_deposits add constraint ryvo_treasury_deposits_kind_check check(kind in ('float','cashout','wallet'));
alter table public.ryvo_treasury_payouts drop constraint if exists ryvo_treasury_payouts_kind_check;
alter table public.ryvo_treasury_payouts add constraint ryvo_treasury_payouts_kind_check check(kind in ('cashout','float','bonus','refund','withdraw'));
alter table public.ryvo_usdc_entries drop constraint if exists ryvo_usdc_entries_kind_check;
alter table public.ryvo_usdc_entries add constraint ryvo_usdc_entries_kind_check check(kind in ('earning','cashout','refund','deposit','withdraw','swap','transfer','payment'));
alter table public.ryvo_pro_transfers add column if not exists via text not null default 'solana' check(via in ('solana','ryvo'));

-- Deposits: merchant float, a cash-out's USDC, or a top-up of the RYVO Wallet.
create or replace function public.ryvo_treasury_deposit_open(actor uuid, deposit_kind text, order_id uuid, amount bigint, ref text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare o public.ryvo_merchant_orders; dep public.ryvo_treasury_deposits;
begin
 if deposit_kind='float' then
  if not exists(select 1 from public.ryvo_merchants where user_id=actor and status='approved') then raise exception 'Only approved merchants can add float.'; end if;
  if amount is null or amount<1000000 then raise exception 'Add at least $1.'; end if;
 elsif deposit_kind='wallet' then
  if amount is null or amount<1000000 then raise exception 'Add at least 1 USDC.'; end if;
  if amount>100000000000 then raise exception 'Add at most 100,000 USDC at a time.'; end if;
  if amount%10000<>0 then raise exception 'Use whole cents.'; end if;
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

-- Takes USDC from a player's RYVO Wallet, or explains how much is missing.
create or replace function public.ryvo_wallet_debit(target uuid, micro bigint, v_kind text, ref text) returns void
language plpgsql security definer set search_path='' as $$
declare bal bigint;
begin
 select available_micro into bal from public.ryvo_usdc_earnings where user_id=target for update;
 if coalesce(bal,0)<micro then
  raise exception 'Your RYVO Wallet has % USDC. You need % USDC.', to_char(coalesce(bal,0)/1e6,'FM999999990.00'), to_char(micro/1e6,'FM999999990.00');
 end if;
 update public.ryvo_usdc_earnings set available_micro=available_micro-micro where user_id=target;
 insert into public.ryvo_usdc_entries(user_id,amount_micro,kind,reference) values(target,-micro,v_kind,ref);
end $$;

create or replace function public.ryvo_wallet_credit(target uuid, micro bigint, v_kind text, ref text) returns void
language sql security definer set search_path='' as $$
 insert into public.ryvo_usdc_entries(user_id,amount_micro,kind,reference) values(target,micro,v_kind,ref);
 insert into public.ryvo_usdc_earnings(user_id,available_micro) values(target,micro)
 on conflict(user_id) do update set available_micro=public.ryvo_usdc_earnings.available_micro+excluded.available_micro;
$$;

create or replace function public.ryvo_wallet(action text, payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); micro bigint; v_credits bigint; v_ref text; p jsonb; settled jsonb; v_pay public.ryvo_competition_payments;
 me public.ryvo_pro_members; them public.ryvo_pro_members; t public.ryvo_pro_transfers; v_wallet text; x public.ryvo_treasury_payouts;
begin
 if uid is null then raise exception 'Sign in to use your RYVO Wallet.'; end if;

 if action='state' then
  return jsonb_build_object(
   'availableMicro',coalesce((select available_micro from public.ryvo_usdc_earnings where user_id=uid),0),
   'reservedMicro',coalesce((select reserved_micro from public.ryvo_usdc_earnings where user_id=uid),0),
   'credits',coalesce((select credits from public.wallets where user_id=uid),0),
   'handle',(select handle from public.ryvo_pro_members where user_id=uid and ends_at>now()),
   'withdrawals',coalesce((select jsonb_agg(jsonb_build_object('id',w.id,'amountMicro',w.amount_micro,'wallet',w.wallet,'status',w.status,'at',w.created_at,'signature',w.signature) order by w.created_at desc)
     from (select * from public.ryvo_treasury_payouts where user_id=uid and kind='withdraw' order by created_at desc limit 10) w),'[]'),
   'activity',coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'amountMicro',e.amount_micro,'kind',e.kind,'reference',e.reference,'at',e.created_at) order by e.created_at desc)
     from (select * from public.ryvo_usdc_entries where user_id=uid order by created_at desc limit 20) e),'[]'));
 end if;

 micro:=round(coalesce((payload->>'amountMicro')::numeric,0));

 if action='swap' then
  if micro<1000000 then raise exception 'Swap at least 1 USDC.'; end if;
  if micro%10000<>0 then raise exception 'Use whole cents.'; end if;
  v_credits:=micro/1000;  -- 1 USDC (1,000,000 micro) = 1,000 r/
  v_ref:=public.ryvo_random_reference();
  perform public.ryvo_wallet_debit(uid,micro,'swap','swap:'||v_ref);
  insert into public.wallets(user_id,credits) values(uid,v_credits) on conflict(user_id) do update set credits=public.wallets.credits+excluded.credits;
  insert into public.wallet_entries(user_id,label,amount,currency,reference) values(uid,'Swapped '||to_char(micro/1e6,'FM999999990.00')||' USDC from RYVO Wallet',v_credits,'RYVO','swap:'||v_ref);
  return jsonb_build_object('credits',v_credits,'amountMicro',micro);
 end if;

 if action='withdraw' then
  v_wallet:=trim(coalesce(payload->>'wallet',''));
  if v_wallet !~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$' then raise exception 'Enter a valid Solana wallet address.'; end if;
  if micro<1000000 then raise exception 'Withdraw at least 1 USDC.'; end if;
  if micro%10000<>0 then raise exception 'Use whole cents.'; end if;
  insert into public.ryvo_treasury_payouts(user_id,kind,amount_micro,wallet,asset) values(uid,'withdraw',micro,v_wallet,'USDC') returning * into x;
  perform public.ryvo_wallet_debit(uid,micro,'withdraw','withdraw:'||x.id);
  insert into public.ryvo_audit(actor,action,subject) values(uid,'wallet:withdraw',x.id::text);
  return jsonb_build_object('id',x.id,'status',x.status,'amountMicro',micro,'wallet',v_wallet);
 end if;

 -- Entries and launches paid from the RYVO Wallet, recorded like any other payment.
 if action='pay-competition' then
  if payload->>'kind' not in ('entry','launch') then raise exception 'Invalid payment.'; end if;
  p:=public.ryvo_prepare_competition_payment(uid,payload->>'kind',payload->>'competitionId',case when payload->>'kind'='launch' then payload->'draft' end,public.ryvo_random_reference());
  if payload ? 'expectedMicro' and (p->>'amountMicro')::bigint<>(payload->>'expectedMicro')::bigint then
   raise exception 'The price changed to % USDC. Refresh the page and review it before paying.', to_char((p->>'amountMicro')::bigint/1e6,'FM999999990.00'); end if;
  select * into v_pay from public.ryvo_competition_payments where id=(p->>'id')::uuid;
  perform public.ryvo_wallet_debit(uid,v_pay.amount_micro,'payment','ryvo-wallet:'||v_pay.id);
  settled:=public.ryvo_settle_competition_payment(v_pay.id,'ryvo-wallet:'||v_pay.id||':'||v_pay.reference,null);
  if settled->>'status'='refund_due' then
   -- The competition filled first: the money goes straight back.
   perform public.ryvo_wallet_credit(uid,v_pay.amount_micro,'refund','ryvo-wallet-refund:'||v_pay.id);
   update public.ryvo_competition_payments set status='expired' where id=v_pay.id;
  end if;
  return settled;
 end if;

 if action='pay-pro' then
  v_wallet:=trim(coalesce(payload->>'wallet',''));
  if v_wallet !~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$' then raise exception 'Connect the Solana wallet you want to receive at.'; end if;
  p:=public.ryvo_pro_prepare(uid,payload->>'handle',public.ryvo_random_reference());
  perform public.ryvo_wallet_debit(uid,(p->>'amountMicro')::bigint,'payment','ryvo-wallet-pro:'||(p->>'id'));
  settled:=public.ryvo_pro_settle((p->>'id')::uuid,'ryvo-wallet-pro:'||(p->>'id'),v_wallet);
  if settled->>'status'='refund_due' then
   perform public.ryvo_wallet_credit(uid,(p->>'amountMicro')::bigint,'refund','ryvo-wallet-pro-refund:'||(p->>'id'));
  end if;
  return settled;
 end if;

 -- RYVO PRO members send by username, RYVO Wallet to RYVO Wallet.
 if action='send' then
  select * into me from public.ryvo_pro_members where user_id=uid;
  if not found or me.ends_at<=now() then raise exception 'Sending by username is a RYVO PRO feature.'; end if;
  select * into them from public.ryvo_pro_members where handle=lower(trim(coalesce(payload->>'handle',''))) and ends_at>now();
  if not found then raise exception 'No RYVO PRO member uses that username.'; end if;
  if them.user_id=uid then raise exception 'You can''t send to yourself.'; end if;
  if micro<10000 or micro>10000000000 then raise exception 'Send from 0.01 to 10,000 USDC.'; end if;
  if micro%10000<>0 then raise exception 'Use whole cents.'; end if;
  v_ref:=public.ryvo_random_reference();
  insert into public.ryvo_pro_transfers(sender_id,recipient_id,to_handle,amount_micro,reference,from_wallet,to_wallet,note,status,via,sent_at)
  values(uid,them.user_id,them.handle,micro,v_ref,'ryvo','ryvo',nullif(left(trim(coalesce(payload->>'note','')),80),''),'sent','ryvo',now()) returning * into t;
  perform public.ryvo_wallet_debit(uid,micro,'transfer','send:'||t.id);
  perform public.ryvo_wallet_credit(them.user_id,micro,'transfer','receive:'||t.id);
  return jsonb_build_object('status','sent','id',t.id,'handle',them.handle,'amountMicro',micro);
 end if;

 raise exception 'Invalid request.';
end $$;

-- Universal pieces: RYVO Token only (10 = 1); sales between players pay RYVO Credit.
create or replace function public.ryvo_universal(action text, payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); e public.ryvo_universal_entitlements; l public.ryvo_universal_listings; c public.competitions;
 micro bigint; price bigint; bal bigint; tp public.token_program; v_ids uuid[];
begin
 if uid is null then raise exception 'Sign in to continue.'; end if;
 perform public.ryvo_board_settle_due();

 if action='state' then
  return jsonb_build_object(
   'pieces',coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'source',x.source,'expiresAt',x.expires_at,
      'listingId',(select id from public.ryvo_universal_listings where entitlement_id=x.id and status='active'))
      order by x.expires_at) from public.ryvo_universal_entitlements x
     where x.user_id=uid and x.redeemed_at is null and x.expires_at>now()),'[]'),
   'tokenBatch',10,
   'tokenRate',public.ryvo_universal_token_rate(),
   'tokenMicro',coalesce((select token_micro from public.wallets where user_id=uid),0),
   'fromBoards',coalesce((select jsonb_agg(jsonb_build_object('competitionId',s.competition_id,'title',k.definition->>'title','uniquePieces',s.unique_pieces,'universal',s.universal_issued,'at',s.created_at) order by s.created_at desc)
     from public.ryvo_board_settlements s join public.competitions k on k.id=s.competition_id where s.user_id=uid and s.created_at>now()-interval '30 days'),'[]'),
   'competitions',coalesce((select jsonb_agg(jsonb_build_object('id',k.id,'title',k.definition->>'title'))
     from public.competitions k join public.competition_entries ce on ce.competition_id=k.id and ce.user_id=uid
     where k.definition->>'status' in ('open','active')),'[]'));
 end if;

 if action='market' then
  return coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'price',x.price_credits,'mine',x.seller_id=uid,'listedAt',x.created_at) order by x.price_credits)
   from public.ryvo_universal_listings x where x.competition_id=payload->>'competitionId' and x.status='active'),'[]');
 end if;

 if action='to-token' then
  select * into tp from public.token_program where id=1 for update;
  select array_agg(q.id) into v_ids from (
   select x.id from public.ryvo_universal_entitlements x
   where x.user_id=uid and x.redeemed_at is null and x.expires_at>now()
     and not exists(select 1 from public.ryvo_universal_listings ul where ul.entitlement_id=x.id and ul.status='active')
   order by x.expires_at limit 10 for update) q;
  if coalesce(cardinality(v_ids),0)<10 then
   raise exception 'You need 10 Universal pieces for 1 RYVO Token. You have %.', coalesce(cardinality(v_ids),0); end if;
  micro:=1000000;
  if tp.distributed::numeric*1000000+tp.converted_micro+micro>8000000000000 then raise exception 'The community token allocation is fully distributed.'; end if;
  update public.ryvo_universal_entitlements set redeemed_at=now(),redeemed_for='token' where id=any(v_ids);
  update public.token_program set converted_micro=converted_micro+micro where id=1;
  insert into public.wallets(user_id,token_micro) values(uid,micro) on conflict(user_id) do update set token_micro=public.wallets.token_micro+excluded.token_micro;
  insert into public.ryvo_universal_swaps(user_id,entitlement_id,kind,token_micro,rate) select uid,x,'token',100000,0.1 from unnest(v_ids) x;
  return jsonb_build_object('tokenMicro',micro,'pieces',10);
 end if;

 if action='to-usd' then raise exception 'Universal pieces can only be turned into RYVO Token.'; end if;

 if action='list' then
  select * into e from public.ryvo_universal_entitlements where id=(payload->>'id')::uuid and user_id=uid for update;
  if not found or e.redeemed_at is not null or e.expires_at<=now() then raise exception 'This Universal piece is no longer available.'; end if;
  if exists(select 1 from public.ryvo_universal_listings where entitlement_id=e.id and status='active') then
   raise exception 'This piece is already listed.'; end if;
  price:=(payload->>'price')::bigint;
  if price is null or price not between 100 and 1000000 then raise exception 'Set a price from 100 to 1,000,000 r/.'; end if;
  select * into c from public.competitions where id=payload->>'competitionId' and published;
  if not found or c.definition->>'status' not in ('open','active') then raise exception 'That competition isn''t taking listings.'; end if;
  if not exists(select 1 from public.competition_entries where competition_id=c.id and user_id=uid) then raise exception 'Join this competition to list in its marketplace.'; end if;
  insert into public.ryvo_universal_listings(seller_id,entitlement_id,competition_id,price_credits) values(uid,e.id,c.id,price) returning * into l;
  return jsonb_build_object('listingId',l.id);
 end if;

 if action='cancel' then
  update public.ryvo_universal_listings set status='cancelled',closed_at=now() where id=(payload->>'listingId')::uuid and seller_id=uid and status='active';
  if not found then raise exception 'This listing is no longer active.'; end if;
  return jsonb_build_object('status','cancelled');
 end if;

 if action='buy' then
  select * into l from public.ryvo_universal_listings where id=(payload->>'listingId')::uuid for update;
  if not found or l.status<>'active' then raise exception 'This piece has already been sold.'; end if;
  if l.seller_id=uid then raise exception 'You can''t buy your own listing.'; end if;
  if not exists(select 1 from public.competition_entries where competition_id=l.competition_id and user_id=uid) then raise exception 'Join this competition to buy from its marketplace.'; end if;
  select * into e from public.ryvo_universal_entitlements where id=l.entitlement_id for update;
  if e.redeemed_at is not null or e.expires_at<=now() then
   update public.ryvo_universal_listings set status='cancelled',closed_at=now() where id=l.id;
   raise exception 'This piece expired before it sold.'; end if;
  select w.credits into bal from public.wallets w where w.user_id=uid for update;
  if coalesce(bal,0)<l.price_credits then raise exception 'You need % r/ to buy this piece.', l.price_credits; end if;
  update public.wallets w set credits=w.credits-l.price_credits where w.user_id=uid;
  insert into public.wallet_entries(user_id,label,amount,currency,reference) values(uid,'Universal piece · bought',-l.price_credits,'RYVO','universal-buy:'||l.id);
  -- The seller receives the RYVO Credit the buyer paid. Universal pieces never become USDC.
  insert into public.wallets(user_id,credits) values(l.seller_id,l.price_credits) on conflict(user_id) do update set credits=public.wallets.credits+excluded.credits;
  insert into public.wallet_entries(user_id,label,amount,currency,reference) values(l.seller_id,'Universal piece · sold',l.price_credits,'RYVO','universal-sale:'||l.id);
  update public.ryvo_universal_entitlements set redeemed_at=now(),redeemed_for='sold' where id=e.id;
  insert into public.ryvo_universal_entitlements(user_id,source,source_reference,issued_at,expires_at) values(uid,'purchase','purchase:'||l.id,e.issued_at,e.expires_at);
  update public.ryvo_universal_listings set status='sold',buyer_id=uid,closed_at=now() where id=l.id;
  return jsonb_build_object('status','sold','sellerCredits',l.price_credits);
 end if;

 raise exception 'Invalid request.';
end $$;

revoke all on function public.ryvo_treasury_deposit_open(uuid,text,uuid,bigint,text), public.ryvo_treasury_deposit_confirm(uuid,text,text),
 public.ryvo_wallet_debit(uuid,bigint,text,text), public.ryvo_wallet_credit(uuid,bigint,text,text), public.ryvo_wallet(text,jsonb), public.ryvo_universal(text,jsonb) from public, anon, authenticated;
grant execute on function public.ryvo_treasury_deposit_open(uuid,text,uuid,bigint,text), public.ryvo_treasury_deposit_confirm(uuid,text,text) to service_role;
grant execute on function public.ryvo_wallet(text,jsonb), public.ryvo_universal(text,jsonb) to authenticated;
commit;
