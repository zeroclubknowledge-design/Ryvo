-- Run in Supabase SQL Editor after 202612020020_profile_banners.sql.
-- Creator edits and admin fee options.
--  * Creators edit their own competition (title, story, entry fee, players,
--    winner slots) until the first player pays. Edits apply instantly.
--  * RYVO PRO members get free edits (3 per competition by default); everyone
--    else pays an edit fee in RYVO Credit (500 r/ by default).
--  * The launch fee follows the new size: a cheaper game refunds the
--    difference to the creator's RYVO Wallet, a bigger one takes it from there.
--  * The admin sets which entry fees creators can choose, the edit fee and
--    the number of free PRO edits.
--  * A payment made at a price the creator has since changed never joins the
--    competition: it is kept for a refund, like a payment that lands after the
--    competition fills.
begin;
do $$ begin
 if to_regprocedure('public.ryvo_wallet_debit(uuid,bigint,text,text)') is null or to_regclass('public.ryvo_pro_members') is null then
  raise exception 'Run the earlier migrations (through 202612020019_ryvo_wallet.sql) in this Supabase project first.';
 end if;
end $$;

-- Settings ---------------------------------------------------------------
create table if not exists public.ryvo_competition_settings(
 id int primary key default 1 check(id=1),
 fee_options int[] not null default '{200,500,1000,2000}',
 edit_fee_credits bigint not null default 500 check(edit_fee_credits between 0 and 1000000),
 pro_free_edits int not null default 3 check(pro_free_edits between 0 and 20),
 updated_at timestamptz not null default now(),
 constraint ryvo_fee_options_valid check(cardinality(fee_options) between 1 and 8 and 100<=all(fee_options) and 10000>=all(fee_options))
);
insert into public.ryvo_competition_settings(id) values(1) on conflict do nothing;
-- Edits cost 500 r/ (also when this update was run before with 2,000 r/).
update public.ryvo_competition_settings set edit_fee_credits=500 where id=1 and edit_fee_credits=2000;
alter table public.ryvo_competition_settings enable row level security;
revoke all on public.ryvo_competition_settings from anon,authenticated;

create table if not exists public.ryvo_competition_edits(
 id uuid primary key default gen_random_uuid(),
 competition_id text not null references public.competitions(id),
 creator_id uuid not null references auth.users(id),
 before jsonb not null,
 after jsonb not null,
 pro boolean not null default false,
 credits_charged bigint not null default 0 check(credits_charged>=0),
 launch_delta_micro bigint not null default 0,
 created_at timestamptz not null default now()
);
create index if not exists ryvo_competition_edits_competition on public.ryvo_competition_edits(competition_id,created_at desc);
alter table public.ryvo_competition_edits enable row level security;
revoke all on public.ryvo_competition_edits from anon,authenticated;

-- Launch fee in micro-USDC (same formula as web/lib/launch-fee.ts).
create or replace function public.ryvo_launch_fee_micro(cap int, win int, total int) returns bigint
language sql immutable set search_path='' as $$ select ceil(100 + cap*1 + win*10 + cap::numeric*total*0.05)::bigint*10000 $$;

-- What creators can choose, readable by anyone.
create or replace function public.ryvo_competition_rules() returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('feeOptions',to_jsonb(s.fee_options),'editFeeCredits',s.edit_fee_credits,'proFreeEdits',s.pro_free_edits)
 from public.ryvo_competition_settings s where s.id=1
$$;
revoke all on function public.ryvo_competition_rules() from public;
grant execute on function public.ryvo_competition_rules() to anon,authenticated;

-- Launches only accept the entry fees the admin offers -----------------------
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
   or fee is null or not (fee = any(coalesce((select fee_options from public.ryvo_competition_settings where id=1),'{200,500,1000,2000}'::int[])))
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

-- Entries must be paid at the current price ----------------------------------
create or replace function public.ryvo_settle_competition_payment(payment uuid,sig text,payer_wallet text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare p public.ryvo_competition_payments; c public.competitions; d jsonb; issued bigint; joined int; cap int; display text; share numeric; ryvo bigint; winners_part bigint; creator_part bigint; ref_id uuid; ref_rate int; ref_part bigint; qualifying int; econ jsonb; ref_budget bigint; ref_reserve bigint;
begin
 select * into p from public.ryvo_competition_payments where id=payment for update;
 if not found then raise exception 'Payment not found.'; end if;
 if p.status='paid' then return jsonb_build_object('status','paid','competitionId',p.competition_id); end if;
 if p.status='refund_due' then return jsonb_build_object('status','refund_due','competitionId',p.competition_id); end if;
 if length(sig)<64 then raise exception 'Invalid signature.'; end if;
 update public.ryvo_competition_payments set status='paid',signature=sig,payer=payer_wallet,paid_at=now() where id=p.id;

 if p.kind='launch' then
  econ:=public.ryvo_current_economics();
  d:=p.draft;
  display:=d->>'artist';
  insert into public.competitions(id,creator_id,definition,published) values(p.competition_id,p.user_id,jsonb_build_object(
   'id',p.competition_id,'title',d->>'title','description',d->>'description','artist',display,'category','Digital Art',
   'theme','art:'||(d->>'artworkPath'),'coverKey',d->>'coverPath','artworkKey',d->>'artworkPath',
   'total',(d->>'total')::int,'owned','[]'::jsonb,'fee',(d->>'fee')::int,'capacity',(d->>'capacity')::int,'joined',0,
   'winners',(d->>'winners')::int,'remaining',(d->>'winners')::int,'days',30,'status','open',
   'prize',round((d->>'fee')::numeric*(d->>'capacity')::int*public.ryvo_winner_share((d->>'capacity')::int,(d->>'winners')::int)/100),
   'winnerShare',(econ->>'winners')::numeric,'creatorShare',10,'economics',econ,'economyVersion',2,'fundedWinnerMicro',0,
   'launchFeeMicro',p.amount_micro,'createdAt',now()),true);
  insert into public.ryvo_audit(actor,action,subject) values(p.user_id,'competition:launch',p.competition_id);
  return jsonb_build_object('status','paid','competitionId',p.competition_id);
 end if;

 select * into c from public.competitions where id=p.competition_id for update;
 if not found then raise exception 'Competition not found.'; end if;
 joined:=coalesce((c.definition->>'joined')::int,0); cap:=(c.definition->>'capacity')::int;
 if c.definition->>'status'<>'open' or joined>=cap or exists(select 1 from public.competition_entries where competition_id=p.competition_id and user_id=p.user_id)
  -- Paid at a price the creator has since changed: never join at the wrong price.
  or p.amount_micro<>(c.definition->>'fee')::bigint*10000 then
  -- Paid after the competition filled (or twice): keep the money traceable for a refund.
  update public.ryvo_competition_payments set status='refund_due' where id=p.id;
  return jsonb_build_object('status','refund_due','competitionId',p.competition_id);
 end if;
 issued:=(c.definition->>'fee')::bigint*10;
 insert into public.competition_entries(competition_id,user_id,payment_id,paid_micro,credits) values(p.competition_id,p.user_id,p.id,p.amount_micro,issued);
 insert into public.player_boards(user_id,competition_id,pieces) values(p.user_id,p.competition_id,'{}') on conflict do nothing;
 insert into public.wallets(user_id,credits) values(p.user_id,issued) on conflict(user_id) do update set credits=public.wallets.credits+excluded.credits;
 insert into public.wallet_entries(user_id,label,amount,currency,reference) values(p.user_id,'Registration credit · '||(c.definition->>'title'),issued,'RYVO','entry:'||p.id);
 -- Snapshot the global phase for this confirmed entry. Historical rows are never resplit.
 econ:=public.ryvo_current_economics();
 if econ->>'phaseTiming'='launch' and c.definition->'economics' is not null then econ:=c.definition->'economics'; end if;
 share:=(econ->>'winners')::numeric;
 winners_part:=floor(p.amount_micro*share/100); creator_part:=floor(p.amount_micro*0.10);
 ref_budget:=floor(p.amount_micro*(econ->>'referrals')::numeric/100);
 ryvo:=p.amount_micro-winners_part-creator_part-ref_budget;
 select r.referrer_id into ref_id from public.ryvo_referrals r where r.referred_id=p.user_id and r.referrer_id<>p.user_id;
 ref_part:=case when ref_id is not null then ref_budget else 0 end;
 ref_reserve:=case when ref_id is null then ref_budget else 0 end;
 if ref_id is null then
  if econ->>'unassignedPolicy'='ryvo' then ryvo:=ryvo+ref_reserve;ref_reserve:=0;
  elsif econ->>'unassignedPolicy'='winners' then winners_part:=winners_part+ref_reserve;ref_reserve:=0; end if;
 end if;
 insert into public.ryvo_entry_splits(payment_id,competition_id,creator_id,amount_micro,winners_micro,creator_micro,ryvo_micro,referral_micro,referrer_id,pool_micro,winner_share,economy_version,economic_phase,platform_users,referral_budget_micro,referral_reserve_micro)
 values(p.id,p.competition_id,c.creator_id,p.amount_micro,winners_part,creator_part,ryvo,ref_part,ref_id,0,share,2,(econ->>'phase')::int,(econ->>'users')::bigint,ref_budget,ref_reserve);
 -- The creator marketing fee is credited once, from the confirmed entry.
 if creator_part>0 then
  insert into public.ryvo_usdc_entries(user_id,amount_micro,kind,reference) values(c.creator_id,creator_part,'earning','creator-marketing:'||p.id);
  insert into public.ryvo_usdc_earnings(user_id,available_micro) values(c.creator_id,creator_part)
  on conflict(user_id) do update set available_micro=public.ryvo_usdc_earnings.available_micro+excluded.available_micro;
 end if;
 if ref_id is not null then
  perform 1 from public.wallets where user_id=ref_id for update;
  if ref_part>0 then
   insert into public.ryvo_usdc_entries(user_id,amount_micro,kind,reference) values(ref_id,ref_part,'earning','referral:'||p.id);
   insert into public.ryvo_usdc_earnings(user_id,available_micro) values(ref_id,ref_part) on conflict(user_id) do update set available_micro=public.ryvo_usdc_earnings.available_micro+excluded.available_micro;
  end if;
  -- A referral qualifies on the referred player's first paid entry; every fifth earns a Universal piece.
  if (select count(*) from public.competition_entries where user_id=p.user_id)=1 then
   select count(*) into qualifying from public.ryvo_referrals r where r.referrer_id=ref_id and exists(select 1 from public.competition_entries e where e.user_id=r.referred_id);
   if qualifying>0 and qualifying%5=0 then
    insert into public.ryvo_universal_entitlements(user_id,source,source_reference,issued_at,expires_at)
    values(ref_id,'referral','referral-milestone:'||ref_id||':'||qualifying,now(),now()+interval '720 hours') on conflict do nothing;
   end if;
  end if;
 end if;
 joined:=joined+1;
 update public.competitions set definition=definition||jsonb_build_object('joined',joined,'economics',econ,'economyVersion',2,'winnerShare',share,'fundedWinnerMicro',(select coalesce(sum(winners_micro),0) from public.ryvo_entry_splits where competition_id=c.id),'prize',floor((select coalesce(sum(winners_micro),0) from public.ryvo_entry_splits where competition_id=c.id)/10000.0)+(cap-joined)*(c.definition->>'fee')::numeric*share/100)
  ||case when joined>=cap then jsonb_build_object('status','active','startedAt',now(),'endsAt',now()+interval '1 month') else '{}'::jsonb end
 where id=c.id;
 return jsonb_build_object('status','paid','competitionId',p.competition_id,'credits',issued);
end $$;
revoke all on function public.ryvo_settle_competition_payment(uuid,text,text) from public,anon,authenticated;
grant execute on function public.ryvo_settle_competition_payment(uuid,text,text) to service_role;

-- Creator edits and admin settings -------------------------------------------
create or replace function public.ryvo_competition_edit(action text, payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); c public.competitions; s public.ryvo_competition_settings;
 v_pro boolean; v_used int; v_credit bigint; v_bal bigint; v_usdc bigint; v_block text; v_edit uuid:=gen_random_uuid();
 v_title text; v_story text; v_fee int; v_cap int; v_win int; v_total int; o_fee int; o_cap int; o_win int;
 v_old_launch bigint; v_new_launch bigint; v_delta bigint; v_share numeric; v_prize numeric; v_changed boolean; v_opts int[]; v_quote jsonb;
begin
 if uid is null then raise exception 'Sign in to edit your competition.'; end if;
 select * into s from public.ryvo_competition_settings where id=1;

 if action='settings' then
  if not exists(select 1 from public.ryvo_staff where user_id=uid and role='admin') then raise exception 'Administrator access required.'; end if;
  if payload ? 'feeOptions' then
   if jsonb_typeof(payload->'feeOptions')<>'array' then raise exception 'Choose at least one entry fee.'; end if;
   select array_agg(distinct x::int order by x::int) into v_opts from jsonb_array_elements_text(payload->'feeOptions') x where x ~ '^\d{1,6}$';
   if v_opts is null or cardinality(v_opts) not between 1 and 8 or 100>any(v_opts) or 10000<any(v_opts) then
    raise exception 'Offer 1 to 8 entry fees between $1 and $100.'; end if;
  end if;
  if payload ? 'editFeeCredits' and coalesce(payload->>'editFeeCredits','') !~ '^\d{1,7}$' then raise exception 'Enter the edit fee in whole RYVO Credit.'; end if;
  if payload ? 'proFreeEdits' and coalesce(payload->>'proFreeEdits','') !~ '^\d{1,2}$' then raise exception 'Enter how many free edits RYVO PRO creators get.'; end if;
  update public.ryvo_competition_settings set
   fee_options=coalesce(v_opts,fee_options),
   edit_fee_credits=coalesce((payload->>'editFeeCredits')::bigint,edit_fee_credits),
   pro_free_edits=coalesce((payload->>'proFreeEdits')::int,pro_free_edits),
   updated_at=now() where id=1;
  insert into public.ryvo_audit(actor,action,subject) values(uid,'competition:settings','rules');
  return public.ryvo_competition_rules();
 end if;

 if action not in ('quote','apply') then raise exception 'Invalid action.'; end if;
 select * into c from public.competitions where id=payload->>'competitionId' for update;
 if not found or c.creator_id is distinct from uid then raise exception 'You can only edit competitions you created.'; end if;

 v_block:=case
  when c.definition->>'status'<>'open' then 'This competition has started, so it can no longer be edited.'
  when coalesce((c.definition->>'joined')::int,0)>0 or exists(select 1 from public.competition_entries e where e.competition_id=c.id)
   then 'A player has already paid to join, so this competition can no longer be edited.'
  when exists(select 1 from public.ryvo_competition_payments p where p.competition_id=c.id and p.kind='entry' and p.status='pending' and p.created_at>now()-interval '20 minutes')
   or exists(select 1 from public.ryvo_merchant_orders m join public.ryvo_competition_payments p on p.id=m.payment_id
    where p.competition_id=c.id and m.status in ('awaiting_payment','paid','disputed'))
   then 'A player is paying to join right now. Try again in a few minutes.'
  when (select count(*) from public.ryvo_competition_edits x where x.competition_id=c.id)>=10 then 'This competition has reached its limit of 10 edits.'
 end;

 v_pro:=exists(select 1 from public.ryvo_pro_members m where m.user_id=uid and m.starts_at<=now() and m.ends_at>now());
 select count(*) into v_used from public.ryvo_competition_edits x where x.competition_id=c.id and x.pro and x.credits_charged=0;
 v_credit:=case when v_pro and v_used<s.pro_free_edits then 0 else s.edit_fee_credits end;

 o_fee:=(c.definition->>'fee')::int; o_cap:=(c.definition->>'capacity')::int; o_win:=(c.definition->>'winners')::int;
 v_total:=(c.definition->>'total')::int;
 v_title:=trim(coalesce(payload->>'title',c.definition->>'title'));
 v_story:=trim(coalesce(payload->>'description',c.definition->>'description'));
 if coalesce(payload->>'fee','0') !~ '^\d{1,6}$' or coalesce(payload->>'capacity','0') !~ '^\d{1,6}$' or coalesce(payload->>'winners','0') !~ '^\d{1,6}$' then
  raise exception 'Enter whole numbers for the entry fee, players and winner slots.'; end if;
 v_fee:=coalesce((payload->>'fee')::int,o_fee); v_cap:=coalesce((payload->>'capacity')::int,o_cap); v_win:=coalesce((payload->>'winners')::int,o_win);
 if length(v_title) not between 3 and 70 then raise exception 'Use a title of 3 to 70 characters.'; end if;
 if length(v_story) not between 20 and 1200 then raise exception 'Use a story of 20 to 1,200 characters.'; end if;
 if not (v_fee=o_fee or v_fee=any(s.fee_options)) then raise exception 'Choose one of the entry fees on offer.'; end if;
 if v_cap not between 2 and 10000 then raise exception 'Players must be between 2 and 10,000.'; end if;
 if v_win not between 1 and v_cap then raise exception 'Winner slots must be between 1 and the number of players.'; end if;

 v_old_launch:=coalesce((c.definition->>'launchFeeMicro')::bigint,public.ryvo_launch_fee_micro(o_cap,o_win,v_total));
 v_new_launch:=public.ryvo_launch_fee_micro(v_cap,v_win,v_total);
 v_delta:=v_new_launch-v_old_launch;
 v_changed:=v_title<>c.definition->>'title' or v_story<>c.definition->>'description' or v_fee<>o_fee or v_cap<>o_cap or v_win<>o_win;
 v_share:=coalesce((c.definition->>'winnerShare')::numeric,(public.ryvo_current_economics()->>'winners')::numeric);
 v_prize:=round(v_fee::numeric*v_cap*v_share/100);
 select credits into v_bal from public.wallets where user_id=uid;
 select available_micro into v_usdc from public.ryvo_usdc_earnings where user_id=uid;

 v_quote:=jsonb_build_object('allowed',v_block is null,'reason',v_block,'pro',v_pro,
  'freeLeft',case when v_pro then greatest(0,s.pro_free_edits-v_used) else 0 end,'proFreeEdits',s.pro_free_edits,
  'creditFee',v_credit,'credits',coalesce(v_bal,0),'walletMicro',coalesce(v_usdc,0),
  'oldLaunchMicro',v_old_launch,'newLaunchMicro',v_new_launch,'deltaMicro',v_delta,'prize',v_prize,
  'changed',v_changed,'feeOptions',to_jsonb(s.fee_options));
 if action='quote' then return v_quote; end if;

 if v_block is not null then raise exception '%',v_block; end if;
 if not v_changed then raise exception 'Nothing has changed yet.'; end if;
 if (payload ? 'expectedCredits' and (payload->>'expectedCredits')::bigint<>v_credit)
  or (payload ? 'expectedDeltaMicro' and (payload->>'expectedDeltaMicro')::bigint<>v_delta) then
  raise exception 'The cost of this edit changed. Review it and save again.'; end if;

 if v_credit>0 then
  select credits into v_bal from public.wallets where user_id=uid for update;
  if coalesce(v_bal,0)<v_credit then
   raise exception 'This edit costs % r/. You have % r/.', to_char(v_credit,'FM999,999,999'), to_char(coalesce(v_bal,0),'FM999,999,999,990'); end if;
  update public.wallets set credits=credits-v_credit where user_id=uid;
  insert into public.wallet_entries(user_id,label,amount,currency,reference) values(uid,left('Competition edit · '||v_title,200),-v_credit,'RYVO','competition-edit:'||v_edit);
 end if;
 if v_delta>0 then perform public.ryvo_wallet_debit(uid,v_delta,'payment','competition-edit-launch:'||v_edit);
 elsif v_delta<0 then perform public.ryvo_wallet_credit(uid,-v_delta,'refund','competition-edit-refund:'||v_edit); end if;

 insert into public.ryvo_competition_edits(id,competition_id,creator_id,before,after,pro,credits_charged,launch_delta_micro)
 values(v_edit,c.id,uid,
  jsonb_build_object('title',c.definition->>'title','description',c.definition->>'description','fee',o_fee,'capacity',o_cap,'winners',o_win),
  jsonb_build_object('title',v_title,'description',v_story,'fee',v_fee,'capacity',v_cap,'winners',v_win),
  v_pro,v_credit,v_delta);
 update public.competitions set definition=definition||jsonb_build_object('title',v_title,'description',v_story,'fee',v_fee,'capacity',v_cap,
  'winners',v_win,'remaining',v_win,'prize',v_prize,'launchFeeMicro',v_new_launch,'editedAt',now(),'edits',coalesce((definition->>'edits')::int,0)+1)
 where id=c.id;
 -- Checkouts opened at the old price can't join any more.
 if v_fee<>o_fee then
  update public.ryvo_competition_payments set status='expired' where competition_id=c.id and kind='entry' and status='pending';
 end if;
 insert into public.ryvo_audit(actor,action,subject) values(uid,'competition:edit',c.id);
 return v_quote||jsonb_build_object('status','saved','editId',v_edit,'changed',false,
  'freeLeft',case when v_pro then greatest(0,s.pro_free_edits-v_used-case when v_credit=0 then 1 else 0 end) else 0 end,
  'credits',coalesce(v_bal,0)-v_credit);
end $$;
revoke all on function public.ryvo_competition_edit(text,jsonb) from public,anon;
grant execute on function public.ryvo_competition_edit(text,jsonb) to authenticated;
revoke all on function public.ryvo_launch_fee_micro(int,int,int) from public,anon,authenticated;
commit;
