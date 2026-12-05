-- Run in Supabase SQL Editor after 202612040027_auto_tasks_piece_trading.sql.
-- Competition edits after players join: the title, story and artwork can still change
-- (the artwork until the draws start). The entry fee, players and winner slots stay
-- locked once anyone has joined, so everyone plays by the rules they signed up for.
begin;

create or replace function public.ryvo_competition_edit(action text, payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); c public.competitions; s public.ryvo_competition_settings;
 v_pro boolean; v_used int; v_credit bigint; v_bal bigint; v_usdc bigint; v_block text; v_edit uuid:=gen_random_uuid();
 v_title text; v_story text; v_fee int; v_cap int; v_win int; v_total int; o_fee int; o_cap int; o_win int;
 v_old_launch bigint; v_new_launch bigint; v_delta bigint; v_share numeric; v_prize numeric; v_changed boolean; v_opts int[]; v_quote jsonb;
 v_official boolean; v_sponsor bigint;
 v_locked boolean; v_rules boolean; v_art text; v_cover text; o_art text; o_cover text; v_art_changed boolean;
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
  when c.definition->>'status' not in ('open','active') then 'This competition has ended, so it can no longer be edited.'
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
 -- Once a player has joined (or the draws have started), the rules are locked; the title, story
 -- and artwork can still change. The artwork is locked too once the draws start.
 v_locked:=c.definition->>'status'<>'open' or coalesce((c.definition->>'joined')::int,0)>0
  or exists(select 1 from public.competition_entries e where e.competition_id=c.id);
 v_rules:=v_fee<>o_fee or v_cap<>o_cap or v_win<>o_win;
 o_art:=c.definition->>'artworkKey'; o_cover:=coalesce(c.definition->>'coverKey',o_art);
 v_art:=coalesce(nullif(payload->>'artworkPath',''),o_art); v_cover:=coalesce(nullif(payload->>'coverPath',''),case when v_art is distinct from o_art then v_art else o_cover end);
 if v_art is distinct from o_art and v_art !~ ('^'||uid::text||'/[a-f0-9-]{36}\.(jpg|png|webp)$') then raise exception 'Upload the artwork again.'; end if;
 if v_cover is distinct from o_cover and v_cover is distinct from v_art and v_cover !~ ('^'||uid::text||'/[a-f0-9-]{36}\.(jpg|png|webp)$') then raise exception 'Upload the cover again.'; end if;
 v_art_changed:=v_art is distinct from o_art or v_cover is distinct from o_cover;
 if v_locked and v_rules then
  v_block:=coalesce(v_block,'Players have joined, so the entry fee, players and winner slots are locked. You can still change the title, story and artwork.');
 elsif v_rules and (exists(select 1 from public.ryvo_competition_payments p where p.competition_id=c.id and p.kind='entry' and p.status='pending' and p.created_at>now()-interval '20 minutes')
   or exists(select 1 from public.ryvo_merchant_orders m join public.ryvo_competition_payments p on p.id=m.payment_id
    where p.competition_id=c.id and m.status in ('awaiting_payment','paid','disputed'))) then
  v_block:=coalesce(v_block,'A player is paying to join right now. Try again in a few minutes.');
 end if;
 if v_art_changed and c.definition->>'status'<>'open' then
  v_block:=coalesce(v_block,'The draws have started, so the artwork is locked. You can still change the title and story.'); end if;
 if length(v_title) not between 3 and 70 then raise exception 'Use a title of 3 to 70 characters.'; end if;
 if length(v_story) not between 20 and 1200 then raise exception 'Use a story of 20 to 1,200 characters.'; end if;
 if not (v_fee=o_fee or v_fee=0 or v_fee between 100 and 100000) then raise exception 'Set an entry fee from $1 to $1,000, or make it free.'; end if;
 if v_cap not between 2 and 10000 then raise exception 'Players must be between 2 and 10,000.'; end if;
 if v_win not between 1 and v_cap then raise exception 'Winner slots must be between 1 and the number of players.'; end if;
 if v_rules and v_fee=0 and not v_official and v_sponsor<v_win::bigint*1000000 then
  v_block:=coalesce(v_block,format('Free entry needs a sponsored prize of at least 1 USDC per winner slot. This competition has %s USDC for %s slots.',
   to_char(v_sponsor/1e6,'FM999999990.00'),v_win)); end if;

 if v_official then v_old_launch:=0; v_new_launch:=0;
 else
  v_old_launch:=coalesce((c.definition->>'launchFeeMicro')::bigint,public.ryvo_launch_fee_micro(o_cap,o_win,v_total));
  v_new_launch:=public.ryvo_launch_fee_micro(v_cap,v_win,v_total);
 end if;
 v_delta:=v_new_launch-v_old_launch;
 v_changed:=v_title<>c.definition->>'title' or v_story<>c.definition->>'description' or v_rules or v_art_changed;
 v_share:=coalesce((c.definition->>'winnerShare')::numeric,(public.ryvo_current_economics()->>'winners')::numeric);
 -- A locked competition keeps its prize pool (it grows as players pay); only rule changes reprice it.
 v_prize:=case when v_locked then (c.definition->>'prize')::numeric else round(v_fee::numeric*v_cap*v_share/100)+floor(v_sponsor/10000.0) end;
 select credits into v_bal from public.wallets where user_id=uid;
 select available_micro into v_usdc from public.ryvo_usdc_earnings where user_id=uid;

 v_quote:=jsonb_build_object('allowed',v_block is null,'reason',v_block,'pro',v_pro,
  'freeLeft',case when v_pro then greatest(0,s.pro_free_edits-v_used) else 0 end,'proFreeEdits',s.pro_free_edits,
  'creditFee',v_credit,'credits',coalesce(v_bal,0),'walletMicro',coalesce(v_usdc,0),
  'oldLaunchMicro',v_old_launch,'newLaunchMicro',v_new_launch,'deltaMicro',v_delta,'prize',v_prize,
  'changed',v_changed,'feeOptions',to_jsonb(s.fee_options),'official',v_official,'sponsorMicro',v_sponsor,
  'locked',v_locked,'artLocked',c.definition->>'status'<>'open');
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
  jsonb_build_object('title',c.definition->>'title','description',c.definition->>'description','fee',o_fee,'capacity',o_cap,'winners',o_win,'artwork',o_art,'cover',o_cover),
  jsonb_build_object('title',v_title,'description',v_story,'fee',v_fee,'capacity',v_cap,'winners',v_win,'artwork',v_art,'cover',v_cover),
  v_pro and not v_official,v_credit,v_delta);
 if v_locked then
  update public.competitions set definition=definition||jsonb_build_object('title',v_title,'description',v_story,'editedAt',now(),'edits',coalesce((definition->>'edits')::int,0)+1)
   ||case when v_art_changed then jsonb_build_object('theme','art:'||v_art,'artworkKey',v_art,'coverKey',v_cover) else '{}'::jsonb end
  where id=c.id;
 else
  update public.competitions set definition=definition||jsonb_build_object('title',v_title,'description',v_story,'fee',v_fee,'capacity',v_cap,
   'winners',v_win,'remaining',v_win,'prize',v_prize,'launchFeeMicro',v_new_launch,'free',v_fee=0,'editedAt',now(),'edits',coalesce((definition->>'edits')::int,0)+1)
   ||case when v_art_changed then jsonb_build_object('theme','art:'||v_art,'artworkKey',v_art,'coverKey',v_cover) else '{}'::jsonb end
  where id=c.id;
 end if;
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

commit;
