-- Run in Supabase SQL Editor after 202612040025_free_competitions_offers.sql.
-- Custom entry fees, RYVO Credit for Universal pieces, and starting credit in
-- RYVO's free competitions.
--
--  Custom fee   admins and creators can type any entry fee from $1 to $1,000
--               (whole cents), or make entry free. The admin's fee list stays
--               as quick picks.
--  Buy pieces   a player in a paid competition can turn RYVO Credit into a
--               sealed Universal piece for that competition's board. The price
--               follows the registration fee: (fee credit ÷ pieces) × the
--               admin's multiplier (2 by default), rounded up. Unlocking it
--               (once the round is live) takes a random copy from what's left,
--               picked at that moment with cryptographic randomness, so it can
--               be new or a duplicate and can't be predicted. Draws use the same
--               picker. Sealed pieces only work on that board, can't be sold,
--               offered or turned into RYVO Token, and a player can't hold more
--               than their missing slots. If nothing is left to unlock, the
--               credit goes back. Free competitions don't sell pieces.
--  Join credit  when an admin launches a free competition, each player who
--               joins gets RYVO Credit to buy what they need (1,000 r/ unless
--               the admin sets another amount).
-- Safe to run again.
begin;
do $$ begin
 if to_regprocedure('public.ryvo_competition(text,jsonb)') is null or to_regclass('public.ryvo_piece_offers') is null then
  raise exception 'Run 202612040025_free_competitions_offers.sql in this Supabase project first.';
 end if;
end $$;

alter table public.ryvo_competition_settings add column if not exists universal_multiplier numeric(4,2) not null default 2 check(universal_multiplier between 1 and 10);
alter table public.ryvo_universal_entitlements add column if not exists competition_id text references public.competitions(id);
alter table public.ryvo_universal_entitlements drop constraint if exists ryvo_universal_entitlements_source_check;
alter table public.ryvo_universal_entitlements add constraint ryvo_universal_entitlements_source_check check(source in ('welcome','referral','purchase','board','credit'));
alter table public.ryvo_universal_entitlements drop constraint if exists ryvo_universal_entitlements_redeemed_for_check;
alter table public.ryvo_universal_entitlements add constraint ryvo_universal_entitlements_redeemed_for_check check(redeemed_for in ('board','token','usd','listing','sold','refund'));
alter table public.ryvo_board_draws drop constraint if exists ryvo_board_draws_source_check;
alter table public.ryvo_board_draws add constraint ryvo_board_draws_source_check check(source in ('draw','universal','unlock'));
create index if not exists ryvo_universal_bound on public.ryvo_universal_entitlements(user_id,competition_id) where competition_id is not null and redeemed_at is null;

-- A uniform random number in [0, n) from the server's cryptographic random
-- source (the 48 random bits at the start of a v4 UUID), with rejection so no
-- result is more likely than another. Players can't see or replay it.
create or replace function public.ryvo_secure_below(n bigint) returns bigint
language plpgsql volatile set search_path='' as $$
declare lim bigint; r bigint;
begin
 if n is null or n<1 then raise exception 'Invalid range.'; end if;
 lim:=(281474976710656/n)*n;
 loop
  r:=('x'||substr(replace(gen_random_uuid()::text,'-',''),1,12))::bit(48)::bigint;
  exit when r<lim;
 end loop;
 return r%n;
end $$;
revoke all on function public.ryvo_secure_below(bigint) from public, anon, authenticated;

-- Take one random copy from a competition's remaining supply (null when empty).
-- Every copy left has the same chance, so rare pieces stay rare, and nothing
-- about earlier picks helps predict the next one.
create or replace function public.ryvo_board_take(competition text) returns int
language plpgsql volatile security definer set search_path='' as $$
declare ticket bigint; cursor_ bigint:=0; s record;
begin
 perform public.ryvo_board_supply_ready(competition);
 perform 1 from public.ryvo_board_supply where competition_id=competition for update;
 select sum(remaining) into ticket from public.ryvo_board_supply where competition_id=competition;
 if coalesce(ticket,0)<1 then return null; end if;
 ticket:=public.ryvo_secure_below(ticket);
 for s in select piece, remaining from public.ryvo_board_supply where competition_id=competition and remaining>0 order by piece loop
  if ticket<cursor_+s.remaining then
   update public.ryvo_board_supply set remaining=remaining-1 where competition_id=competition and piece=s.piece;
   return s.piece;
  end if;
  cursor_:=cursor_+s.remaining;
 end loop;
 return null;
end $$;
revoke all on function public.ryvo_board_take(text) from public, anon, authenticated;

-- Price of a Universal piece in RYVO Credit for one competition (null when entry is free).
create or replace function public.ryvo_universal_credit_price(c jsonb) returns bigint
language sql stable security definer set search_path='' as $$
 select case when coalesce((c->>'fee')::int,0)<=0 then null else
  ceil((c->>'fee')::numeric*10/greatest(1,(c->>'total')::int)*(select universal_multiplier from public.ryvo_competition_settings where id=1))::bigint end
$$;
revoke all on function public.ryvo_universal_credit_price(jsonb) from public, anon, authenticated;

create or replace function public.ryvo_competition_rules() returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('feeOptions',to_jsonb(s.fee_options),'editFeeCredits',s.edit_fee_credits,'proFreeEdits',s.pro_free_edits,
  'freeEntry',true,'minPrizePerWinnerMicro',1000000,'freeExtraDrawCredits',100,
  'customFeeMin',100,'customFeeMax',100000,'universalMultiplier',s.universal_multiplier,'joinCredits',1000,
  'admin',coalesce(public.ryvo_is_admin(auth.uid()),false))
 from public.ryvo_competition_settings s where s.id=1
$$;
revoke all on function public.ryvo_competition_rules() from public;
grant execute on function public.ryvo_competition_rules() to anon,authenticated;


create or replace function public.ryvo_launch_draft(actor uuid, competition text, launch_draft jsonb, official boolean) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare fee int; cap int; win int; total int; prize bigint; art_path text; cover_path text; jc bigint;
begin
 if competition !~ '^custom-[a-f0-9-]{36}$' then raise exception 'Invalid competition.'; end if;
 if exists(select 1 from public.competitions where id=competition) then raise exception 'This competition already exists.'; end if;
 if not official and (select count(*) from public.competitions where creator_id=actor and created_at>now()-interval '1 day')>=5 then
  raise exception 'You can launch up to five competitions a day.'; end if;
 if coalesce(launch_draft->>'fee','') !~ '^\d{1,6}$' or coalesce(launch_draft->>'capacity','') !~ '^\d{1,6}$'
  or coalesce(launch_draft->>'winners','') !~ '^\d{1,6}$' or coalesce(launch_draft->>'total','') !~ '^\d{1,3}$'
  or coalesce(launch_draft->>'prizeMicro','0') !~ '^\d{1,12}$' or coalesce(launch_draft->>'joinCredits','1000') !~ '^\d{1,6}$' then
  raise exception 'Check your player capacity, winner slots, pieces, entry fee and prize.'; end if;
 fee:=(launch_draft->>'fee')::int; cap:=(launch_draft->>'capacity')::int; win:=(launch_draft->>'winners')::int; total:=(launch_draft->>'total')::int;
 prize:=coalesce((launch_draft->>'prizeMicro')::bigint,0);
 art_path:=launch_draft->>'artworkPath'; cover_path:=launch_draft->>'coverPath';
 if length(trim(coalesce(launch_draft->>'title','')))not between 3 and 70
  or length(trim(coalesce(launch_draft->>'description','')))not between 20 and 1200
  or length(trim(coalesce(launch_draft->>'artist','')))not between 2 and 80
  or not (fee=0 or fee between 100 and 100000)
  or total not between 10 and 50 or cap not between 2 and 10000 or win not between 1 and cap
  or art_path !~ ('^'||actor::text||'/[a-f0-9-]{36}\.(jpg|png|webp)$')
  or cover_path !~ ('^'||actor::text||'/[a-f0-9-]{36}\.(jpg|png|webp)$')
 then raise exception 'Check your artwork, title, story, 10–50 pieces, player capacity, winner slots and entry fee ($1 to $1,000, or free).'; end if;
 jc:=case when official and fee=0 then coalesce((launch_draft->>'joinCredits')::bigint,1000) else 0 end;
 if jc>100000 then raise exception 'Give each player up to 100,000 r/.'; end if;
 if prize%10000<>0 then raise exception 'Use whole cents for the prize.'; end if;
 if prize>100000000000 then raise exception 'The prize pool can be up to 100,000 USDC.'; end if;
 if fee=0 and not official and prize<win::bigint*1000000 then
  raise exception 'Free competitions need a prize you sponsor: at least 1 USDC for each of the % winner slots.', win; end if;
 return jsonb_build_object('title',trim(launch_draft->>'title'),'description',trim(launch_draft->>'description'),'artist',trim(launch_draft->>'artist'),
  'fee',fee,'capacity',cap,'winners',win,'creatorShare',10,'total',total,'artworkPath',art_path,'coverPath',cover_path,'prizeMicro',prize,'joinCredits',jc);
end $$;

revoke all on function public.ryvo_launch_draft(uuid,text,jsonb,boolean) from public, anon, authenticated;

-- The competition row a launch creates.

create or replace function public.ryvo_launch_definition(competition text, d jsonb, launch_micro bigint, official boolean) returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object(
  'id',competition,'title',d->>'title','description',d->>'description','artist',d->>'artist','category','Digital Art',
  'theme','art:'||(d->>'artworkPath'),'coverKey',d->>'coverPath','artworkKey',d->>'artworkPath',
  'total',(d->>'total')::int,'owned','[]'::jsonb,'fee',(d->>'fee')::int,'capacity',(d->>'capacity')::int,'joined',0,
  'winners',(d->>'winners')::int,'remaining',(d->>'winners')::int,'days',30,'status','open',
  'prize',round((d->>'fee')::numeric*(d->>'capacity')::int*public.ryvo_winner_share((d->>'capacity')::int,(d->>'winners')::int)/100)
   +floor(coalesce((d->>'prizeMicro')::bigint,0)/10000.0),
  'sponsorMicro',coalesce((d->>'prizeMicro')::bigint,0),'joinCredits',coalesce((d->>'joinCredits')::bigint,0),'official',official,'free',(d->>'fee')::int=0,
  'winnerShare',(public.ryvo_current_economics()->>'winners')::numeric,'creatorShare',10,'economics',public.ryvo_current_economics(),
  'economyVersion',2,'fundedWinnerMicro',0,'launchFeeMicro',launch_micro,'createdAt',now())
$$;

revoke all on function public.ryvo_launch_definition(text,jsonb,bigint,boolean) from public, anon, authenticated;


create or replace function public.ryvo_competition(action text, payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); d jsonb; c public.competitions; cid text:=payload->>'competitionId'; joined int; cap int;
 e record; v_jc bigint; v_mult numeric; refunded bigint:=0; players int:=0; sponsor bigint; v_refund boolean; v_reason text;
begin
 if uid is null then raise exception 'Sign in to continue.'; end if;

 if action='launch' then
  if not public.ryvo_is_admin(uid) then raise exception 'Administrator access required.'; end if;
  d:=public.ryvo_launch_draft(uid,cid,payload->'draft',true);
  insert into public.competitions(id,creator_id,definition,published) values(cid,uid,public.ryvo_launch_definition(cid,d,0,true),true);
  insert into public.ryvo_audit(actor,action,subject) values(uid,'competition:admin-launch',cid);
  return jsonb_build_object('status','paid','competitionId',cid);
 end if;

 if action='join-free' then
  select * into c from public.competitions where id=cid and published for update;
  if not found then raise exception 'This competition is unavailable.'; end if;
  if coalesce((c.definition->>'fee')::int,0)<>0 then raise exception 'This competition has an entry fee.'; end if;
  if c.definition->>'status'<>'open' then raise exception 'Registration for this competition has closed.'; end if;
  if exists(select 1 from public.competition_entries where competition_id=cid and user_id=uid) then
   return jsonb_build_object('status','paid','competitionId',cid,'credits',0); end if;
  joined:=coalesce((c.definition->>'joined')::int,0); cap:=(c.definition->>'capacity')::int;
  if joined>=cap then raise exception 'This competition is full.'; end if;
  -- RYVO's free competitions give every player starting credit for draws and pieces.
  v_jc:=case when coalesce((c.definition->>'official')::boolean,false) then coalesce((c.definition->>'joinCredits')::bigint,0) else 0 end;
  insert into public.competition_entries(competition_id,user_id,payment_id,paid_micro,credits) values(cid,uid,null,0,v_jc);
  insert into public.player_boards(user_id,competition_id,pieces) values(uid,cid,'{}') on conflict do nothing;
  if v_jc>0 then
   insert into public.wallets(user_id,credits) values(uid,v_jc) on conflict(user_id) do update set credits=public.wallets.credits+excluded.credits;
   insert into public.wallet_entries(user_id,label,amount,currency,reference) values(uid,left('Starting credit · '||(c.definition->>'title'),200),v_jc,'RYVO','join-credit:'||cid||':'||uid);
  end if;
  joined:=joined+1;
  update public.competitions set definition=definition||jsonb_build_object('joined',joined)
   ||case when joined>=cap then jsonb_build_object('status','active','startedAt',now(),'endsAt',now()+interval '1 month') else '{}'::jsonb end
  where id=cid;
  return jsonb_build_object('status','paid','competitionId',cid,'credits',v_jc);
 end if;

 if action='settings' then
  if not public.ryvo_is_admin(uid) then raise exception 'Administrator access required.'; end if;
  if coalesce(payload->>'universalMultiplier','') !~ '^\d{1,2}(\.\d{1,2})?$' then raise exception 'Enter a multiplier from 1 to 10.'; end if;
  v_mult:=(payload->>'universalMultiplier')::numeric;
  if v_mult not between 1 and 10 then raise exception 'Enter a multiplier from 1 to 10.'; end if;
  update public.ryvo_competition_settings set universal_multiplier=v_mult,updated_at=now() where id=1;
  insert into public.ryvo_audit(actor,action,subject) values(uid,'competition:settings','universal x'||v_mult);
  return public.ryvo_competition_rules();
 end if;

 if action='delete' then
  if not public.ryvo_is_admin(uid) then raise exception 'Administrator access required.'; end if;
  select * into c from public.competitions where id=cid for update;
  if not found then raise exception 'Competition not found.'; end if;
  if c.definition->>'status'='deleted' then raise exception 'This competition was already deleted.'; end if;
  v_refund:=coalesce((payload->>'refund')::boolean,true);
  v_reason:=nullif(left(trim(coalesce(payload->>'reason','')),200),'');
  -- Entry fees go back to each player's RYVO Wallet, once.
  if v_refund then
   for e in select ce.user_id, ce.paid_micro, coalesce(ce.payment_id::text,ce.user_id::text) as ref from public.competition_entries ce where ce.competition_id=cid and ce.paid_micro>0 loop
    if not exists(select 1 from public.ryvo_usdc_entries where reference='competition-deleted:'||cid||':'||e.ref) then
     perform public.ryvo_wallet_credit(e.user_id,e.paid_micro,'refund','competition-deleted:'||cid||':'||e.ref);
     refunded:=refunded+e.paid_micro; players:=players+1;
    end if;
   end loop;
  end if;
  -- A sponsored prize nobody has won yet goes back to the creator.
  sponsor:=coalesce((c.definition->>'sponsorMicro')::bigint,0);
  if sponsor>0 and not coalesce((c.definition->>'official')::boolean,false)
   and not exists(select 1 from public.ryvo_board_finishers f where f.competition_id=cid and f.winner) then
   perform public.ryvo_wallet_credit(c.creator_id,sponsor,'refund','competition-deleted-prize:'||cid);
  else sponsor:=0; end if;
  update public.ryvo_competition_payments set status='expired' where competition_id=cid and status='pending';
  update public.ryvo_universal_listings set status='cancelled',closed_at=now() where competition_id=cid and status='active';
  update public.competitions set published=false,definition=definition||jsonb_build_object('status','deleted','deletedAt',now(),'deletedBy',uid,
   'deleteReason',v_reason,'previousStatus',c.definition->>'status')
  where id=cid;
  insert into public.ryvo_audit(actor,action,subject) values(uid,'competition:delete',cid||coalesce(' · '||v_reason,''));
  return jsonb_build_object('status','deleted','competitionId',cid,'refundedMicro',refunded,'players',players,'sponsorRefundMicro',sponsor);
 end if;

 raise exception 'Invalid request.';
end $$;

revoke all on function public.ryvo_competition(text,jsonb) from public, anon;
grant execute on function public.ryvo_competition(text,jsonb) to authenticated;


create or replace function public.ryvo_competition_edit(action text, payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); c public.competitions; s public.ryvo_competition_settings;
 v_pro boolean; v_used int; v_credit bigint; v_bal bigint; v_usdc bigint; v_block text; v_edit uuid:=gen_random_uuid();
 v_title text; v_story text; v_fee int; v_cap int; v_win int; v_total int; o_fee int; o_cap int; o_win int;
 v_old_launch bigint; v_new_launch bigint; v_delta bigint; v_share numeric; v_prize numeric; v_changed boolean; v_opts int[]; v_quote jsonb;
 v_official boolean; v_sponsor bigint;
begin
 if uid is null then raise exception 'Sign in to edit your competition.'; end if;
 select * into s from public.ryvo_competition_settings where id=1;

 if action='settings' then
  if not public.ryvo_is_admin(uid) then raise exception 'Administrator access required.'; end if;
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
 v_official:=coalesce((c.definition->>'official')::boolean,false);
 v_sponsor:=coalesce((c.definition->>'sponsorMicro')::bigint,0);

 v_block:=case
  when c.definition->>'status'<>'open' then 'This competition has started, so it can no longer be edited.'
  when coalesce((c.definition->>'joined')::int,0)>0 or exists(select 1 from public.competition_entries e where e.competition_id=c.id)
   then 'A player has already joined, so this competition can no longer be edited.'
  when exists(select 1 from public.ryvo_competition_payments p where p.competition_id=c.id and p.kind='entry' and p.status='pending' and p.created_at>now()-interval '20 minutes')
   or exists(select 1 from public.ryvo_merchant_orders m join public.ryvo_competition_payments p on p.id=m.payment_id
    where p.competition_id=c.id and m.status in ('awaiting_payment','paid','disputed'))
   then 'A player is paying to join right now. Try again in a few minutes.'
  when (select count(*) from public.ryvo_competition_edits x where x.competition_id=c.id)>=10 then 'This competition has reached its limit of 10 edits.'
 end;

 v_pro:=exists(select 1 from public.ryvo_pro_members m where m.user_id=uid and m.starts_at<=now() and m.ends_at>now());
 select count(*) into v_used from public.ryvo_competition_edits x where x.competition_id=c.id and x.pro and x.credits_charged=0;
 v_credit:=case when v_official then 0 when v_pro and v_used<s.pro_free_edits then 0 else s.edit_fee_credits end;

 o_fee:=(c.definition->>'fee')::int; o_cap:=(c.definition->>'capacity')::int; o_win:=(c.definition->>'winners')::int;
 v_total:=(c.definition->>'total')::int;
 v_title:=trim(coalesce(payload->>'title',c.definition->>'title'));
 v_story:=trim(coalesce(payload->>'description',c.definition->>'description'));
 if coalesce(payload->>'fee','0') !~ '^\d{1,6}$' or coalesce(payload->>'capacity','0') !~ '^\d{1,6}$' or coalesce(payload->>'winners','0') !~ '^\d{1,6}$' then
  raise exception 'Enter whole numbers for the entry fee, players and winner slots.'; end if;
 v_fee:=coalesce((payload->>'fee')::int,o_fee); v_cap:=coalesce((payload->>'capacity')::int,o_cap); v_win:=coalesce((payload->>'winners')::int,o_win);
 if length(v_title) not between 3 and 70 then raise exception 'Use a title of 3 to 70 characters.'; end if;
 if length(v_story) not between 20 and 1200 then raise exception 'Use a story of 20 to 1,200 characters.'; end if;
 if not (v_fee=o_fee or v_fee=0 or v_fee between 100 and 100000) then raise exception 'Set an entry fee from $1 to $1,000, or make it free.'; end if;
 if v_cap not between 2 and 10000 then raise exception 'Players must be between 2 and 10,000.'; end if;
 if v_win not between 1 and v_cap then raise exception 'Winner slots must be between 1 and the number of players.'; end if;
 if v_fee=0 and not v_official and v_sponsor<v_win::bigint*1000000 then
  v_block:=coalesce(v_block,format('Free entry needs a sponsored prize of at least 1 USDC per winner slot. This competition has %s USDC for %s slots.',
   to_char(v_sponsor/1e6,'FM999999990.00'),v_win)); end if;

 if v_official then v_old_launch:=0; v_new_launch:=0;
 else
  v_old_launch:=coalesce((c.definition->>'launchFeeMicro')::bigint,public.ryvo_launch_fee_micro(o_cap,o_win,v_total));
  v_new_launch:=public.ryvo_launch_fee_micro(v_cap,v_win,v_total);
 end if;
 v_delta:=v_new_launch-v_old_launch;
 v_changed:=v_title<>c.definition->>'title' or v_story<>c.definition->>'description' or v_fee<>o_fee or v_cap<>o_cap or v_win<>o_win;
 v_share:=coalesce((c.definition->>'winnerShare')::numeric,(public.ryvo_current_economics()->>'winners')::numeric);
 v_prize:=round(v_fee::numeric*v_cap*v_share/100)+floor(v_sponsor/10000.0);
 select credits into v_bal from public.wallets where user_id=uid;
 select available_micro into v_usdc from public.ryvo_usdc_earnings where user_id=uid;

 v_quote:=jsonb_build_object('allowed',v_block is null,'reason',v_block,'pro',v_pro,
  'freeLeft',case when v_pro then greatest(0,s.pro_free_edits-v_used) else 0 end,'proFreeEdits',s.pro_free_edits,
  'creditFee',v_credit,'credits',coalesce(v_bal,0),'walletMicro',coalesce(v_usdc,0),
  'oldLaunchMicro',v_old_launch,'newLaunchMicro',v_new_launch,'deltaMicro',v_delta,'prize',v_prize,
  'changed',v_changed,'feeOptions',to_jsonb(s.fee_options),'official',v_official,'sponsorMicro',v_sponsor);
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
  v_pro and not v_official,v_credit,v_delta);
 update public.competitions set definition=definition||jsonb_build_object('title',v_title,'description',v_story,'fee',v_fee,'capacity',v_cap,
  'winners',v_win,'remaining',v_win,'prize',v_prize,'launchFeeMicro',v_new_launch,'free',v_fee=0,'editedAt',now(),'edits',coalesce((definition->>'edits')::int,0)+1)
 where id=c.id;
 if v_fee<>o_fee then
  update public.ryvo_competition_payments set status='expired' where competition_id=c.id and kind='entry' and status='pending';
 end if;
 insert into public.ryvo_audit(actor,action,subject) values(uid,'competition:edit',c.id);
 return v_quote||jsonb_build_object('status','saved','editId',v_edit,'changed',false,
  'freeLeft',case when v_pro then greatest(0,s.pro_free_edits-v_used-case when v_credit=0 and not v_official then 1 else 0 end) else 0 end,
  'credits',coalesce(v_bal,0)-v_credit);
end $$;

revoke all on function public.ryvo_competition_edit(text,jsonb) from public,anon;
grant execute on function public.ryvo_competition_edit(text,jsonb) to authenticated;


-- A piece that is listed, offered or bought for one board can't be used elsewhere.
create or replace function public.ryvo_piece_busy(piece uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.ryvo_universal_listings where entitlement_id=piece and status='active')
  or exists(select 1 from public.ryvo_piece_offers where entitlement_id=piece and status='pending' and expires_at>now())
  or exists(select 1 from public.ryvo_universal_entitlements where id=piece and competition_id is not null)
$$;
revoke all on function public.ryvo_piece_busy(uuid) from public, anon, authenticated;


create or replace function public.ryvo_universal(action text, payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); e public.ryvo_universal_entitlements; l public.ryvo_universal_listings; c public.competitions; o public.ryvo_piece_offers;
 micro bigint; price bigint; bal bigint; tp public.token_program; v_ids uuid[]; v_to uuid; v_handle text; v_name text;
begin
 if uid is null then raise exception 'Sign in to continue.'; end if;
 perform public.ryvo_board_settle_due();
 update public.ryvo_piece_offers set status='expired',closed_at=now() where status='pending' and expires_at<=now() and (seller_id=uid or recipient_id=uid);

 if action='state' then
  return jsonb_build_object(
   'pieces',coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'source',x.source,'expiresAt',x.expires_at,
      'listingId',(select id from public.ryvo_universal_listings where entitlement_id=x.id and status='active'),
      'offerId',(select id from public.ryvo_piece_offers where entitlement_id=x.id and status='pending'))
      order by x.expires_at) from public.ryvo_universal_entitlements x
     where x.user_id=uid and x.redeemed_at is null and x.expires_at>now() and x.competition_id is null),'[]'),
   'boardPieces',coalesce((select jsonb_agg(jsonb_build_object('competitionId',q.competition_id,'title',q.title,'count',q.n)) from (
     select x.competition_id, k.definition->>'title' as title, count(*) as n from public.ryvo_universal_entitlements x join public.competitions k on k.id=x.competition_id
     where x.user_id=uid and x.redeemed_at is null and x.expires_at>now() group by x.competition_id, k.definition->>'title') q),'[]'),
   'tokenBatch',10,
   'tokenRate',public.ryvo_universal_token_rate(),
   'tokenMicro',coalesce((select token_micro from public.wallets where user_id=uid),0),
   'credits',coalesce((select credits from public.wallets where user_id=uid),0),
   'fromBoards',coalesce((select jsonb_agg(jsonb_build_object('competitionId',s.competition_id,'title',k.definition->>'title','uniquePieces',s.unique_pieces,'universal',s.universal_issued,'at',s.created_at) order by s.created_at desc)
     from public.ryvo_board_settlements s join public.competitions k on k.id=s.competition_id where s.user_id=uid and s.created_at>now()-interval '30 days'),'[]'),
   'competitions',coalesce((select jsonb_agg(jsonb_build_object('id',k.id,'title',k.definition->>'title'))
     from public.competitions k join public.competition_entries ce on ce.competition_id=k.id and ce.user_id=uid
     where k.definition->>'status' in ('open','active') and k.published),'[]'),
   'offersIn',coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'price',x.price_credits,'note',x.note,'expiresAt',x.expires_at,'createdAt',x.created_at,
      'from',coalesce(u.raw_user_meta_data->>'username','player')) order by x.created_at desc)
     from public.ryvo_piece_offers x join auth.users u on u.id=x.seller_id where x.recipient_id=uid and x.status='pending'),'[]'),
   'offersOut',coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'price',x.price_credits,'note',x.note,'expiresAt',x.expires_at,'createdAt',x.created_at,
      'to',coalesce(u.raw_user_meta_data->>'username','player'),'pieceId',x.entitlement_id) order by x.created_at desc)
     from public.ryvo_piece_offers x join auth.users u on u.id=x.recipient_id where x.seller_id=uid and x.status='pending'),'[]'));
 end if;

 if action='market' then
  return coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'price',x.price_credits,'mine',x.seller_id=uid,'listedAt',x.created_at) order by x.price_credits)
   from public.ryvo_universal_listings x where x.competition_id=payload->>'competitionId' and x.status='active'),'[]');
 end if;

 if action='to-token' then
  select * into tp from public.token_program where id=1 for update;
  select array_agg(q.id) into v_ids from (
   select x.id from public.ryvo_universal_entitlements x
   where x.user_id=uid and x.redeemed_at is null and x.expires_at>now() and not public.ryvo_piece_busy(x.id)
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
  if public.ryvo_piece_busy(e.id) then raise exception 'This piece is already listed or offered to a player.'; end if;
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
  insert into public.wallets(user_id,credits) values(l.seller_id,l.price_credits) on conflict(user_id) do update set credits=public.wallets.credits+excluded.credits;
  insert into public.wallet_entries(user_id,label,amount,currency,reference) values(l.seller_id,'Universal piece · sold',l.price_credits,'RYVO','universal-sale:'||l.id);
  update public.ryvo_universal_entitlements set redeemed_at=now(),redeemed_for='sold' where id=e.id;
  insert into public.ryvo_universal_entitlements(user_id,source,source_reference,issued_at,expires_at) values(uid,'purchase','purchase:'||l.id,e.issued_at,e.expires_at);
  update public.ryvo_universal_listings set status='sold',buyer_id=uid,closed_at=now() where id=l.id;
  return jsonb_build_object('status','sold','sellerCredits',l.price_credits);
 end if;

 -- Send a piece straight to one player, at a price.
 if action='offer' then
  select * into e from public.ryvo_universal_entitlements where id=(payload->>'id')::uuid and user_id=uid for update;
  if not found or e.redeemed_at is not null or e.expires_at<=now() then raise exception 'This Universal piece is no longer available.'; end if;
  if public.ryvo_piece_busy(e.id) then raise exception 'This piece is already listed or offered to a player.'; end if;
  v_handle:=lower(trim(ltrim(trim(coalesce(payload->>'to','')),'@')));
  if v_handle !~ '^[a-z0-9_.]{2,30}$' then raise exception 'Enter the player''s username.'; end if;
  select u.id into v_to from auth.users u where lower(u.raw_user_meta_data->>'username')=v_handle order by u.created_at limit 1;
  if v_to is null then raise exception 'No player uses the username @%.', v_handle; end if;
  if v_to=uid then raise exception 'You can''t send a piece to yourself.'; end if;
  if coalesce(payload->>'price','') !~ '^\d{1,7}$' then raise exception 'Set a price from 100 to 1,000,000 r/.'; end if;
  price:=(payload->>'price')::bigint;
  if price not between 100 and 1000000 then raise exception 'Set a price from 100 to 1,000,000 r/.'; end if;
  if (select count(*) from public.ryvo_piece_offers where seller_id=uid and status='pending')>=20 then
   raise exception 'You have 20 offers waiting. Cancel one or wait for an answer.'; end if;
  insert into public.ryvo_piece_offers(seller_id,recipient_id,entitlement_id,price_credits,note,expires_at)
  values(uid,v_to,e.id,price,nullif(left(trim(coalesce(payload->>'note','')),120),''),least(e.expires_at,now()+interval '7 days')) returning * into o;
  insert into public.ryvo_audit(actor,action,subject) values(uid,'piece:offer',o.id::text);
  return jsonb_build_object('status','offered','offerId',o.id,'to',v_handle,'price',price,'expiresAt',o.expires_at);
 end if;

 if action='cancel-offer' then
  update public.ryvo_piece_offers set status='cancelled',closed_at=now() where id=(payload->>'offerId')::uuid and seller_id=uid and status='pending';
  if not found then raise exception 'This offer is no longer open.'; end if;
  return jsonb_build_object('status','cancelled');
 end if;

 if action='decline-offer' then
  update public.ryvo_piece_offers set status='declined',closed_at=now() where id=(payload->>'offerId')::uuid and recipient_id=uid and status='pending';
  if not found then raise exception 'This offer is no longer open.'; end if;
  return jsonb_build_object('status','declined');
 end if;

 if action='accept-offer' then
  select * into o from public.ryvo_piece_offers where id=(payload->>'offerId')::uuid and recipient_id=uid for update;
  if not found or o.status<>'pending' then raise exception 'This offer is no longer open.'; end if;
  if payload ? 'expectedPrice' and (payload->>'expectedPrice')::bigint<>o.price_credits then raise exception 'The price of this offer changed.'; end if;
  select * into e from public.ryvo_universal_entitlements where id=o.entitlement_id for update;
  if e.user_id<>o.seller_id or e.redeemed_at is not null or e.expires_at<=now() then
   update public.ryvo_piece_offers set status='expired',closed_at=now() where id=o.id;
   raise exception 'This piece is no longer available.'; end if;
  select w.credits into bal from public.wallets w where w.user_id=uid for update;
  if coalesce(bal,0)<o.price_credits then
   raise exception 'This piece costs % r/. You have % r/.', to_char(o.price_credits,'FM999,999,999'), to_char(coalesce(bal,0),'FM999,999,999,990'); end if;
  select coalesce(raw_user_meta_data->>'username','player') into v_name from auth.users where id=o.seller_id;
  update public.wallets w set credits=w.credits-o.price_credits where w.user_id=uid;
  insert into public.wallet_entries(user_id,label,amount,currency,reference) values(uid,left('Universal piece · from @'||v_name,200),-o.price_credits,'RYVO','offer-buy:'||o.id);
  insert into public.wallets(user_id,credits) values(o.seller_id,o.price_credits) on conflict(user_id) do update set credits=public.wallets.credits+excluded.credits;
  select coalesce(raw_user_meta_data->>'username','player') into v_name from auth.users where id=uid;
  insert into public.wallet_entries(user_id,label,amount,currency,reference) values(o.seller_id,left('Universal piece · to @'||v_name,200),o.price_credits,'RYVO','offer-sale:'||o.id);
  update public.ryvo_universal_entitlements set redeemed_at=now(),redeemed_for='sold' where id=e.id;
  insert into public.ryvo_universal_entitlements(user_id,source,source_reference,issued_at,expires_at) values(uid,'purchase','offer:'||o.id,e.issued_at,e.expires_at);
  update public.ryvo_piece_offers set status='accepted',closed_at=now() where id=o.id;
  return jsonb_build_object('status','accepted','price',o.price_credits);
 end if;

 raise exception 'Invalid request.';
end $$;
revoke all on function public.ryvo_universal(text,jsonb) from public, anon, authenticated;
grant execute on function public.ryvo_universal(text,jsonb) to authenticated;

create or replace function public.ryvo_board(action text, payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); cid text:=payload->>'competitionId'; c public.competitions; total int; fee int; entry bigint;
 live boolean; ended boolean; joined boolean; draws int; v_price bigint; v_pieces int[]; ticket bigint; cursor_ bigint; picked int; s record;
 v_credits bigint; e public.ryvo_universal_entitlements; slot int; finish jsonb; title text; v_uprice bigint; v_missing int; v_held int; v_ref text; v_paid bigint;
begin
 perform public.ryvo_board_settle(cid);
 select * into c from public.competitions where id=cid and published;
 if not found then raise exception 'This competition is unavailable.'; end if;
 total:=(c.definition->>'total')::int; fee:=(c.definition->>'fee')::int; entry:=fee::bigint*10; title:=c.definition->>'title';
 ended:=c.definition->>'status'='ended' or (c.definition ? 'endsAt' and (c.definition->>'endsAt')::timestamptz<now());
 live:=c.definition->>'status'='active' and not ended;
 joined:=uid is not null and exists(select 1 from public.competition_entries where competition_id=cid and user_id=uid);
 draws:=coalesce((select count(*) from public.ryvo_board_draws where competition_id=cid and user_id=uid and source='draw'),0);
 v_uprice:=public.ryvo_universal_credit_price(c.definition);
 v_price:=case when fee=0 then case when draws<total then 0 else 100 end
  else floor(entry::numeric/total)+case when draws%total<entry%total then 1 else 0 end end;

 if action='state' then
  select b.pieces into v_pieces from public.player_boards b where b.competition_id=cid and b.user_id=uid;
  return jsonb_build_object(
   'joined',joined,'live',live,'ended',ended,'status',case when ended then 'ended' else c.definition->>'status' end,
   'endsAt',c.definition->>'endsAt','pieces',to_jsonb(coalesce(v_pieces,'{}'::int[])),'draws',draws,'price',v_price,
   'free',fee=0,'freeDrawsLeft',case when fee=0 then greatest(0,total-draws) else 0 end,'universalPrice',v_uprice,
   'sealed',coalesce((select count(*) from public.ryvo_universal_entitlements x where x.user_id=uid and x.competition_id=cid and x.redeemed_at is null and x.expires_at>now()),0),
   'credits',coalesce((select w.credits from public.wallets w where w.user_id=uid),0),
   'remaining',coalesce((select sum(remaining) from public.ryvo_board_supply where competition_id=cid),(c.definition->>'capacity')::bigint*total),
   'universal',coalesce((select count(*) from public.ryvo_universal_entitlements x where x.user_id=uid and x.redeemed_at is null and x.expires_at>now() and not public.ryvo_piece_busy(x.id)),0),
   'finish',(select jsonb_build_object('place',f.place,'winner',f.winner,'completedAt',f.completed_at) from public.ryvo_board_finishers f where f.competition_id=cid and f.user_id=uid),
   'settlement',(select jsonb_build_object('uniquePieces',x.unique_pieces,'universal',x.universal_issued) from public.ryvo_board_settlements x where x.competition_id=cid and x.user_id=uid),
   'leaders',coalesce((select jsonb_agg(row_to_json(l) order by l.place nulls last, l.unique_pieces desc, l.updated) from (
     select coalesce(u.raw_user_meta_data->>'username','Player') as name, b.user_id=uid as you,
      (select count(distinct p) from unnest(b.pieces) p where p between 0 and total-1) as unique_pieces,
      f.place, f.winner, coalesce(f.completed_at,(select max(d.created_at) from public.ryvo_board_draws d where d.competition_id=cid and d.user_id=b.user_id)) as updated
     from public.player_boards b join auth.users u on u.id=b.user_id
     left join public.ryvo_board_finishers f on f.competition_id=cid and f.user_id=b.user_id
     where b.competition_id=cid order by f.place nulls last, unique_pieces desc limit 20) l),'[]'));
 end if;

 if uid is null then raise exception 'Sign in to continue.'; end if;
 if not joined then raise exception 'Join this competition to play its board.'; end if;
 if ended then raise exception 'This competition has ended.'; end if;
 if coalesce(payload->>'requestId','') !~ '^[A-Za-z0-9-]{8,64}$' then raise exception 'Invalid request.'; end if;

 -- RYVO Credit → a sealed Universal piece for this board, priced by the registration fee.
 -- Which piece it becomes is only decided when it's unlocked.
 if action='buy-universal' then
  v_ref:='credit:'||uid::text||':'||(payload->>'requestId');
  if exists(select 1 from public.ryvo_universal_entitlements where source_reference=v_ref) then return jsonb_build_object('status','bought','repeat',true); end if;
  if v_uprice is null then raise exception 'Free competitions don’t sell Universal pieces.'; end if;
  if c.definition->>'status' not in ('open','active') then raise exception 'This competition isn’t selling pieces now.'; end if;
  if exists(select 1 from public.ryvo_board_finishers f where f.competition_id=cid and f.user_id=uid) then raise exception 'Your board is already complete.'; end if;
  if payload ? 'expectedPrice' and (payload->>'expectedPrice')::bigint<>v_uprice then raise exception 'The price changed to % r/. Review it and try again.', v_uprice; end if;
  select count(distinct p) into v_missing from public.player_boards b, unnest(b.pieces) p where b.competition_id=cid and b.user_id=uid and p between 0 and total-1;
  v_missing:=total-coalesce(v_missing,0);
  select count(*) into v_held from public.ryvo_universal_entitlements x where x.user_id=uid and x.competition_id=cid and x.redeemed_at is null and x.expires_at>now();
  if v_held>=v_missing then raise exception 'You already hold % sealed pieces for your % missing slots. Unlock them first.', v_held, v_missing; end if;
  select w.credits into v_credits from public.wallets w where w.user_id=uid for update;
  if coalesce(v_credits,0)<v_uprice then raise exception 'A Universal piece here costs % r/. You have % r/.', v_uprice, coalesce(v_credits,0); end if;
  update public.wallets set credits=credits-v_uprice where user_id=uid;
  insert into public.wallet_entries(user_id,label,amount,currency,reference) values(uid,left('Universal piece · '||title,200),-v_uprice,'RYVO',v_ref);
  insert into public.ryvo_universal_entitlements(user_id,source,source_reference,issued_at,expires_at,competition_id) values(uid,'credit',v_ref,now(),now()+interval '720 hours',cid);
  return jsonb_build_object('status','bought','price',v_uprice);
 end if;

 if not live then raise exception 'Draws open when every place is filled.'; end if;
 select d.piece into picked from public.ryvo_board_draws d where d.request_id=uid::text||':'||(payload->>'requestId');
 if found then return jsonb_build_object('piece',picked,'repeat',true); end if;

 if action='draw' then
  select w.credits into v_credits from public.wallets w where w.user_id=uid for update;
  if coalesce(v_credits,0)<v_price then raise exception 'You need % r/ for this draw. You have % r/.', v_price, coalesce(v_credits,0); end if;
  picked:=public.ryvo_board_take(cid);
  if picked is null then raise exception 'Every piece in this competition has been drawn.'; end if;
  if v_price>0 then
   insert into public.wallets(user_id,credits) values(uid,0) on conflict(user_id) do nothing;
   update public.wallets set credits=credits-v_price where user_id=uid;
  end if;
  update public.player_boards set pieces=array_append(pieces,picked) where competition_id=cid and user_id=uid;
  insert into public.ryvo_board_draws(competition_id,user_id,piece,price,request_id) values(cid,uid,picked,v_price,uid::text||':'||(payload->>'requestId'));
  if v_price>0 then
   insert into public.wallet_entries(user_id,label,amount,currency,reference) values(uid,'Piece draw #'||lpad((picked+1)::text,2,'0')||' · '||title,-v_price,'RYVO','draw:'||uid::text||':'||(payload->>'requestId'));
  end if;
  finish:=public.ryvo_board_check_finish(cid,uid);
  return jsonb_build_object('piece',picked,'price',v_price,'finish',finish);
 end if;

 -- Unlock a sealed piece: a random copy from what's left, picked right now.
 if action='unlock' then
  select * into e from public.ryvo_universal_entitlements x where x.user_id=uid and x.competition_id=cid and x.redeemed_at is null and x.expires_at>now()
   order by x.issued_at limit 1 for update;
  if not found then raise exception 'You have no sealed pieces for this board.'; end if;
  picked:=public.ryvo_board_take(cid);
  if picked is null then
   -- Nothing left to unlock: the RYVO Credit goes back.
   select -amount::bigint into v_paid from public.wallet_entries where reference=e.source_reference;
   update public.ryvo_universal_entitlements set redeemed_at=now(), redeemed_for='refund' where id=e.id;
   if coalesce(v_paid,0)>0 then
    update public.wallets set credits=credits+v_paid where user_id=uid;
    insert into public.wallet_entries(user_id,label,amount,currency,reference) values(uid,left('Universal piece refund · '||title,200),v_paid,'RYVO','refund:'||e.source_reference);
   end if;
   return jsonb_build_object('status','refunded','credits',coalesce(v_paid,0));
  end if;
  update public.ryvo_universal_entitlements set redeemed_at=now(), redeemed_for='board' where id=e.id;
  update public.player_boards set pieces=array_append(pieces,picked) where competition_id=cid and user_id=uid;
  insert into public.ryvo_board_draws(competition_id,user_id,piece,price,source,request_id) values(cid,uid,picked,0,'unlock',uid::text||':'||(payload->>'requestId'));
  finish:=public.ryvo_board_check_finish(cid,uid);
  return jsonb_build_object('piece',picked,'finish',finish);
 end if;

 if action='use-universal' then
  slot:=(payload->>'piece')::int;
  if slot is null or slot<0 or slot>=total then raise exception 'Choose a missing piece.'; end if;
  if exists(select 1 from public.player_boards b where b.competition_id=cid and b.user_id=uid and slot=any(b.pieces)) then raise exception 'You already have that piece. Choose a missing one.'; end if;
  select * into e from public.ryvo_universal_entitlements x where x.user_id=uid and x.redeemed_at is null and x.expires_at>now()
   and not public.ryvo_piece_busy(x.id)
   order by x.expires_at limit 1 for update;
  if not found then raise exception 'You have no Universal piece available.'; end if;
  update public.ryvo_universal_entitlements set redeemed_at=now(), redeemed_for='board' where id=e.id;
  update public.player_boards set pieces=array_append(pieces,slot) where competition_id=cid and user_id=uid;
  insert into public.ryvo_board_draws(competition_id,user_id,piece,price,source,request_id) values(cid,uid,slot,0,'universal',uid::text||':'||(payload->>'requestId'));
  finish:=public.ryvo_board_check_finish(cid,uid);
  return jsonb_build_object('piece',slot,'finish',finish);
 end if;
 raise exception 'Invalid request.';
end $$;
revoke all on function public.ryvo_board(text,jsonb) from public, anon, authenticated;
grant execute on function public.ryvo_board(text,jsonb) to authenticated;

commit;
