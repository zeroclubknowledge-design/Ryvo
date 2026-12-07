-- Run after 202612070030_public_player_stats.sql in Supabase SQL Editor.
-- Automatically pay ACTIVE referral tasks using their configured amount/target.
-- Includes eligible missed rewards; preserves already paid claims and USDC commissions.
begin;

create or replace function public.ryvo_task_progress(k public.ryvo_tasks, player uuid) returns int
language sql stable security definer set search_path='' as $$
 select (case k.kind
  when 'refer' then (select count(*) from public.ryvo_referrals r where r.referrer_id=player
    and exists(select 1 from public.competition_entries e where e.user_id=r.referred_id and e.created_at>=k.created_at))
  when 'join' then (select count(*) from public.competition_entries e where e.user_id=player and e.created_at>=k.created_at)
  when 'draw' then (select count(*) from public.ryvo_board_draws d where d.user_id=player and d.created_at>=k.created_at and d.source in ('draw','unlock'))
  when 'complete' then (select count(*) from public.ryvo_board_finishers f where f.user_id=player and f.completed_at>=k.created_at)
  else 0 end)::int
$$;
revoke all on function public.ryvo_task_progress(public.ryvo_tasks,uuid) from public,anon,authenticated;

create or replace function public.ryvo_pay_referral_tasks(player uuid) returns void
language plpgsql security definer set search_path='' as $$
declare t public.ryvo_tasks; claim_id uuid;
begin
 if player is null then return; end if;
 for t in select * from public.ryvo_tasks where active and kind='refer' order by id loop
  if public.ryvo_task_progress(t,player)<t.target then continue; end if;
  -- This unique claim also arbitrates races with the old manual Claim action.
  insert into public.ryvo_task_claims(task_id,user_id,reward_credits,status,reviewed_at)
   values(t.id,player,t.reward_credits,'approved',now())
   on conflict(task_id,user_id) do update set status='approved',reward_credits=excluded.reward_credits,
    note=null,reviewed_at=now(),reviewed_by=null
   where public.ryvo_task_claims.status<>'approved'
   returning id into claim_id;
  if claim_id is not null then
   perform public.ryvo_grant_credits(player,t.reward_credits,'Task reward · '||t.title,'task:'||claim_id);
  end if;
 end loop;
end $$;
revoke all on function public.ryvo_pay_referral_tasks(uuid) from public,anon,authenticated;

create or replace function public.ryvo_referral_task_event() returns trigger
language plpgsql security definer set search_path='' as $$
declare referrer uuid;
begin
 if tg_table_name='competition_entries' then
  select referrer_id into referrer from public.ryvo_referrals where referred_id=new.user_id;
 else referrer:=new.referrer_id;
 end if;
 perform public.ryvo_pay_referral_tasks(referrer);
 return new;
end $$;
revoke all on function public.ryvo_referral_task_event() from public,anon,authenticated;
drop trigger if exists ryvo_auto_referral_entry on public.competition_entries;
create trigger ryvo_auto_referral_entry after insert on public.competition_entries for each row execute function public.ryvo_referral_task_event();
drop trigger if exists ryvo_auto_referral_link on public.ryvo_referrals;
create trigger ryvo_auto_referral_link after insert on public.ryvo_referrals for each row execute function public.ryvo_referral_task_event();

-- Keep existing social/manual tasks, admin review and credit airdrops intact.
do $$ begin
 if to_regprocedure('public.ryvo_tasks_before_auto_referrals(text,jsonb)') is null then
  alter function public.ryvo_tasks(text,jsonb) rename to ryvo_tasks_before_auto_referrals;
 end if;
end $$;
revoke all on function public.ryvo_tasks_before_auto_referrals(text,jsonb) from public,anon,authenticated;
create or replace function public.ryvo_tasks(action text,payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 if action='list' and auth.uid() is not null then perform public.ryvo_pay_referral_tasks(auth.uid()); end if;
 return public.ryvo_tasks_before_auto_referrals(action,payload);
end $$;
revoke all on function public.ryvo_tasks(text,jsonb) from public,anon,authenticated;
grant execute on function public.ryvo_tasks(text,jsonb) to anon,authenticated;

create or replace function public.ryvo_referral_task_enabled() returns trigger
language plpgsql security definer set search_path='' as $$
declare player uuid;
begin
 if new.active and new.kind='refer' then
  for player in select distinct r.referrer_id from public.ryvo_referrals r
    where exists(select 1 from public.competition_entries e where e.user_id=r.referred_id and e.created_at>=new.created_at)
    order by r.referrer_id loop
   perform public.ryvo_pay_referral_tasks(player);
  end loop;
 end if;
 return new;
end $$;
revoke all on function public.ryvo_referral_task_enabled() from public,anon,authenticated;
drop trigger if exists ryvo_auto_referral_enabled on public.ryvo_tasks;
create trigger ryvo_auto_referral_enabled after insert or update of active,kind,target,reward_credits on public.ryvo_tasks
 for each row execute function public.ryvo_referral_task_enabled();

-- Repair existing eligible unpaid tasks. Safe to rerun: approved claims never pay twice.
do $$ declare player uuid; begin
 for player in select distinct referrer_id from public.ryvo_referrals order by referrer_id loop
  perform public.ryvo_pay_referral_tasks(player);
 end loop;
end $$;
commit;
