-- Run in Supabase SQL Editor after 202612030021_competition_edits.sql.
-- RYVO Influencer 20: 20 creators share 20% of Ryvo's revenue for 3 months,
-- on top of their normal referral earnings.
--
--  Apply      a signed-in player enters their X username and gets a code
--             (RYVO-XXXX). They post it on X and paste the post's link. This
--             proves the X account is theirs.
--  Review     an admin opens the post, checks the creator criteria and
--             approves or rejects. An approval holds one of the 20 seats.
--  Activate   the creator activates their link themselves once approved.
--  Seats      20 by default. Approved + active can never exceed the seats.
--             Removing a member frees their seat. Applications are still
--             taken when the seats are full (a waitlist).
--  Pool       revenue_percent and months are stored here. Paying the pool
--             out is a separate step, not part of this file.
-- Safe to run again.
begin;
do $$ begin
 if to_regclass('public.ryvo_staff') is null or to_regclass('public.ryvo_audit') is null then
  raise exception 'Run the earlier migrations in this Supabase project first.';
 end if;
end $$;

create table if not exists public.ryvo_influencer_settings(
 id int primary key check(id=1),
 seats int not null default 20 check(seats between 1 and 1000),
 open boolean not null default true,
 revenue_percent numeric not null default 20 check(revenue_percent between 0 and 100),
 months int not null default 3 check(months between 1 and 24)
);
insert into public.ryvo_influencer_settings(id) values(1) on conflict do nothing;

create table if not exists public.ryvo_influencers(
 user_id uuid primary key references auth.users(id) on delete cascade,
 x_username text not null check(x_username ~ '^[a-z0-9_]{1,15}$'),
 code text not null check(code ~ '^[A-Z0-9]{4}$'),
 post_url text,
 status text not null default 'draft' check(status in ('draft','pending','approved','rejected','active','removed')),
 note text,
 created_at timestamptz not null default now(),
 submitted_at timestamptz,
 reviewed_at timestamptz,
 reviewed_by uuid references auth.users(id),
 activated_at timestamptz
);
-- One live claim per X account; a rejected or removed one can be claimed again.
create unique index if not exists ryvo_influencers_x_live on public.ryvo_influencers(x_username)
 where status in ('draft','pending','approved','active');
create index if not exists ryvo_influencers_status on public.ryvo_influencers(status, submitted_at);

alter table public.ryvo_influencer_settings enable row level security;
alter table public.ryvo_influencers enable row level security;
revoke all on public.ryvo_influencer_settings, public.ryvo_influencers from anon, authenticated;

create or replace function public.ryvo_influencer(action text, payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 uid uuid:=auth.uid();
 s public.ryvo_influencer_settings;
 me public.ryvo_influencers;
 app public.ryvo_influencers;
 handle text:=lower(regexp_replace(trim(coalesce(payload->>'xUsername','')),'^@',''));
 taken int; new_code text; url text; decision text; target uuid; is_admin boolean;
 ryvo_name text;
begin
 select * into s from public.ryvo_influencer_settings where id=1;
 select count(*) into taken from public.ryvo_influencers where status in ('approved','active');
 is_admin:=uid is not null and exists(select 1 from public.ryvo_staff where user_id=uid and role='admin');

 -- Anyone: the programme and, when signed in, your own application.
 if action='state' then
  if uid is not null then
   select * into me from public.ryvo_influencers where user_id=uid;
   select raw_user_meta_data->>'username' into ryvo_name from auth.users where id=uid;
  end if;
  return jsonb_build_object('seats',s.seats,'taken',taken,'open',s.open,'revenuePercent',s.revenue_percent,'months',s.months,
   'username',ryvo_name,
   'mine',case when me.user_id is null then null else jsonb_build_object('xUsername',me.x_username,'code',me.code,'postUrl',me.post_url,
     'status',me.status,'note',me.note,'submittedAt',me.submitted_at,'activatedAt',me.activated_at) end);
 end if;

 -- Anyone: where an X account stands, without saying who claimed it.
 if action='check' then
  if handle !~ '^[a-z0-9_]{1,15}$' then raise exception 'Enter an X username: letters, numbers or _ (up to 15).'; end if;
  select * into app from public.ryvo_influencers where x_username=handle and status in ('draft','pending','approved','active')
   order by created_at desc limit 1;
  return jsonb_build_object('xUsername',handle,
   'status',case when app.user_id is null then 'none' when app.status='draft' then 'none' else app.status end,
   'yours',app.user_id is not null and app.user_id=uid,
   'seats',s.seats,'taken',taken,'open',s.open);
 end if;

 if uid is null then raise exception 'Sign in to apply.'; end if;
 select * into me from public.ryvo_influencers where user_id=uid for update;

 -- Start (or restart) an application: reserve the X username and issue a code.
 if action='start' then
  if not s.open then raise exception 'Applications are closed right now.'; end if;
  if handle !~ '^[a-z0-9_]{1,15}$' then raise exception 'Enter an X username: letters, numbers or _ (up to 15).'; end if;
  if me.status in ('pending','approved','active') then raise exception 'You already have an application in progress.'; end if;
  if exists(select 1 from public.ryvo_influencers where x_username=handle and user_id<>uid and status in ('draft','pending','approved','active')) then
   raise exception 'This X account has already applied from another RYVO account.';
  end if;
  new_code:=(select string_agg(substr('ABCDEFGHJKMNPQRSTUVWXYZ23456789',1+floor(random()*31)::int,1),'') from generate_series(1,4));
  insert into public.ryvo_influencers(user_id,x_username,code,status) values(uid,handle,new_code,'draft')
  on conflict(user_id) do update set x_username=excluded.x_username,code=excluded.code,status='draft',post_url=null,note=null,
   submitted_at=null,reviewed_at=null,reviewed_by=null,activated_at=null,created_at=now();
  return public.ryvo_influencer('state');
 end if;

 -- Submit the verification post for review.
 if action='submit' then
  if me.user_id is null or me.status<>'draft' then raise exception 'Start your application first.'; end if;
  url:=trim(coalesce(payload->>'postUrl',''));
  if lower(url) !~ ('^https://(www\.|mobile\.)?(x|twitter)\.com/'||me.x_username||'/status/[0-9]{5,25}([/?#].*)?$') then
   raise exception 'Paste the link to your post from @%. It looks like x.com/%/status/…', me.x_username, me.x_username;
  end if;
  update public.ryvo_influencers set post_url=url,status='pending',submitted_at=now() where user_id=uid;
  return public.ryvo_influencer('state');
 end if;

 -- Approved creators switch their link on themselves.
 if action='activate' then
  if me.status='active' then return public.ryvo_influencer('state'); end if;
  if me.status is distinct from 'approved' then raise exception 'Your application hasn''t been approved yet.'; end if;
  update public.ryvo_influencers set status='active',activated_at=now() where user_id=uid;
  insert into public.ryvo_audit(actor,action,subject) values(uid,'influencer:activate',uid::text);
  return public.ryvo_influencer('state');
 end if;

 if not is_admin then raise exception 'Administrator access required.'; end if;

 if action='list' then
  return jsonb_build_object('seats',s.seats,'taken',taken,'open',s.open,'revenuePercent',s.revenue_percent,'months',s.months,
   'applications',coalesce((select jsonb_agg(jsonb_build_object('userId',i.user_id,'xUsername',i.x_username,'code',i.code,'postUrl',i.post_url,
     'status',i.status,'note',i.note,'submittedAt',i.submitted_at,'reviewedAt',i.reviewed_at,'activatedAt',i.activated_at,
     'ryvoUsername',u.raw_user_meta_data->>'username','email',u.email)
    order by case i.status when 'pending' then 0 when 'approved' then 1 when 'active' then 2 else 3 end, i.submitted_at)
    from public.ryvo_influencers i join auth.users u on u.id=i.user_id where i.status<>'draft'),'[]'::jsonb));
 end if;

 if action='review' then
  target:=nullif(payload->>'userId','')::uuid;
  decision:=payload->>'decision';
  select * into app from public.ryvo_influencers where user_id=target for update;
  if app.user_id is null then raise exception 'Application not found.'; end if;
  if decision='approve' then
   -- Lock the seats so two approvals at once can't go past the limit.
   perform 1 from public.ryvo_influencer_settings where id=1 for update;
   select count(*) into taken from public.ryvo_influencers where status in ('approved','active');
   if app.status<>'pending' then raise exception 'Only applications waiting for review can be approved.'; end if;
   if taken>=s.seats then raise exception 'All % seats are taken. Remove a member to free one.', s.seats; end if;
   update public.ryvo_influencers set status='approved',note=nullif(trim(coalesce(payload->>'note','')),''),reviewed_at=now(),reviewed_by=uid where user_id=target;
  elsif decision='reject' then
   if app.status not in ('pending','approved') then raise exception 'Only applications under review can be rejected.'; end if;
   update public.ryvo_influencers set status='rejected',note=nullif(trim(coalesce(payload->>'note','')),''),reviewed_at=now(),reviewed_by=uid where user_id=target;
  elsif decision='remove' then
   if app.status<>'active' then raise exception 'Only active members can be removed.'; end if;
   update public.ryvo_influencers set status='removed',note=nullif(trim(coalesce(payload->>'note','')),''),reviewed_at=now(),reviewed_by=uid where user_id=target;
  else raise exception 'Unknown decision.'; end if;
  insert into public.ryvo_audit(actor,action,subject) values(uid,'influencer:'||decision,target::text);
  return public.ryvo_influencer('list');
 end if;

 if action='settings' then
  if (payload->>'seats')::int < taken then raise exception '% creators already hold seats. Remove some before lowering the seats.', taken; end if;
  update public.ryvo_influencer_settings set
   seats=coalesce((payload->>'seats')::int,seats),
   open=coalesce((payload->>'open')::boolean,open)
  where id=1;
  insert into public.ryvo_audit(actor,action,subject) values(uid,'influencer:settings','settings');
  return public.ryvo_influencer('list');
 end if;

 raise exception 'Unknown action.';
end $$;
revoke all on function public.ryvo_influencer(text,jsonb) from public;
grant execute on function public.ryvo_influencer(text,jsonb) to anon,authenticated;
commit;
