-- Run after 202612070031_automatic_referral_tasks.sql in Supabase SQL Editor.
-- Each distinct referred player counts once after a confirmed competition join,
-- including joins BEFORE the task was created. Target N pays once per N friends.
-- Credits already paid by the former one-time task count as the first reward.
begin;
create table if not exists public.ryvo_referral_task_rewards(
 task_id uuid not null references public.ryvo_tasks(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 milestone bigint not null check(milestone>0),
 credits bigint not null check(credits>0),
 legacy boolean not null default false,
 created_at timestamptz not null default now(),
 primary key(task_id,user_id,milestone)
);
alter table public.ryvo_referral_task_rewards enable row level security;
revoke all on public.ryvo_referral_task_rewards from public,anon,authenticated;

create or replace function public.ryvo_task_progress(k public.ryvo_tasks, player uuid) returns int
language sql stable security definer set search_path='' as $$
 select (case k.kind
  when 'refer' then (select count(*) from public.ryvo_referrals r where r.referrer_id=player
    and exists(select 1 from public.competition_entries e where e.user_id=r.referred_id))
  when 'join' then (select count(*) from public.competition_entries e where e.user_id=player and e.created_at>=k.created_at)
  when 'draw' then (select count(*) from public.ryvo_board_draws d where d.user_id=player and d.created_at>=k.created_at and d.source in ('draw','unlock'))
  when 'complete' then (select count(*) from public.ryvo_board_finishers f where f.user_id=player and f.completed_at>=k.created_at)
  else 0 end)::int
$$;
revoke all on function public.ryvo_task_progress(public.ryvo_tasks,uuid) from public,anon,authenticated;

create or replace function public.ryvo_pay_referral_tasks(player uuid) returns void
language plpgsql security definer set search_path='' as $$
declare t public.ryvo_tasks; old_claim public.ryvo_task_claims; rounds bigint; n bigint; inserted bigint; total_paid bigint;
begin
 if player is null then return; end if;
 -- Serialize each player's catch-up, entry events and task-page refreshes.
 perform 1 from public.wallets where user_id=player for update;
 for t in select * from public.ryvo_tasks where active and kind='refer' order by id loop
  rounds:=public.ryvo_task_progress(t,player)/t.target;
  select * into old_claim from public.ryvo_task_claims where task_id=t.id and user_id=player for update;
  if old_claim.status='approved' and exists(select 1 from public.wallet_entries where reference='task:'||old_claim.id) then
   insert into public.ryvo_referral_task_rewards(task_id,user_id,milestone,credits,legacy)
    values(t.id,player,1,old_claim.reward_credits,true) on conflict do nothing;
  end if;
  if rounds>0 then
   for n in 1..rounds loop
    insert into public.ryvo_referral_task_rewards(task_id,user_id,milestone,credits)
     values(t.id,player,n,t.reward_credits) on conflict do nothing returning milestone into inserted;
    if inserted is not null then
     perform public.ryvo_grant_credits(player,t.reward_credits,'Task reward · '||t.title,
      'referral-task:'||t.id||':'||player||':'||n);
    end if;
   end loop;
  end if;
  select coalesce(sum(credits),0) into total_paid from public.ryvo_referral_task_rewards where task_id=t.id and user_id=player;
  if total_paid>0 then
   insert into public.ryvo_task_claims(task_id,user_id,reward_credits,status,reviewed_at)
    values(t.id,player,total_paid,'approved',now())
    on conflict(task_id,user_id) do update set reward_credits=excluded.reward_credits,status='approved',note=null,reviewed_at=now(),reviewed_by=null;
  end if;
 end loop;
end $$;
revoke all on function public.ryvo_pay_referral_tasks(uuid) from public,anon,authenticated;

create or replace function public.ryvo_tasks(action text,payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb; uid uuid:=auth.uid(); ref_task public.ryvo_tasks; done int;
begin
 if action='claim' and exists(select 1 from public.ryvo_tasks where id=nullif(payload->>'taskId','')::uuid and kind='refer') then
  if uid is null then raise exception 'Sign in to do tasks.'; end if;
  select * into ref_task from public.ryvo_tasks where id=(payload->>'taskId')::uuid and active;
  if not found then raise exception 'This task isn''t available right now.'; end if;
  done:=public.ryvo_task_progress(ref_task,uid);
  if done<ref_task.target then raise exception 'Finish the task first: % of % done.',done,ref_task.target; end if;
  perform public.ryvo_pay_referral_tasks(uid);
  return public.ryvo_tasks('list');
 end if;
 if action='list' and uid is not null then perform public.ryvo_pay_referral_tasks(uid); end if;
 result:=public.ryvo_tasks_before_auto_referrals(action,payload);
 if action='list' then
  result:=jsonb_set(result,'{tasks}',coalesce((select jsonb_agg(
    case when item->>'kind'='refer' then item||jsonb_build_object('repeatable',true,
     'qualifying',case when uid is null then 0 else public.ryvo_task_progress(t,uid) end,
     'rewarded',(select count(*) from public.ryvo_referral_task_rewards where task_id=t.id and user_id=uid),
     'earned',(select coalesce(sum(credits),0) from public.ryvo_referral_task_rewards where task_id=t.id and user_id=uid))
    else item end order by ord)
   from jsonb_array_elements(result->'tasks') with ordinality as x(item,ord)
   join public.ryvo_tasks t on t.id=(item->>'id')::uuid),'[]'::jsonb));
 end if;
 return result;
end $$;
revoke all on function public.ryvo_tasks(text,jsonb) from public,anon,authenticated;
grant execute on function public.ryvo_tasks(text,jsonb) to anon,authenticated;

-- Supersede the older activation trigger's date cutoff as well.
create or replace function public.ryvo_referral_task_enabled() returns trigger
language plpgsql security definer set search_path='' as $$
declare player uuid;
begin
 if new.active and new.kind='refer' then
  for player in select distinct r.referrer_id from public.ryvo_referrals r
   where exists(select 1 from public.competition_entries e where e.user_id=r.referred_id)
   order by r.referrer_id loop perform public.ryvo_pay_referral_tasks(player); end loop;
 end if;
 return new;
end $$;
revoke all on function public.ryvo_referral_task_enabled() from public,anon,authenticated;

do $$ declare player uuid; begin
 for player in select distinct referrer_id from public.ryvo_referrals order by referrer_id loop
  perform public.ryvo_pay_referral_tasks(player);
 end loop;
end $$;
commit;
