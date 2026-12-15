-- Run in Supabase SQL Editor after 202612150044_scarce_supply_multi_artwork.sql.
-- Entry tasks for free competitions.
--
--  Set up      when a creator or a RYVO admin launches a FREE competition, they
--              can add up to 5 X tasks players must do to join: follow an
--              account, or like, repost or reply to a post. Optional.
--  Review      a creator's tasks are checked by a RYVO admin before anyone can
--              join (status 'pending'). Approve opens the competition; reject
--              sends the creator a note, and they can fix and resubmit the
--              tasks while nobody has joined. An admin's own tasks are approved
--              at launch. Admins are notified of every task list to check.
--  Join        a player opens each task on X, then submits their X username.
--              They are approved into the competition at once. One X account
--              can join a competition only once.
--  Guard       no free entry is recorded for a competition with entry tasks
--              unless they're approved and the player has completed them.
-- definition.entryTasks  [{id,kind,url,handle,label}]   (normalised x.com links)
-- definition.tasksStatus 'pending' | 'approved' | 'rejected' (null = no tasks)
-- Safe to run again.
begin;
do $$ begin
 if to_regprocedure('public.ryvo_art_pieces(jsonb)') is null then
  raise exception 'Run 202612150044_scarce_supply_multi_artwork.sql in this Supabase project first.';
 end if;
 if to_regprocedure('public.ryvo_notify(uuid,text,text,text,text,text)') is null then
  raise exception 'Run 202612080037_round_end_notices.sql in this Supabase project first.';
 end if;
end $$;

create table if not exists public.ryvo_entry_task_done(
 competition_id text not null references public.competitions(id),
 user_id uuid not null references auth.users(id),
 x_username text not null check(x_username ~ '^[a-z0-9_]{1,15}$'),
 tasks jsonb not null,
 created_at timestamptz not null default now(),
 primary key(competition_id,user_id),
 unique(competition_id,x_username)
);
alter table public.ryvo_entry_task_done enable row level security;
revoke all on public.ryvo_entry_task_done from anon, authenticated;

-- How many entry tasks a competition has.
create or replace function public.ryvo_task_count(d jsonb) returns int
language sql immutable set search_path='' as $$
 select case when jsonb_typeof(d->'entryTasks')='array' then jsonb_array_length(d->'entryTasks') else 0 end $$;

-- Check and normalise a task list: up to 5 X tasks, links rewritten to x.com.
create or replace function public.ryvo_entry_tasks_clean(t jsonb) returns jsonb
language plpgsql immutable set search_path='' as $$
declare v_out jsonb:='[]'::jsonb; x jsonb; k text; u text; lbl text; h text; i int:=0;
begin
 if t is null or jsonb_typeof(t)='null' then return '[]'::jsonb; end if;
 if jsonb_typeof(t)<>'array' then raise exception 'Check your entry tasks.'; end if;
 if jsonb_array_length(t)>5 then raise exception 'Add up to 5 entry tasks.'; end if;
 for x in select value from jsonb_array_elements(t) loop
  i:=i+1;
  if jsonb_typeof(x)<>'object' then raise exception 'Check entry task %.', i; end if;
  k:=x->>'kind'; u:=trim(coalesce(x->>'url',''));
  if k is null or k not in ('follow','like','repost','reply') then raise exception 'Task %: choose follow, like, repost or reply.', i; end if;
  u:=regexp_replace(u,'^(https?://)?(www\.|mobile\.)?(x|twitter)\.com/','https://x.com/','i');
  u:=regexp_replace(regexp_replace(u,'[?#].*$',''),'/+$','');
  if k='follow' then
   if u !~ '^https://x\.com/[A-Za-z0-9_]{1,15}$' then raise exception 'Task %: paste the X profile link, like https://x.com/username.', i; end if;
  elsif u !~ '^https://x\.com/[A-Za-z0-9_]{1,15}/status/[0-9]{1,25}$' then
   raise exception 'Task %: paste the link to the post on X, like https://x.com/username/status/123.', i;
  end if;
  h:=split_part(u,'/',4);
  if lower(h) in ('home','i','search','explore','settings','messages','notifications','intent','share') then
   raise exception 'Task %: use a link to an X account or post.', i; end if;
  lbl:=nullif(trim(regexp_replace(coalesce(x->>'label',''),'\s+',' ','g')),'');
  if lbl is not null and length(lbl) not between 3 and 80 then raise exception 'Task %: keep the description between 3 and 80 characters.', i; end if;
  lbl:=coalesce(lbl, case k when 'follow' then 'Follow @'||h||' on X' when 'like' then 'Like @'||h||'’s post on X'
   when 'repost' then 'Repost @'||h||'’s post on X' else 'Reply to @'||h||'’s post on X' end);
  v_out:=v_out||jsonb_build_array(jsonb_build_object('id','t'||i,'kind',k,'url',u,'handle',h,'label',lbl));
 end loop;
 if (select count(distinct (e->>'kind')||' '||lower(e->>'url')) from jsonb_array_elements(v_out) e)<>jsonb_array_length(v_out) then
  raise exception 'Each entry task must be different.'; end if;
 return v_out;
end $$;
revoke all on function public.ryvo_task_count(jsonb), public.ryvo_entry_tasks_clean(jsonb) from public, anon, authenticated;

-- Launch check (migration 44) plus optional entry tasks for free competitions.
create or replace function public.ryvo_launch_draft(actor uuid, competition text, launch_draft jsonb, official boolean) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare fee int; cap int; win int; per int; total int; prize bigint; art_path text; cover_path text; jc bigint; arts jsonb; n int; p text; v_tasks jsonb;
begin
 if competition !~ '^custom-[a-f0-9-]{36}$' then raise exception 'Invalid competition.'; end if;
 if exists(select 1 from public.competitions where id=competition) then raise exception 'This competition already exists.'; end if;
 if not official and (select count(*) from public.competitions where creator_id=actor and created_at>now()-interval '1 day')>=5 then
  raise exception 'You can launch up to five competitions a day.'; end if;
 if coalesce(launch_draft->>'fee','') !~ '^\d{1,6}$' or coalesce(launch_draft->>'capacity','') !~ '^\d{1,6}$'
  or coalesce(launch_draft->>'winners','') !~ '^\d{1,6}$' or coalesce(launch_draft->>'total','') !~ '^\d{1,3}$'
  or coalesce(launch_draft->>'prizeMicro','0') !~ '^\d{1,12}$' or coalesce(launch_draft->>'joinCredits','1000') !~ '^\d{1,6}$' then
  raise exception 'Check your player capacity, winner slots, pieces, entry fee and prize.'; end if;
 arts:=case when jsonb_typeof(launch_draft->'artworkPaths')='array' then launch_draft->'artworkPaths'
  else jsonb_build_array(launch_draft->>'artworkPath') end;
 n:=jsonb_array_length(arts);
 if n not between 1 and 3 then raise exception 'Upload one to three artworks.'; end if;
 for p in select x from jsonb_array_elements_text(arts) x loop
  if p is null or p !~ ('^'||actor::text||'/[a-f0-9-]{36}\.(jpg|png|webp)$') then raise exception 'Check your artworks and upload them again.'; end if;
 end loop;
 if (select count(distinct x) from jsonb_array_elements_text(arts) x)<>n then raise exception 'Each artwork must be a different upload.'; end if;
 fee:=(launch_draft->>'fee')::int; cap:=(launch_draft->>'capacity')::int; win:=(launch_draft->>'winners')::int; per:=(launch_draft->>'total')::int;
 total:=per*n;
 prize:=coalesce((launch_draft->>'prizeMicro')::bigint,0);
 art_path:=arts->>0; cover_path:=coalesce(launch_draft->>'coverPath',art_path);
 if length(trim(coalesce(launch_draft->>'title','')))not between 3 and 70
  or length(trim(coalesce(launch_draft->>'description','')))not between 20 and 1200
  or length(trim(coalesce(launch_draft->>'artist','')))not between 2 and 80
  or not (fee=0 or fee between 100 and 100000)
  or per not between 10 and 50 or cap not between 2 and 10000 or win not between 1 and cap
  or cover_path !~ ('^'||actor::text||'/[a-f0-9-]{36}\.(jpg|png|webp)$')
 then raise exception 'Check your artwork, title, story, 10–50 pieces, player capacity, winner slots and entry fee ($1 to $1,000, or free).'; end if;
 jc:=case when official and fee=0 then coalesce((launch_draft->>'joinCredits')::bigint,1000) else 0 end;
 if jc>100000 then raise exception 'Give each player up to 100,000 r/.'; end if;
 if prize%10000<>0 then raise exception 'Use whole cents for the prize.'; end if;
 if prize>100000000000 then raise exception 'The prize pool can be up to 100,000 USDC.'; end if;
 if fee=0 and not official and prize<win::bigint*1000000 then
  raise exception 'Free competitions need a prize you sponsor: at least 1 USDC for each of the % winner slots.', win; end if;
 v_tasks:=public.ryvo_entry_tasks_clean(launch_draft->'entryTasks');
 if jsonb_array_length(v_tasks)>0 and fee<>0 then raise exception 'Entry tasks are only for free competitions.'; end if;
 return jsonb_build_object('title',trim(launch_draft->>'title'),'description',trim(launch_draft->>'description'),'artist',trim(launch_draft->>'artist'),
  'fee',fee,'capacity',cap,'winners',win,'creatorShare',10,'total',total,'artPieces',per,'extraArtworks',arts-0,
  'artworkPath',art_path,'coverPath',cover_path,'prizeMicro',prize,'joinCredits',jc,'entryTasks',v_tasks);
end $$;
revoke all on function public.ryvo_launch_draft(uuid,text,jsonb,boolean) from public, anon, authenticated;

create or replace function public.ryvo_launch_definition(competition text, d jsonb, launch_micro bigint, official boolean) returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object(
  'id',competition,'title',d->>'title','description',d->>'description','artist',d->>'artist','category','Digital Art',
  'theme','art:'||(d->>'artworkPath'),'coverKey',d->>'coverPath','artworkKey',d->>'artworkPath',
  'total',(d->>'total')::int,'artPieces',coalesce((d->>'artPieces')::int,(d->>'total')::int),
  'extraArtworks',coalesce(d->'extraArtworks','[]'::jsonb),
  'owned','[]'::jsonb,'fee',(d->>'fee')::int,'capacity',(d->>'capacity')::int,'joined',0,
  'winners',(d->>'winners')::int,'remaining',(d->>'winners')::int,'days',30,'status','open',
  'prize',round((d->>'fee')::numeric*(d->>'capacity')::int*public.ryvo_winner_share((d->>'capacity')::int,(d->>'winners')::int)/100)
   +floor(coalesce((d->>'prizeMicro')::bigint,0)/10000.0),
  'sponsorMicro',coalesce((d->>'prizeMicro')::bigint,0),'joinCredits',coalesce((d->>'joinCredits')::bigint,0),'official',official,'free',(d->>'fee')::int=0,
  'winnerShare',(public.ryvo_current_economics()->>'winners')::numeric,'creatorShare',10,'economics',public.ryvo_current_economics(),
  'economyVersion',2,'fundedWinnerMicro',0,'launchFeeMicro',launch_micro,'createdAt',now(),
  'entryTasks',case when jsonb_typeof(d->'entryTasks')='array' then d->'entryTasks' else '[]'::jsonb end,
  'tasksStatus',case when public.ryvo_task_count(d)>0 then case when official then 'approved' else 'pending' end end,
  'tasksVersion',1)
$$;
revoke all on function public.ryvo_launch_definition(text,jsonb,bigint,boolean) from public, anon, authenticated;

-- Tell admins when a creator's tasks are waiting to be checked.
create or replace function public.ryvo_entry_tasks_notice() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.definition->>'tasksStatus'='pending' and (tg_op='INSERT' or old.definition->>'tasksStatus' is distinct from 'pending'
   or old.definition->>'tasksVersion' is distinct from new.definition->>'tasksVersion') then
  perform public.ryvo_notify_admins('Entry tasks to check',
   left(public.ryvo_task_count(new.definition)||' X '||case when public.ryvo_task_count(new.definition)=1 then 'task' else 'tasks' end||' for '||coalesce(new.definition->>'title','a free competition')||'. Players can join once you approve them.',500),
   '/admin/tasks','entry-tasks:'||new.id||':'||coalesce(new.definition->>'tasksVersion','1'));
 end if;
 return new;
end $$;
revoke all on function public.ryvo_entry_tasks_notice() from public, anon, authenticated;
drop trigger if exists ryvo_entry_tasks_notice on public.competitions;
create trigger ryvo_entry_tasks_notice after insert or update of definition on public.competitions
 for each row execute function public.ryvo_entry_tasks_notice();

-- No free entry without approved, completed tasks.
create or replace function public.ryvo_entry_tasks_guard() returns trigger
language plpgsql security definer set search_path='' as $$
declare d jsonb;
begin
 select definition into d from public.competitions where id=new.competition_id;
 if coalesce((d->>'fee')::int,0)=0 and public.ryvo_task_count(d)>0 then
  if coalesce(d->>'tasksStatus','')<>'approved' then
   raise exception 'RYVO is checking this competition’s tasks. You can join as soon as they’re approved.'; end if;
  if not exists(select 1 from public.ryvo_entry_task_done x where x.competition_id=new.competition_id and x.user_id=new.user_id) then
   raise exception 'Complete this competition’s X tasks to join.'; end if;
 end if;
 return new;
end $$;
revoke all on function public.ryvo_entry_tasks_guard() from public, anon, authenticated;
drop trigger if exists ryvo_entry_tasks_guard on public.competition_entries;
create trigger ryvo_entry_tasks_guard before insert on public.competition_entries
 for each row execute function public.ryvo_entry_tasks_guard();

create or replace function public.ryvo_entry_tasks(action text, payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); cid text:=payload->>'competitionId'; c public.competitions; v_tasks jsonb; v_handle text; v_done jsonb;
 v_admin boolean; v_note text; v_status text; v_result jsonb;
begin
 if uid is null then raise exception 'Sign in to continue.' using errcode='42501'; end if;
 v_admin:=coalesce(public.ryvo_is_admin(uid),false);

 -- A player: tasks done, X username in, straight into the competition.
 if action='join' then
  select * into c from public.competitions where id=cid and published;
  if not found then raise exception 'This competition is unavailable.'; end if;
  if exists(select 1 from public.competition_entries where competition_id=cid and user_id=uid) then
   return public.ryvo_competition('join-free',jsonb_build_object('competitionId',cid)); end if;
  if public.ryvo_task_count(c.definition)>0 then
   if coalesce(c.definition->>'tasksStatus','')<>'approved' then
    raise exception 'RYVO is checking this competition’s tasks. You can join as soon as they’re approved.'; end if;
   v_handle:=lower(regexp_replace(trim(coalesce(payload->>'xHandle','')),'^@',''));
   if v_handle !~ '^[a-z0-9_]{1,15}$' then raise exception 'Enter your X username, like @ryvoplayer.'; end if;
   v_done:=case when jsonb_typeof(payload->'done')='array' then payload->'done' else '[]'::jsonb end;
   if exists(select 1 from jsonb_array_elements(c.definition->'entryTasks') t where not v_done ? (t->>'id')) then
    raise exception 'Complete every task first.'; end if;
   begin
    insert into public.ryvo_entry_task_done(competition_id,user_id,x_username,tasks) values(cid,uid,v_handle,c.definition->'entryTasks')
    on conflict (competition_id,user_id) do update set x_username=excluded.x_username, tasks=excluded.tasks, created_at=now();
   exception when unique_violation then
    raise exception '@% has already joined this competition. Use your own X account.', v_handle;
   end;
  end if;
  v_result:=public.ryvo_competition('join-free',jsonb_build_object('competitionId',cid));
  insert into public.ryvo_audit(actor,action,subject) values(uid,'competition:tasks-join',cid||coalesce(' · @'||v_handle,''));
  return v_result||jsonb_build_object('xHandle',v_handle);
 end if;

 -- The X account a player joined with.
 if action='mine' then
  return jsonb_build_object('xHandle',(select x_username from public.ryvo_entry_task_done where competition_id=cid and user_id=uid));
 end if;

 -- The creator (or an admin) replaces the task list while nobody has joined.
 if action='update' then
  select * into c from public.competitions where id=cid for update;
  if not found or (c.creator_id is distinct from uid and not v_admin) then raise exception 'You can only change tasks on competitions you created.'; end if;
  if coalesce((c.definition->>'fee')::int,0)<>0 then raise exception 'Entry tasks are only for free competitions.'; end if;
  if c.definition->>'status'<>'open' or coalesce((c.definition->>'joined')::int,0)>0
   or exists(select 1 from public.competition_entries e where e.competition_id=cid) then
   raise exception 'Players have already joined, so the tasks can no longer change.'; end if;
  v_tasks:=public.ryvo_entry_tasks_clean(payload->'tasks');
  v_status:=case when jsonb_array_length(v_tasks)=0 then null when v_admin then 'approved' else 'pending' end;
  update public.competitions set definition=(definition-'tasksNote'-'tasksReviewedAt')||jsonb_build_object('entryTasks',v_tasks,'tasksStatus',v_status,
   'tasksVersion',coalesce((definition->>'tasksVersion')::int,0)+1) where id=cid;
  insert into public.ryvo_audit(actor,action,subject) values(uid,'competition:tasks-update',cid||' · '||jsonb_array_length(v_tasks)||' tasks');
  return jsonb_build_object('status',v_status,'entryTasks',v_tasks);
 end if;

 if not v_admin then raise exception 'Administrator access required.'; end if;

 if action='count' then
  return jsonb_build_object('pending',(select count(*) from public.competitions k where k.published and k.definition->>'tasksStatus'='pending'));
 end if;

 if action='queue' then
  return jsonb_build_object(
   'pending',coalesce((select jsonb_agg(jsonb_build_object('id',k.id,'title',k.definition->>'title','theme',k.definition->>'theme',
     'creator',coalesce(u.raw_user_meta_data->>'username',u.email,'creator'),'official',coalesce((k.definition->>'official')::boolean,false),
     'capacity',(k.definition->>'capacity')::int,'tasks',k.definition->'entryTasks','submittedAt',k.created_at,'version',k.definition->>'tasksVersion')
     order by k.created_at) from public.competitions k left join auth.users u on u.id=k.creator_id
     where k.published and k.definition->>'tasksStatus'='pending'),'[]'),
   'recent',coalesce((select jsonb_agg(q.r order by q.at desc) from (
     select jsonb_build_object('id',k.id,'title',k.definition->>'title','status',k.definition->>'tasksStatus','note',k.definition->>'tasksNote',
      'reviewedAt',k.definition->>'tasksReviewedAt','tasks',public.ryvo_task_count(k.definition),
      'players',(select count(*) from public.ryvo_entry_task_done x where x.competition_id=k.id)) as r, (k.definition->>'tasksReviewedAt')::timestamptz as at
     from public.competitions k where k.published and k.definition ? 'tasksReviewedAt' order by (k.definition->>'tasksReviewedAt')::timestamptz desc limit 12) q),'[]'));
 end if;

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
    left('Players can now join '||coalesce(c.definition->>'title','your competition')||' by completing your X tasks.',500),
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

 raise exception 'Invalid request.';
end $$;
revoke all on function public.ryvo_entry_tasks(text,jsonb) from public, anon;
grant execute on function public.ryvo_entry_tasks(text,jsonb) to authenticated;

commit;
