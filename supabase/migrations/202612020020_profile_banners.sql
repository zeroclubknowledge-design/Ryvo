-- Run in Supabase SQL Editor after 202612020019_ryvo_wallet.sql.
-- Profile banners: players upload their own banner to the public profile-photos
-- bucket (in their own folder, as banner-<uuid>.jpg), saved as banner_path in
-- their account metadata, and shown on their public player profile.
begin;
drop policy if exists ryvo_photo_insert on storage.objects;
create policy ryvo_photo_insert on storage.objects for insert to authenticated with check (
 bucket_id='profile-photos' and (storage.foldername(name))[1]=(select auth.uid())::text
 and name ~ '^[a-f0-9-]{36}/(avatar|banner)-[a-f0-9-]{36}\.jpg$'
);

-- Public player profiles now include a validated banner path.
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
   case when coalesce(u.raw_user_meta_data->>'banner_path','') ~ ('^'||u.id::text||'/banner-[a-f0-9-]{36}\.jpg$') then u.raw_user_meta_data->>'banner_path' else null end banner_path,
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
