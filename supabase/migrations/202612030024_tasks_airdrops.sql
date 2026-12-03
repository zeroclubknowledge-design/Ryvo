-- Run in Supabase SQL Editor after 202612030023_competition_slugs.sql.
-- Tasks and RYVO Credit airdrops.
--
--  Tasks     the admin lists simple tasks (follow RYVO on X, repost the pinned
--            post, ...) with a RYVO Credit reward. A player does the task, then
--            sends their X username (and optionally a link) as a claim.
--  Review    admins see waiting claims (a count on the admin Tasks section),
--            check X, and approve or reject. Approving releases the reward to
--            the player's RYVO Credit, once per task per player.
--  Airdrop   admins can also send RYVO Credit straight to any player by
--            username or email, with a note the player sees in their history.
-- Every credit has a unique wallet entry reference, so nothing is paid twice.
-- Safe to run again.
begin;
do $$ begin
 if to_regclass('public.ryvo_staff') is null or to_regclass('public.wallet_entries') is null then
  raise exception 'Run the earlier migrations in this Supabase project first.';
 end if;
end $$;

create table if not exists public.ryvo_tasks(
 id uuid primary key default gen_random_uuid(),
 title text not null check(length(title) between 3 and 80),
 description text not null default '' check(length(description)<=400),
 action_label text not null default 'Open on X' check(length(action_label) between 2 and 30),
 action_url text check(action_url is null or action_url ~ '^https://'),
 reward_credits bigint not null check(reward_credits between 1 and 1000000),
 active boolean not null default false,
 sort int not null default 0,
 created_at timestamptz not null default now()
);
create table if not exists public.ryvo_task_claims(
 id uuid primary key default gen_random_uuid(),
 task_id uuid not null references public.ryvo_tasks(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 x_username text not null check(x_username ~ '^[a-z0-9_]{1,15}$'),
 proof_url text check(proof_url is null or proof_url ~ '^https://'),
 status text not null default 'pending' check(status in ('pending','approved','rejected')),
 reward_credits bigint not null,
 note text,
 created_at timestamptz not null default now(),
 reviewed_at timestamptz,
 reviewed_by uuid references auth.users(id),
 unique(task_id,user_id)
);
create index if not exists ryvo_task_claims_queue on public.ryvo_task_claims(status, created_at);
create table if not exists public.ryvo_airdrops(
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete cascade,
 credits bigint not null check(credits between 1 and 10000000),
 note text not null check(length(note) between 1 and 120),
 created_by uuid not null references auth.users(id),
 created_at timestamptz not null default now()
);
alter table public.ryvo_tasks enable row level security;
alter table public.ryvo_task_claims enable row level security;
alter table public.ryvo_airdrops enable row level security;
revoke all on public.ryvo_tasks, public.ryvo_task_claims, public.ryvo_airdrops from anon, authenticated;

-- The two launch tasks, off until the admin adds the links and switches them on.
insert into public.ryvo_tasks(title,description,action_label,reward_credits,sort)
select 'Follow RYVO on X','Follow the RYVO account on X so you never miss a new competition.','Follow on X',500,1
where not exists(select 1 from public.ryvo_tasks where title='Follow RYVO on X');
insert into public.ryvo_tasks(title,description,action_label,reward_credits,sort)
select 'Repost the pinned post','Repost the pinned post on RYVO''s X profile to help the battle reach more players.','Open the post',500,2
where not exists(select 1 from public.ryvo_tasks where title='Repost the pinned post');

-- Adds RYVO Credit with a history line. The reference makes it pay once.
create or replace function public.ryvo_grant_credits(target uuid, amount bigint, label text, ref text) returns void
language plpgsql security definer set search_path='' as $$
begin
 insert into public.wallet_entries(user_id,label,amount,currency,reference) values(target,left(label,200),amount,'RYVO',ref);
 insert into public.wallets(user_id,credits) values(target,amount)
  on conflict(user_id) do update set credits=public.wallets.credits+excluded.credits;
end $$;
revoke all on function public.ryvo_grant_credits(uuid,bigint,text,text) from public, anon, authenticated;

create or replace function public.ryvo_tasks(action text, payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 uid uuid:=auth.uid();
 t public.ryvo_tasks; cl public.ryvo_task_claims;
 handle text:=lower(regexp_replace(trim(coalesce(payload->>'xUsername','')),'^@',''));
 proof text:=nullif(trim(coalesce(payload->>'proofUrl','')),'');
 who uuid; amount bigint; v_note text; drop_id uuid;
begin
 -- Anyone: the live tasks; signed in, with your claims.
 if action='list' then
  return jsonb_build_object('tasks',coalesce((select jsonb_agg(jsonb_build_object('id',k.id,'title',k.title,'description',k.description,
    'actionLabel',k.action_label,'actionUrl',k.action_url,'reward',k.reward_credits,
    'claim',(select jsonb_build_object('status',c.status,'note',c.note,'xUsername',c.x_username,'reward',c.reward_credits)
             from public.ryvo_task_claims c where c.task_id=k.id and c.user_id=uid)) order by k.sort, k.created_at)
   from public.ryvo_tasks k where k.active and k.action_url is not null),'[]'::jsonb),
   'xUsername',(select c.x_username from public.ryvo_task_claims c where c.user_id=uid order by c.created_at desc limit 1));
 end if;

 if uid is null then raise exception 'Sign in to do tasks.'; end if;

 -- A player says they've done a task.
 if action='claim' then
  select * into t from public.ryvo_tasks where id=nullif(payload->>'taskId','')::uuid and active and action_url is not null;
  if t.id is null then raise exception 'This task isn''t available right now.'; end if;
  if handle !~ '^[a-z0-9_]{1,15}$' then raise exception 'Enter your X username: letters, numbers or _ (up to 15).'; end if;
  if proof is not null and proof !~ '^https://' then raise exception 'Paste a full link that starts with https://'; end if;
  select * into cl from public.ryvo_task_claims where task_id=t.id and user_id=uid for update;
  if cl.status='approved' then raise exception 'You''ve already been rewarded for this task.'; end if;
  if cl.status='pending' then raise exception 'This task is already waiting for review.'; end if;
  insert into public.ryvo_task_claims(task_id,user_id,x_username,proof_url,reward_credits) values(t.id,uid,handle,proof,t.reward_credits)
  on conflict(task_id,user_id) do update set x_username=excluded.x_username,proof_url=excluded.proof_url,reward_credits=excluded.reward_credits,
   status='pending',note=null,created_at=now(),reviewed_at=null,reviewed_by=null;
  return public.ryvo_tasks('list');
 end if;

 if not exists(select 1 from public.ryvo_staff where user_id=uid and role='admin') then raise exception 'Administrator access required.'; end if;

 if action='admin' then
  return jsonb_build_object(
   'pending',(select count(*) from public.ryvo_task_claims where status='pending'),
   'tasks',coalesce((select jsonb_agg(jsonb_build_object('id',k.id,'title',k.title,'description',k.description,'actionLabel',k.action_label,
     'actionUrl',k.action_url,'reward',k.reward_credits,'active',k.active,'sort',k.sort,
     'done',(select count(*) from public.ryvo_task_claims c where c.task_id=k.id and c.status='approved')) order by k.sort,k.created_at)
    from public.ryvo_tasks k),'[]'::jsonb),
   'claims',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'task',k.title,'xUsername',c.x_username,'proofUrl',c.proof_url,'reward',c.reward_credits,
     'status',c.status,'note',c.note,'createdAt',c.created_at,'ryvoUsername',u.raw_user_meta_data->>'username','email',u.email) order by c.created_at)
    from public.ryvo_task_claims c join public.ryvo_tasks k on k.id=c.task_id join auth.users u on u.id=c.user_id
    where c.status='pending' or c.reviewed_at>now()-interval '3 days'),'[]'::jsonb),
   'airdrops',coalesce((select jsonb_agg(x order by x->>'createdAt' desc) from (select jsonb_build_object('id',a.id,'credits',a.credits,'note',a.note,'createdAt',a.created_at,
     'ryvoUsername',u.raw_user_meta_data->>'username','email',u.email) x
    from public.ryvo_airdrops a join auth.users u on u.id=a.user_id order by a.created_at desc limit 20) d),'[]'::jsonb));
 end if;

 -- The number waiting, for the admin's badge.
 if action='queue' then
  return jsonb_build_object('pending',(select count(*) from public.ryvo_task_claims where status='pending'));
 end if;

 if action='save-task' then
  if nullif(payload->>'id','') is null then
   insert into public.ryvo_tasks(title,description,action_label,action_url,reward_credits,active,sort)
   values(trim(payload->>'title'),coalesce(trim(payload->>'description'),''),coalesce(nullif(trim(payload->>'actionLabel'),''),'Open on X'),
    nullif(trim(coalesce(payload->>'actionUrl','')),''),(payload->>'reward')::bigint,coalesce((payload->>'active')::boolean,false),
    coalesce((payload->>'sort')::int,(select coalesce(max(sort),0)+1 from public.ryvo_tasks)));
  else
   update public.ryvo_tasks set title=trim(payload->>'title'),description=coalesce(trim(payload->>'description'),''),
    action_label=coalesce(nullif(trim(payload->>'actionLabel'),''),'Open on X'),action_url=nullif(trim(coalesce(payload->>'actionUrl','')),''),
    reward_credits=(payload->>'reward')::bigint,active=coalesce((payload->>'active')::boolean,active)
   where id=(payload->>'id')::uuid;
   if not found then raise exception 'Task not found.'; end if;
  end if;
  if coalesce((payload->>'active')::boolean,false) and nullif(trim(coalesce(payload->>'actionUrl','')),'') is null then
   raise exception 'Add the X link before switching the task on.';
  end if;
  insert into public.ryvo_audit(actor,action,subject) values(uid,'task:save',coalesce(payload->>'id','new'));
  return public.ryvo_tasks('admin');
 end if;

 if action='review' then
  select * into cl from public.ryvo_task_claims where id=nullif(payload->>'claimId','')::uuid for update;
  if cl.id is null then raise exception 'Claim not found.'; end if;
  if cl.status<>'pending' then raise exception 'This claim has already been reviewed.'; end if;
  v_note:=nullif(left(trim(coalesce(payload->>'note','')),200),'');
  if payload->>'decision'='approve' then
   select * into t from public.ryvo_tasks where id=cl.task_id;
   perform public.ryvo_grant_credits(cl.user_id,cl.reward_credits,'Task reward · '||t.title,'task:'||cl.id);
   update public.ryvo_task_claims set status='approved',note=v_note,reviewed_at=now(),reviewed_by=uid where id=cl.id;
  elsif payload->>'decision'='reject' then
   update public.ryvo_task_claims set status='rejected',note=v_note,reviewed_at=now(),reviewed_by=uid where id=cl.id;
  else raise exception 'Unknown decision.'; end if;
  insert into public.ryvo_audit(actor,action,subject) values(uid,'task:'||(payload->>'decision'),cl.id::text);
  return public.ryvo_tasks('admin');
 end if;

 -- Send RYVO Credit straight to a player.
 if action='airdrop' then
  amount:=(payload->>'credits')::bigint;
  if amount is null or amount<1 or amount>10000000 then raise exception 'Enter 1 to 10,000,000 RYVO Credit.'; end if;
  v_note:=left(trim(coalesce(payload->>'note','')),120);
  if length(v_note)<1 then raise exception 'Add a short note the player will see.'; end if;
  select u.id into who from auth.users u
   where lower(u.raw_user_meta_data->>'username')=lower(regexp_replace(trim(coalesce(payload->>'recipient','')),'^@',''))
      or lower(u.email)=lower(trim(coalesce(payload->>'recipient','')))
   order by u.created_at limit 1;
  if who is null then raise exception 'No player has that username or email.'; end if;
  insert into public.ryvo_airdrops(user_id,credits,note,created_by) values(who,amount,v_note,uid) returning id into drop_id;
  perform public.ryvo_grant_credits(who,amount,'Airdrop · '||v_note,'airdrop:'||drop_id);
  insert into public.ryvo_audit(actor,action,subject) values(uid,'airdrop',drop_id::text);
  return public.ryvo_tasks('admin');
 end if;

 raise exception 'Unknown action.';
end $$;
revoke all on function public.ryvo_tasks(text,jsonb) from public;
grant execute on function public.ryvo_tasks(text,jsonb) to anon, authenticated;
commit;
