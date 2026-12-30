-- Run in Supabase SQL Editor after 202612160047_entry_task_username_only.sql.
--
-- Round start alert and Telegram groups.
--  Alert   when the last place fills, every player (and the creator) gets a
--          notification that the round is live.
--  Group   a creator or admin can add one Telegram group link per competition.
--          The link is kept out of the public competition record: only players
--          who joined, the creator and admins can read it. Everyone else only
--          learns that a group exists. Players already in are told once.
--
-- Safe to run again.
begin;

do $$ begin
 if to_regprocedure('public.ryvo_notify(uuid,text,text,text,text,text)') is null or to_regprocedure('public.ryvo_is_admin(uuid)') is null then
  raise exception 'Run 202612080037_round_end_notices.sql in this Supabase project first.';
 end if;
end $$;

-- Players hear when their round goes live.
create or replace function public.ryvo_notice_round_start() returns trigger
language plpgsql security definer set search_path='' as $$
declare v_title text:=coalesce(new.definition->>'title','Your competition');
begin
 if new.definition->>'status'='active' and old.definition->>'status'='open' then
  perform public.ryvo_notify(e.user_id,'round',left(v_title,180)||' is live',
   'Every place is filled and the one-month round has started. Draw your first piece.',
   '/board/'||new.id,'round-start:'||new.id||':'||e.user_id)
  from public.competition_entries e where e.competition_id=new.id;
  if not exists(select 1 from public.competition_entries e where e.competition_id=new.id and e.user_id=new.creator_id) then
   perform public.ryvo_notify(new.creator_id,'round',left(v_title,180)||' is live',
    'Every place is filled and the one-month round has started. Tell your players.',
    '/board/'||new.id,'round-start:'||new.id||':'||new.creator_id);
  end if;
 end if;
 return new;
end $$;
revoke all on function public.ryvo_notice_round_start() from public, anon, authenticated;
drop trigger if exists ryvo_notice_round_start on public.competitions;
create trigger ryvo_notice_round_start after update of definition on public.competitions
 for each row execute function public.ryvo_notice_round_start();

create table if not exists public.ryvo_competition_groups(
 competition_id text primary key references public.competitions(id) on delete cascade,
 url text not null check(url ~ '^https://t\.me/(\+[A-Za-z0-9_-]{16,64}|joinchat/[A-Za-z0-9_-]{16,64}|[A-Za-z][A-Za-z0-9_]{4,31})$'),
 set_by uuid references auth.users(id) on delete set null,
 updated_at timestamptz not null default now()
);
alter table public.ryvo_competition_groups enable row level security;
revoke all on public.ryvo_competition_groups from anon, authenticated;

-- One clean Telegram group link, or an error that says what to fix.
create or replace function public.ryvo_telegram_link(raw text) returns text
language plpgsql immutable set search_path='' as $$
declare u text:=trim(coalesce(raw,''));
begin
 u:=regexp_replace(u,'^(https?://)?(www\.)?(t|telegram)\.me/','https://t.me/','i');
 u:=regexp_replace(regexp_replace(u,'[?#].*$',''),'/+$','');
 if u !~ '^https://t\.me/(\+[A-Za-z0-9_-]{16,64}|joinchat/[A-Za-z0-9_-]{16,64}|[A-Za-z][A-Za-z0-9_]{4,31})$'
  or lower(substr(u,14)) in ('share','proxy','socks','login','invoice','joinchat','addlist','addemoji','addtheme','addstickers','setlanguage','confirmphone','boost') then
  raise exception 'Use a Telegram group link, like t.me/+AbCd… or t.me/groupname.'; end if;
 if u ~* '^https://t\.me/[a-z0-9_]+bot$' then raise exception 'That link opens a bot. Use your group’s invite link.'; end if;
 return u;
end $$;
revoke all on function public.ryvo_telegram_link(text) from public, anon, authenticated;

create or replace function public.ryvo_group(action text, payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); c public.competitions; v_url text; v_manage boolean; v_in boolean; v_new boolean;
begin
 select * into c from public.competitions where id=payload->>'competitionId';
 if not found then raise exception 'This competition is unavailable.'; end if;
 v_manage:=uid is not null and (c.creator_id is not distinct from uid or public.ryvo_is_admin(uid));
 v_in:=uid is not null and exists(select 1 from public.competition_entries e where e.competition_id=c.id and e.user_id=uid);
 if not c.published and not v_manage and not v_in then raise exception 'This competition is unavailable.'; end if;
 select url into v_url from public.ryvo_competition_groups where competition_id=c.id;

 if action='set' then
  if not v_manage then raise exception 'Only the creator or an admin can change the Telegram group.' using errcode='42501'; end if;
  if c.definition->>'status' not in ('open','active') then raise exception 'This competition has ended, so its group can’t change.'; end if;
  if trim(coalesce(payload->>'url',''))='' then
   delete from public.ryvo_competition_groups where competition_id=c.id; v_url:=null;
  else
   v_new:=v_url is null;
   v_url:=public.ryvo_telegram_link(payload->>'url');
   insert into public.ryvo_competition_groups(competition_id,url,set_by) values(c.id,v_url,uid)
    on conflict(competition_id) do update set url=excluded.url,set_by=excluded.set_by,updated_at=now();
   if v_new then
    perform public.ryvo_notify(e.user_id,'round','Join the '||left(coalesce(c.definition->>'title','competition'),150)||' group',
     'The players’ Telegram group is open. Find the link on your board.','/board/'||c.id,'round-group:'||c.id||':'||e.user_id)
    from public.competition_entries e where e.competition_id=c.id and e.user_id<>uid;
   end if;
  end if;
  insert into public.ryvo_audit(actor,action,subject) values(uid,'competition:group',c.id);
 elsif action<>'get' then raise exception 'Invalid request.';
 end if;

 return jsonb_build_object('hasGroup',v_url is not null,'canManage',v_manage,
  'url',case when v_manage or v_in then v_url end);
end $$;
revoke all on function public.ryvo_group(text,jsonb) from public;
grant execute on function public.ryvo_group(text,jsonb) to anon, authenticated;

commit;
