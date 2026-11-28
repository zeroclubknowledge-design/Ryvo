-- Apply after 202611270014_multi_asset_p2p.sql. Preserves all settled history.
-- Default policies: phase at each confirmed entry; unassigned referral funds added to RYVO.
begin;
create table if not exists public.ryvo_economic_policy(
 id int primary key check(id=1),unassigned_referrals text not null default 'ryvo' check(unassigned_referrals in ('reserve','ryvo','winners')),
 phase_timing text not null default 'entry' check(phase_timing in ('entry','launch'))
);
insert into public.ryvo_economic_policy(id,unassigned_referrals,phase_timing) values(1,'ryvo','entry') on conflict(id) do update set unassigned_referrals='ryvo',phase_timing='entry';
alter table public.ryvo_economic_policy enable row level security;
revoke all on public.ryvo_economic_policy from public,anon,authenticated;

create or replace function public.ryvo_economics_for_users(users bigint) returns jsonb
language sql immutable set search_path='' as $$
 select jsonb_build_object('users',greatest(users,0),'phase',phase,'from',lo,'to',hi,'label',label,'referrals',referrals,'winners',winners,'creator',10,'ryvo',ryvo)
 from (values (1,1::bigint,1000::bigint,'1–1,000 players',50,30,10),
 (2,1001,10000,'1,001–10,000 players',40,30,20),(3,10001,100000,'10,001–100,000 players',30,40,20),
 (4,100001,1000000,'100,001–1,000,000 players',20,40,30),(5,1000001,null,'1,000,001+ players',10,40,40)) p(phase,lo,hi,label,referrals,winners,ryvo)
 where greatest(users,1)>=lo and (hi is null or users<=hi)
$$;
create or replace function public.ryvo_current_economics() returns jsonb language sql stable security definer set search_path='' as $$
 select public.ryvo_economics_for_users((select count(*) from public.wallets))||jsonb_build_object('unassignedPolicy',unassigned_referrals,'phaseTiming',phase_timing) from public.ryvo_economic_policy where id=1
$$;
create or replace function public.ryvo_referral_rate(referrer uuid) returns int language sql stable security definer set search_path='' as $$ select (public.ryvo_current_economics()->>'referrals')::int $$;
-- Compatibility for callers that previously passed a winner ratio. The ratio no longer sets the share.
create or replace function public.ryvo_winner_share(players int,winners int) returns numeric language sql stable security definer set search_path='' as $$ select (public.ryvo_current_economics()->>'winners')::numeric $$;
revoke all on function public.ryvo_economics_for_users(bigint),public.ryvo_current_economics(),public.ryvo_referral_rate(uuid) from public,anon,authenticated;
grant execute on function public.ryvo_current_economics(),public.ryvo_economics_for_users(bigint) to anon,authenticated,service_role;

alter table public.ryvo_entry_splits add column if not exists economy_version int not null default 1;
alter table public.ryvo_entry_splits add column if not exists economic_phase int;
alter table public.ryvo_entry_splits add column if not exists platform_users bigint;
alter table public.ryvo_entry_splits add column if not exists referral_budget_micro bigint not null default 0;
alter table public.ryvo_entry_splits add column if not exists referral_reserve_micro bigint not null default 0;
-- Historical referrals were included in ryvo_micro. New ones are an independent allocation.
do $$ declare x record;begin
 for x in select conname from pg_constraint where conrelid='public.ryvo_entry_splits'::regclass and contype='c'
 and (pg_get_constraintdef(oid) like '%winners_micro%creator_micro%ryvo_micro%pool_micro%' or pg_get_constraintdef(oid) like '%referral_micro%ryvo_micro%')
 loop execute format('alter table public.ryvo_entry_splits drop constraint %I',x.conname);end loop;
end $$;
alter table public.ryvo_entry_splits drop constraint if exists ryvo_split_conservation;
alter table public.ryvo_entry_splits add constraint ryvo_split_conservation check(
 winners_micro>=0 and creator_micro>=0 and ryvo_micro>=0 and referral_micro>=0 and referral_reserve_micro>=0 and
 ((economy_version=1 and winners_micro+creator_micro+ryvo_micro+pool_micro=amount_micro and referral_micro<=ryvo_micro)
 or (economy_version=2 and economic_phase between 1 and 5 and platform_users>=0 and referral_micro+referral_reserve_micro<=referral_budget_micro
 and winners_micro+creator_micro+ryvo_micro+referral_micro+referral_reserve_micro+pool_micro=amount_micro))
);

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
 if c.definition->>'status'<>'open' or joined>=cap or exists(select 1 from public.competition_entries where competition_id=p.competition_id and user_id=p.user_id) then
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

create or replace function public.ryvo_economy(action text, payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid();
begin
 if not exists(select 1 from public.ryvo_staff where user_id=uid and role='admin') then raise exception 'Administrator access required.'; end if;
 if action='save-settings' then
  update public.ryvo_economy_settings set
   universal_usd_cents=coalesce((payload->>'universalUsdCents')::int,universal_usd_cents),
   token_demand_target=coalesce((payload->>'tokenDemandTarget')::int,token_demand_target) where id=1;
  insert into public.ryvo_audit(actor,action,subject) values(uid,'economy:settings',payload::text);
  action:='report';
 end if;
 if action<>'report' then raise exception 'Invalid request.'; end if;
 return jsonb_build_object(
  'current',public.ryvo_current_economics(),
  'totals',(select jsonb_build_object('entries',count(*),'collected',coalesce(sum(amount_micro),0),'winners',coalesce(sum(winners_micro),0),
     'creators',coalesce(sum(creator_micro),0),'ryvo',coalesce(sum(case when economy_version=1 then ryvo_micro-referral_micro else ryvo_micro end),0),'referrals',coalesce(sum(referral_micro),0),'pool',coalesce(sum(pool_micro),0),'referralReserve',coalesce(sum(referral_reserve_micro),0),'referralBudget',coalesce(sum(case when economy_version=2 then referral_budget_micro else referral_micro end),0))
    from public.ryvo_entry_splits),
  'launchFees',(select coalesce(sum(amount_micro),0) from public.ryvo_competition_payments where kind='launch' and status='paid'),
  'refundsDue',(select jsonb_build_object('count',count(*),'amount',coalesce(sum(amount_micro),0)) from public.ryvo_competition_payments where status='refund_due'),
  'competitions',coalesce((select jsonb_agg(q.r order by q.r->>'createdAt' desc) from (
    select jsonb_build_object('id',k.id,'title',k.definition->>'title','status',k.definition->>'status',
     'joined',coalesce((k.definition->>'joined')::int,0),'capacity',(k.definition->>'capacity')::int,'winners',(k.definition->>'winners')::int,
     'winnerShare',coalesce((k.definition->>'winnerShare')::numeric,public.ryvo_winner_share((k.definition->>'capacity')::int,(k.definition->>'winners')::int)),
     'collected',coalesce(sum(s.amount_micro),0),'winnersMicro',coalesce(sum(s.winners_micro),0),'creatorMicro',coalesce(sum(s.creator_micro),0),
     'referralMicro',coalesce(sum(s.referral_micro),0),'reserveMicro',coalesce(sum(s.referral_reserve_micro),0),'ryvoMicro',coalesce(sum(case when s.economy_version=1 then s.ryvo_micro-s.referral_micro else s.ryvo_micro end),0),'poolMicro',coalesce(sum(s.pool_micro),0),'createdAt',k.created_at) r
    from public.competitions k left join public.ryvo_entry_splits s on s.competition_id=k.id
    group by k.id) q),'[]'),
  'universal',jsonb_build_object(
    'tokenRate',public.ryvo_universal_token_rate(),
    'tokenSwaps24h',(select count(*) from public.ryvo_universal_swaps where kind='token' and created_at>now()-interval '24 hours'),
    'tokenMicro',(select coalesce(sum(token_micro),0) from public.ryvo_universal_swaps where kind='token'),
    'usdMicro',(select coalesce(sum(usd_micro),0) from public.ryvo_universal_swaps where kind='usd'),
    'activeListings',(select count(*) from public.ryvo_universal_listings where status='active'),
    'sold',(select count(*) from public.ryvo_universal_listings where status='sold')),
  'settings',(select jsonb_build_object('universalUsdCents',universal_usd_cents,'tokenDemandTarget',token_demand_target) from public.ryvo_economy_settings where id=1));
end $$;


revoke all on function public.ryvo_settle_competition_payment(uuid,text,text) from public,anon,authenticated;
grant execute on function public.ryvo_settle_competition_payment(uuid,text,text) to service_role;
revoke all on function public.ryvo_economy(text,jsonb) from public,anon;
grant execute on function public.ryvo_economy(text,jsonb) to authenticated;
-- Refresh only unfunded/open projections. Existing paid splits remain immutable.
update public.competitions c set definition=definition||jsonb_build_object('economyVersion',2,
 'fundedWinnerMicro',(select coalesce(sum(winners_micro),0) from public.ryvo_entry_splits where competition_id=c.id),
 'winnerShare',(public.ryvo_current_economics()->>'winners')::int,
 'prize',floor((select coalesce(sum(winners_micro),0) from public.ryvo_entry_splits where competition_id=c.id)/10000.0)
 +greatest(0,coalesce((definition->>'capacity')::int,0)-coalesce((definition->>'joined')::int,0))*coalesce((definition->>'fee')::numeric,0)*(public.ryvo_current_economics()->>'winners')::numeric/100)
where definition->>'status'='open';
commit;
