-- Run in Supabase SQL Editor after 202612150045_free_entry_tasks.sql.
-- Entry tasks: players send proof, a RYVO admin lets them in.
--
--  Submit      a player does the competition's X tasks and sends:
--                follow / like   their X username (one per player)
--                repost / reply  the link to their repost (quote post) or
--                                reply, posted from that same X account
--              The request waits as 'pending'. Admins are notified.
--  Review      an admin opens each link and checks the account on X.
--              Approve: the player is entered into the competition and told.
--              Send back: needs a note; the player fixes it and resubmits.
--  Rules       one X account per competition; the old instant join is off;
--              no free entry to a competition with tasks without an approved
--              request (players who already joined under migration 45 keep
--              their place).
-- Safe to run again.
begin;
do $$ begin
 if to_regprocedure('public.ryvo_entry_tasks_clean(jsonb)') is null then
  raise exception 'Run 202612150045_free_entry_tasks.sql in this Supabase project first.';
 end if;
end $$;

create table if not exists public.ryvo_entry_claims(
 competition_id text not null references public.competitions(id),
 user_id uuid not null references auth.users(id),
 x_username text not null check(x_username ~ '^[a-z0-9_]{1,15}$'),
 proofs jsonb not null default '{}'::jsonb,
 status text not null default 'pending' check(status in ('pending','approved','rejected')),
 note text,
 version int not null default 1,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 reviewed_at timestamptz,
 reviewed_by uuid,
 primary key(competition_id,user_id)
);
create unique index if not exists ryvo_entry_claims_x on public.ryvo_entry_claims(competition_id,x_username) where status<>'rejected';
create index if not exists ryvo_entry_claims_pending on public.ryvo_entry_claims(updated_at) where status='pending';
alter table public.ryvo_entry_claims enable row level security;
revoke all on public.ryvo_entry_claims from anon, authenticated;

-- Check a player's proof against the task list: a link to their own post for
-- every repost and reply task. Returns {taskId: link}.
create or replace function public.ryvo_entry_proofs_clean(tasks jsonb, handle text, proofs jsonb) returns jsonb
language plpgsql immutable set search_path='' as $$
declare t jsonb; u text; v_out jsonb:='{}'::jsonb; i int:=0;
begin
 for t in select value from jsonb_array_elements(coalesce(tasks,'[]'::jsonb)) loop
  i:=i+1;
  continue when t->>'kind' not in ('repost','reply');
  u:=trim(coalesce(proofs->>(t->>'id'),''));
  if u='' then raise exception 'Task %: paste the link to your %.', i, case when t->>'kind'='repost' then 'repost' else 'reply' end; end if;
  u:=regexp_replace(u,'^(https?://)?(www\.|mobile\.)?(x|twitter)\.com/','https://x.com/','i');
  u:=regexp_replace(regexp_replace(u,'[?#].*$',''),'/+$','');
  u:=regexp_replace(u,'/(photo|video)/[0-9]+$','');
  if u !~ '^https://x\.com/[A-Za-z0-9_]{1,15}/status/[0-9]{1,25}$' then
   raise exception 'Task %: paste a link to a post on X, like https://x.com/%/status/123.', i, handle; end if;
  if lower(split_part(u,'/',4))<>handle then
   raise exception 'Task %: the link must be a post from @%, the account you entered.', i, handle; end if;
  if lower(u)=lower(t->>'url') then raise exception 'Task %: paste the link to your own %, not the original post.', i, t->>'kind'; end if;
  if exists(select 1 from jsonb_each_text(v_out) e where lower(e.value)=lower(u)) then
   raise exception 'Task %: each link must be a different post.', i; end if;
  v_out:=v_out||jsonb_build_object(t->>'id',u);
 end loop;
 return v_out;
end $$;
revoke all on function public.ryvo_entry_proofs_clean(jsonb,text,jsonb) from public, anon, authenticated;

-- Enter a player into a free competition (same rules as ryvo_competition 'join-free').
create or replace function public.ryvo_entry_join(p_uid uuid, cid text) returns void
language plpgsql security definer set search_path='' as $$
declare c public.competitions; joined int; cap int; v_jc bigint;
begin
 select * into c from public.competitions where id=cid and published for update;
 if not found then raise exception 'This competition is unavailable.'; end if;
 if coalesce((c.definition->>'fee')::int,0)<>0 then raise exception 'This competition has an entry fee.'; end if;
 if exists(select 1 from public.competition_entries where competition_id=cid and user_id=p_uid) then return; end if;
 if c.definition->>'status'<>'open' then raise exception 'Registration for this competition has closed.'; end if;
 joined:=coalesce((c.definition->>'joined')::int,0); cap:=(c.definition->>'capacity')::int;
 if joined>=cap then raise exception 'This competition is full. Send this player back with a note.'; end if;
 v_jc:=case when coalesce((c.definition->>'official')::boolean,false) then coalesce((c.definition->>'joinCredits')::bigint,0) else 0 end;
 insert into public.competition_entries(competition_id,user_id,payment_id,paid_micro,credits) values(cid,p_uid,null,0,v_jc);
 insert into public.player_boards(user_id,competition_id,pieces) values(p_uid,cid,'{}') on conflict do nothing;
 if v_jc>0 then
  insert into public.wallets(user_id,credits) values(p_uid,v_jc) on conflict(user_id) do update set credits=public.wallets.credits+excluded.credits;
  insert into public.wallet_entries(user_id,label,amount,currency,reference) values(p_uid,left('Starting credit · '||(c.definition->>'title'),200),v_jc,'RYVO','join-credit:'||cid||':'||p_uid);
 end if;
 joined:=joined+1;
 update public.competitions set definition=definition||jsonb_build_object('joined',joined)
  ||case when joined>=cap then jsonb_build_object('status','active','startedAt',now(),'endsAt',now()+interval '1 month') else '{}'::jsonb end
 where id=cid;
end $$;
revoke all on function public.ryvo_entry_join(uuid,text) from public, anon, authenticated;

-- No free entry without an approved request (or a place taken under migration 45).
create or replace function public.ryvo_entry_tasks_guard() returns trigger
language plpgsql security definer set search_path='' as $$
declare d jsonb;
begin
 select definition into d from public.competitions where id=new.competition_id;
 if coalesce((d->>'fee')::int,0)=0 and public.ryvo_task_count(d)>0 then
  if coalesce(d->>'tasksStatus','')<>'approved' then
   raise exception 'RYVO is checking this competition’s tasks. You can join as soon as they’re approved.'; end if;
  if not exists(select 1 from public.ryvo_entry_claims x where x.competition_id=new.competition_id and x.user_id=new.user_id and x.status='approved')
   and not exists(select 1 from public.ryvo_entry_task_done x where x.competition_id=new.competition_id and x.user_id=new.user_id) then
   raise exception 'Do this competition’s X tasks and send them for review to join.'; end if;
 end if;
 return new;
end $$;
revoke all on function public.ryvo_entry_tasks_guard() from public, anon, authenticated;

create or replace function public.ryvo_entry_tasks(action text, payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); cid text:=payload->>'competitionId'; c public.competitions; v_tasks jsonb; v_handle text;
 v_admin boolean; v_note text; v_status text; v_proofs jsonb; v_claim public.ryvo_entry_claims; v_player uuid;
begin
 if uid is null then raise exception 'Sign in to continue.' using errcode='42501'; end if;
 v_admin:=coalesce(public.ryvo_is_admin(uid),false);

 if action='join' then
  raise exception 'Do the X tasks, then send your username and links for review.';
 end if;

 -- A player sends their X username and links. RYVO checks them before they're in.
 if action='submit' then
  select * into c from public.competitions where id=cid and published;
  if not found then raise exception 'This competition is unavailable.'; end if;
  if coalesce((c.definition->>'fee')::int,0)<>0 or public.ryvo_task_count(c.definition)=0 then raise exception 'This competition has no entry tasks.'; end if;
  if exists(select 1 from public.competition_entries where competition_id=cid and user_id=uid) then raise exception 'You’ve already joined this competition.'; end if;
  if coalesce(c.definition->>'tasksStatus','')<>'approved' then
   raise exception 'RYVO is checking this competition’s tasks. You can join as soon as they’re approved.'; end if;
  if c.definition->>'status'<>'open' or coalesce((c.definition->>'joined')::int,0)>=(c.definition->>'capacity')::int then
   raise exception 'Registration for this competition has closed.'; end if;
  v_handle:=lower(regexp_replace(trim(coalesce(payload->>'xHandle','')),'^@',''));
  if v_handle !~ '^[a-z0-9_]{1,15}$' then raise exception 'Enter your X username, like @ryvoplayer.'; end if;
  v_proofs:=public.ryvo_entry_proofs_clean(c.definition->'entryTasks',v_handle,
   case when jsonb_typeof(payload->'proofs')='object' then payload->'proofs' else '{}'::jsonb end);
  select * into v_claim from public.ryvo_entry_claims where competition_id=cid and user_id=uid for update;
  if found and v_claim.status='approved' then raise exception 'You’ve already been approved for this competition.'; end if;
  begin
   if found then
    update public.ryvo_entry_claims set x_username=v_handle,proofs=v_proofs,status='pending',note=null,version=version+1,updated_at=now(),
     reviewed_at=null,reviewed_by=null where competition_id=cid and user_id=uid returning * into v_claim;
   else
    insert into public.ryvo_entry_claims(competition_id,user_id,x_username,proofs) values(cid,uid,v_handle,v_proofs) returning * into v_claim;
   end if;
  exception when unique_violation then
   raise exception '@% has already been used for this competition. Use your own X account.', v_handle;
  end;
  perform public.ryvo_notify_admins('Entry tasks to check',
   left('@'||v_handle||' sent their X tasks for '||coalesce(c.definition->>'title','a free competition')||'. Check them to let them in.',500),
   '/admin/tasks','entry-claim:'||cid||':'||uid||':'||v_claim.version);
  insert into public.ryvo_audit(actor,action,subject) values(uid,'competition:tasks-submit',cid||' · @'||v_handle);
  return jsonb_build_object('status','pending','xHandle',v_handle,'proofs',v_proofs);
 end if;

 -- A player's request: where it stands.
 if action='mine' then
  select * into v_claim from public.ryvo_entry_claims where competition_id=cid and user_id=uid;
  if found then return jsonb_build_object('status',v_claim.status,'xHandle',v_claim.x_username,'proofs',v_claim.proofs,'note',v_claim.note,'updatedAt',v_claim.updated_at); end if;
  return jsonb_build_object('status',null,'xHandle',(select x_username from public.ryvo_entry_task_done where competition_id=cid and user_id=uid));
 end if;

 -- The creator (or an admin) replaces the task list while nobody has joined or applied.
 if action='update' then
  select * into c from public.competitions where id=cid for update;
  if not found or (c.creator_id is distinct from uid and not v_admin) then raise exception 'You can only change tasks on competitions you created.'; end if;
  if coalesce((c.definition->>'fee')::int,0)<>0 then raise exception 'Entry tasks are only for free competitions.'; end if;
  if c.definition->>'status'<>'open' or coalesce((c.definition->>'joined')::int,0)>0
   or exists(select 1 from public.competition_entries e where e.competition_id=cid)
   or exists(select 1 from public.ryvo_entry_claims e where e.competition_id=cid) then
   raise exception 'Players have already sent their tasks, so the tasks can no longer change.'; end if;
  v_tasks:=public.ryvo_entry_tasks_clean(payload->'tasks');
  v_status:=case when jsonb_array_length(v_tasks)=0 then null when v_admin then 'approved' else 'pending' end;
  update public.competitions set definition=(definition-'tasksNote'-'tasksReviewedAt')||jsonb_build_object('entryTasks',v_tasks,'tasksStatus',v_status,
   'tasksVersion',coalesce((definition->>'tasksVersion')::int,0)+1) where id=cid;
  insert into public.ryvo_audit(actor,action,subject) values(uid,'competition:tasks-update',cid||' · '||jsonb_array_length(v_tasks)||' tasks');
  return jsonb_build_object('status',v_status,'entryTasks',v_tasks);
 end if;

 if not v_admin then raise exception 'Administrator access required.'; end if;

 if action='count' then
  return jsonb_build_object(
   'lists',(select count(*) from public.competitions k where k.published and k.definition->>'tasksStatus'='pending'),
   'claims',(select count(*) from public.ryvo_entry_claims x where x.status='pending'),
   'pending',(select count(*) from public.competitions k where k.published and k.definition->>'tasksStatus'='pending')
    +(select count(*) from public.ryvo_entry_claims x where x.status='pending'));
 end if;

 if action='queue' then
  return jsonb_build_object(
   'pending',coalesce((select jsonb_agg(jsonb_build_object('id',k.id,'title',k.definition->>'title','theme',k.definition->>'theme',
     'creator',coalesce(u.raw_user_meta_data->>'username',u.email,'creator'),'official',coalesce((k.definition->>'official')::boolean,false),
     'capacity',(k.definition->>'capacity')::int,'tasks',k.definition->'entryTasks','submittedAt',k.created_at,'version',k.definition->>'tasksVersion')
     order by k.created_at) from public.competitions k left join auth.users u on u.id=k.creator_id
     where k.published and k.definition->>'tasksStatus'='pending'),'[]'),
   'claims',coalesce((select jsonb_agg(q.r order by q.at) from (
     select jsonb_build_object('competitionId',x.competition_id,'userId',x.user_id,'title',k.definition->>'title','theme',k.definition->>'theme',
      'player',coalesce(u.raw_user_meta_data->>'username','player'),'xHandle',x.x_username,'proofs',x.proofs,'tasks',k.definition->'entryTasks',
      'version',x.version,'submittedAt',x.updated_at,'resubmitted',x.version>1,
      'placesLeft',greatest(0,(k.definition->>'capacity')::int-coalesce((k.definition->>'joined')::int,0))) as r, x.updated_at as at
     from public.ryvo_entry_claims x join public.competitions k on k.id=x.competition_id left join auth.users u on u.id=x.user_id
     where x.status='pending' order by x.updated_at limit 100) q),'[]'),
   'recent',coalesce((select jsonb_agg(q.r order by q.at desc) from (
     select jsonb_build_object('id',k.id,'title',k.definition->>'title','status',k.definition->>'tasksStatus','note',k.definition->>'tasksNote',
      'reviewedAt',k.definition->>'tasksReviewedAt','tasks',public.ryvo_task_count(k.definition),
      'players',(select count(*) from public.ryvo_entry_claims x where x.competition_id=k.id and x.status='approved')
       +(select count(*) from public.ryvo_entry_task_done x where x.competition_id=k.id)) as r, (k.definition->>'tasksReviewedAt')::timestamptz as at
     from public.competitions k where k.published and k.definition ? 'tasksReviewedAt' order by (k.definition->>'tasksReviewedAt')::timestamptz desc limit 12) q),'[]'),
   'recentClaims',coalesce((select jsonb_agg(q.r order by q.at desc) from (
     select jsonb_build_object('competitionId',x.competition_id,'title',k.definition->>'title','xHandle',x.x_username,'status',x.status,
      'note',x.note,'reviewedAt',x.reviewed_at) as r, x.reviewed_at as at
     from public.ryvo_entry_claims x join public.competitions k on k.id=x.competition_id
     where x.reviewed_at is not null order by x.reviewed_at desc limit 12) q),'[]'));
 end if;

 -- A creator's task list.
 if action='review' then
  select * into c from public.competitions where id=cid for update;
  if not found then raise exception 'Competition not found.'; end if;
  if c.definition->>'tasksStatus' is distinct from 'pending' then raise exception 'These tasks were already reviewed.'; end if;
  if payload ? 'version' and payload->>'version' is distinct from c.definition->>'tasksVersion' then
   raise exception 'The creator changed these tasks. Check the new list.'; end if;
  v_note:=nullif(left(trim(coalesce(payload->>'note','')),200),'');
  if payload->>'decision'='approve' then
   update public.competitions set definition=(definition-'tasksNote')||jsonb_build_object('tasksStatus','approved','tasksReviewedAt',now(),'tasksReviewedBy',uid) where id=cid;
   perform public.ryvo_notify(c.creator_id,'round','Your entry tasks are approved',
    left('Players can now do your X tasks and send them to join '||coalesce(c.definition->>'title','your competition')||'.',500),
    '/collection/'||cid,'entry-tasks-approved:'||cid||':'||coalesce(c.definition->>'tasksVersion','1'));
  elsif payload->>'decision'='reject' then
   if v_note is null then raise exception 'Tell the creator what to change.'; end if;
   update public.competitions set definition=definition||jsonb_build_object('tasksStatus','rejected','tasksNote',v_note,'tasksReviewedAt',now(),'tasksReviewedBy',uid) where id=cid;
   perform public.ryvo_notify(c.creator_id,'round','Your entry tasks need a change',
    left(coalesce(c.definition->>'title','Your competition')||': '||v_note||' Update the tasks from Create to resubmit.',500),
    '/create','entry-tasks-rejected:'||cid||':'||coalesce(c.definition->>'tasksVersion','1'));
  else raise exception 'Choose approve or reject.'; end if;
  insert into public.ryvo_audit(actor,action,subject) values(uid,'competition:tasks-'||(payload->>'decision'),cid||coalesce(' · '||v_note,''));
  return jsonb_build_object('status',case when payload->>'decision'='approve' then 'approved' else 'rejected' end);
 end if;

 -- A player's proof: approve enters them into the competition.
 if action='review-claim' then
  if coalesce(payload->>'userId','') !~ '^[0-9a-f-]{36}$' then raise exception 'Choose a player.'; end if;
  v_player:=(payload->>'userId')::uuid;
  select * into v_claim from public.ryvo_entry_claims where competition_id=cid and user_id=v_player for update;
  if not found then raise exception 'Request not found.'; end if;
  if v_claim.status<>'pending' then raise exception 'This request was already reviewed.'; end if;
  if payload ? 'version' and payload->>'version' is distinct from v_claim.version::text then
   raise exception 'The player changed their links. Check the new ones.'; end if;
  select * into c from public.competitions where id=cid;
  v_note:=nullif(left(trim(coalesce(payload->>'note','')),200),'');
  if payload->>'decision'='approve' then
   update public.ryvo_entry_claims set status='approved',note=null,reviewed_at=now(),reviewed_by=uid where competition_id=cid and user_id=v_player;
   perform public.ryvo_entry_join(v_player,cid);
   perform public.ryvo_notify(v_player,'round','You’re in',
    left('Your X tasks for '||coalesce(c.definition->>'title','the competition')||' are approved. Your board is ready.',500),
    '/collection/'||cid,'entry-claim-approved:'||cid||':'||v_player);
  elsif payload->>'decision'='reject' then
   if v_note is null then raise exception 'Tell the player what to fix.'; end if;
   update public.ryvo_entry_claims set status='rejected',note=v_note,reviewed_at=now(),reviewed_by=uid where competition_id=cid and user_id=v_player;
   perform public.ryvo_notify(v_player,'round','Your entry tasks need a fix',
    left(coalesce(c.definition->>'title','Competition')||': '||v_note||' Fix it and send your tasks again.',500),
    '/collection/'||cid,'entry-claim-rejected:'||cid||':'||v_player||':'||v_claim.version);
  else raise exception 'Choose approve or reject.'; end if;
  insert into public.ryvo_audit(actor,action,subject) values(uid,'competition:claim-'||(payload->>'decision'),cid||' · @'||v_claim.x_username||coalesce(' · '||v_note,''));
  return jsonb_build_object('status',case when payload->>'decision'='approve' then 'approved' else 'rejected' end);
 end if;

 raise exception 'Invalid request.';
end $$;
revoke all on function public.ryvo_entry_tasks(text,jsonb) from public, anon;
grant execute on function public.ryvo_entry_tasks(text,jsonb) to authenticated;

commit;
