-- Run after the preceding Ryvo migrations in the Supabase SQL Editor.
begin;
create table if not exists public.ryvo_player_follows(
 follower_id uuid not null references auth.users(id) on delete cascade,
 player_id uuid not null references auth.users(id) on delete cascade,
 created_at timestamptz not null default now(),
 primary key(follower_id,player_id),check(follower_id<>player_id)
);
create index if not exists ryvo_followed_player on public.ryvo_player_follows(player_id);
create table if not exists public.ryvo_player_notifications(
 id uuid primary key default gen_random_uuid(),
 recipient_id uuid not null references auth.users(id) on delete cascade,
 actor_id uuid not null references auth.users(id) on delete cascade,
 competition_id text not null references public.competitions(id) on delete cascade,
 kind text not null check(kind in ('joined','launched')),
 created_at timestamptz not null default now(), read_at timestamptz,
 unique(recipient_id,actor_id,competition_id,kind)
);
create index if not exists ryvo_player_notification_inbox on public.ryvo_player_notifications(recipient_id,created_at desc);
alter table public.ryvo_player_follows enable row level security;
alter table public.ryvo_player_notifications enable row level security;
revoke all on public.ryvo_player_follows,public.ryvo_player_notifications from public,anon,authenticated;

create or replace function public.ryvo_follow_activity() returns trigger
language plpgsql security definer set search_path='' as $$
declare actor uuid; competition text; event text;
begin
 if tg_table_name='competitions' then
  if not new.published then return new; end if;
  if tg_op='UPDATE' then if old.published then return new; end if; end if;
  actor:=new.creator_id; competition:=new.id; event:='launched';
 else
  actor:=new.user_id; competition:=new.competition_id; event:='joined';
  if not exists(select 1 from public.competitions where id=competition and published) then return new; end if;
 end if;
 insert into public.ryvo_player_notifications(recipient_id,actor_id,competition_id,kind)
 select follower_id,actor,competition,event from public.ryvo_player_follows where player_id=actor
 on conflict do nothing;
 return new;
end $$;
revoke all on function public.ryvo_follow_activity() from public,anon,authenticated;
drop trigger if exists ryvo_notify_followers_launch on public.competitions;
create trigger ryvo_notify_followers_launch after insert or update of published on public.competitions for each row execute function public.ryvo_follow_activity();
drop trigger if exists ryvo_notify_followers_join on public.competition_entries;
create trigger ryvo_notify_followers_join after insert on public.competition_entries for each row execute function public.ryvo_follow_activity();

-- Only explicitly public profile fields are exposed; never email, wallets or bank details.
create or replace function public.ryvo_social(action text,payload jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); target uuid; result jsonb; scope text:=coalesce(payload->>'scope','all'); q text:=left(trim(coalesce(payload->>'query','')),100);
begin
 if uid is null then raise exception 'Sign in to explore players and follow their game.' using errcode='42501'; end if;
 if action in ('follow','unfollow','profile') then
  target:=(payload->>'id')::uuid;
  if not exists(select 1 from public.wallets where user_id=target) then raise exception 'Player not found.'; end if;
 end if;
 if action='follow' then
  if target=uid then raise exception 'You cannot follow your own profile.'; end if;
  insert into public.ryvo_player_follows(follower_id,player_id) values(uid,target) on conflict do nothing;
 elsif action='unfollow' then
  delete from public.ryvo_player_follows where follower_id=uid and player_id=target;
 elsif action='read' then
  update public.ryvo_player_notifications set read_at=now() where recipient_id=uid and read_at is null and (payload->>'id' is null or id=(payload->>'id')::uuid);
 elsif action not in ('profile','players','inbox') then raise exception 'Unknown player action.';
 end if;
 if action='inbox' or action='read' then
  return jsonb_build_object('unread',(select count(*) from public.ryvo_player_notifications n join public.competitions c on c.id=n.competition_id and c.published where n.recipient_id=uid and n.read_at is null),
   'items',coalesce((select jsonb_agg(x order by x.created_at desc) from (select n.id,n.actor_id,n.competition_id,n.kind,n.created_at,n.read_at,
    left(coalesce(nullif(u.raw_user_meta_data->>'name',''),'Player'),100) actor_name,left(coalesce(c.definition->>'title','Competition'),200) competition_title
    from public.ryvo_player_notifications n join auth.users u on u.id=n.actor_id join public.competitions c on c.id=n.competition_id and c.published
    where n.recipient_id=uid order by n.created_at desc limit 100) x),'[]'::jsonb));
 end if;
 select coalesce(jsonb_agg(x order by x.created_at desc),'[]'::jsonb) into result from (
  select u.id,left(coalesce(nullif(u.raw_user_meta_data->>'name',''),'Player'),100) name,
   left(coalesce(u.raw_user_meta_data->>'username','player'),30) username,left(coalesce(u.raw_user_meta_data->>'bio',''),300) bio,
   case when coalesce(u.raw_user_meta_data->>'avatar_path','') ~ ('^'||u.id::text||'/avatar-[a-f0-9-]{36}\.jpg$') then u.raw_user_meta_data->>'avatar_path' else null end avatar_path,
   exists(select 1 from public.ryvo_player_follows where follower_id=uid and player_id=u.id) following,
   (select count(*) from public.ryvo_player_follows where player_id=u.id) followers,
   (select count(*) from public.ryvo_player_follows where follower_id=u.id) following_count,
   w.created_at
  from auth.users u join public.wallets w on w.user_id=u.id
  where (target is null or u.id=target) and (q='' or position(lower(q) in lower(coalesce(u.raw_user_meta_data->>'name','')||' '||coalesce(u.raw_user_meta_data->>'username','')))>0)
   and (scope<>'following' or exists(select 1 from public.ryvo_player_follows where follower_id=uid and player_id=u.id))
   and (scope<>'followers' or exists(select 1 from public.ryvo_player_follows where follower_id=u.id and player_id=uid))
  order by w.created_at desc limit 50
 ) x;
 if target is not null then return result->0; end if;
 return result;
end $$;
revoke all on function public.ryvo_social(text,jsonb) from public,anon;
grant execute on function public.ryvo_social(text,jsonb) to authenticated;
commit;
