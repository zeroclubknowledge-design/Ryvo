-- Run in Supabase SQL Editor after 202612010017_unfinished_boards.sql.
-- RYVO PRO early access, and referral codes after sign-up.
--
--  Seats      1,000 in total, $10 USDC paid to the Ryvo treasury. Access lasts
--             3 months: the paid month plus 2 free months.
--  Perks      a RYVO username to send and receive USDC with other members
--             (wallet to wallet, checked on Solana); 100 RYVO tokens on joining;
--             20,000 RYVO Credit at the start of each of the 3 months; and an
--             equal share of 5% of Ryvo's revenue for each month they're active.
--  Revenue    Ryvo's own share of every paid entry plus launch fees, by
--             calendar month (UTC). When a month ends it is split equally
--             between the members active in it and added to USDC earnings.
--  When       grants and month-ends run on any PRO call and from the app on
--             load (ryvo_pro_due), and every 10 minutes through pg_cron.
--  Referral   a player can enter a friend's username as a referral code after
--             sign-up, until their first paid entry. Invite links fill it in.
begin;
do $$ begin
 if to_regclass('public.ryvo_board_settlements') is null then
  raise exception 'Run 202612010017_unfinished_boards.sql in this Supabase project first.';
 end if;
end $$;

create table if not exists public.ryvo_pro_settings(
 id int primary key check(id=1),
 seats int not null default 1000 check(seats between 1 and 100000),
 price_micro bigint not null default 10000000 check(price_micro>0),
 days int not null default 90 check(days between 1 and 366),
 monthly_credits bigint not null default 20000,
 join_tokens int not null default 100,
 revenue_percent numeric not null default 5 check(revenue_percent between 0 and 100)
);
insert into public.ryvo_pro_settings(id) values(1) on conflict do nothing;

create table if not exists public.ryvo_pro_payments(
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id),
 amount_micro bigint not null,
 reference text not null unique,
 handle text,
 status text not null default 'pending' check(status in ('pending','paid','expired','refund_due')),
 payer_wallet text, signature text unique,
 created_at timestamptz not null default now(),
 expires_at timestamptz not null default now()+interval '15 minutes'
);
create table if not exists public.ryvo_pro_members(
 user_id uuid primary key references auth.users(id),
 seat int not null unique check(seat>=1),
 handle text unique check(handle ~ '^[a-z0-9_.]{3,20}$'),
 wallet text not null,
 payment_id uuid not null unique references public.ryvo_pro_payments(id),
 starts_at timestamptz not null default now(),
 ends_at timestamptz not null
);
create table if not exists public.ryvo_pro_grants(
 user_id uuid not null references public.ryvo_pro_members(user_id),
 month int not null check(month between 1 and 12),
 credits bigint not null,
 granted_at timestamptz not null default now(),
 primary key(user_id,month)
);
create table if not exists public.ryvo_pro_revenue_months(
 month date primary key,
 revenue_micro bigint not null,
 pool_micro bigint not null,
 members int not null,
 per_member_micro bigint not null,
 closed_at timestamptz not null default now()
);
create table if not exists public.ryvo_pro_revenue_shares(
 month date not null references public.ryvo_pro_revenue_months(month),
 user_id uuid not null references public.ryvo_pro_members(user_id),
 amount_micro bigint not null,
 primary key(month,user_id)
);
create table if not exists public.ryvo_pro_transfers(
 id uuid primary key default gen_random_uuid(),
 sender_id uuid not null references auth.users(id),
 recipient_id uuid not null references auth.users(id),
 to_handle text not null,
 amount_micro bigint not null check(amount_micro between 10000 and 10000000000),
 reference text not null unique,
 from_wallet text not null, to_wallet text not null,
 note text check(length(note)<=80),
 status text not null default 'pending' check(status in ('pending','sent')),
 signature text unique,
 created_at timestamptz not null default now(), sent_at timestamptz,
 check(sender_id<>recipient_id)
);
create index if not exists ryvo_pro_transfers_sender on public.ryvo_pro_transfers(sender_id,created_at desc);
create index if not exists ryvo_pro_transfers_recipient on public.ryvo_pro_transfers(recipient_id,created_at desc);
alter table public.ryvo_pro_settings enable row level security;
alter table public.ryvo_pro_payments enable row level security;
alter table public.ryvo_pro_members enable row level security;
alter table public.ryvo_pro_grants enable row level security;
alter table public.ryvo_pro_revenue_months enable row level security;
alter table public.ryvo_pro_revenue_shares enable row level security;
alter table public.ryvo_pro_transfers enable row level security;
revoke all on public.ryvo_pro_settings, public.ryvo_pro_payments, public.ryvo_pro_members, public.ryvo_pro_grants,
 public.ryvo_pro_revenue_months, public.ryvo_pro_revenue_shares, public.ryvo_pro_transfers from anon, authenticated;

-- A username is free when no member holds it and it isn't another player's profile name.
create or replace function public.ryvo_pro_handle_free(v_handle text, owner uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select v_handle ~ '^[a-z0-9_.]{3,20}$'
  and not exists(select 1 from public.ryvo_pro_members m where m.handle=v_handle and m.user_id<>owner)
  and not exists(select 1 from auth.users u where lower(u.raw_user_meta_data->>'username')=v_handle and u.id<>owner)
$$;

-- Ryvo's own revenue between two times: its share of paid entries plus launch fees.
create or replace function public.ryvo_pro_revenue(from_at timestamptz, to_at timestamptz) returns bigint
language sql stable security definer set search_path='' as $$
 select coalesce((select sum(case when s.economy_version=1 then s.ryvo_micro-s.referral_micro else s.ryvo_micro end)
   from public.ryvo_entry_splits s join public.ryvo_competition_payments p on p.id=s.payment_id
   where p.created_at>=from_at and p.created_at<to_at),0)
 + coalesce((select sum(p.amount_micro) from public.ryvo_competition_payments p
   where p.kind='launch' and p.status='paid' and p.created_at>=from_at and p.created_at<to_at),0)
$$;

-- Monthly credits that have come due, and calendar months that have ended.
create or replace function public.ryvo_pro_due() returns jsonb
language plpgsql security definer set search_path='' as $$
declare st public.ryvo_pro_settings; m record; k int; granted int:=0; mo date; v_rev bigint; v_pool bigint; v_n int; v_each bigint; closed int:=0; first_start timestamptz;
begin
 select * into st from public.ryvo_pro_settings where id=1;
 -- Month k of a membership starts (k-1) × 30 days after joining.
 for m in select * from public.ryvo_pro_members loop
  for k in 1..ceil(st.days/30.0)::int loop
   exit when m.starts_at+((k-1)*interval '30 days')>now() or m.starts_at+((k-1)*interval '30 days')>=m.ends_at;
   insert into public.ryvo_pro_grants(user_id,month,credits) values(m.user_id,k,st.monthly_credits) on conflict do nothing;
   if found then
    insert into public.wallets(user_id,credits) values(m.user_id,st.monthly_credits) on conflict(user_id) do update set credits=public.wallets.credits+excluded.credits;
    insert into public.wallet_entries(user_id,label,amount,currency,reference)
    values(m.user_id,'RYVO PRO · monthly credit ('||k||' of '||ceil(st.days/30.0)::int||')',st.monthly_credits,'RYVO','pro-credit:'||m.user_id||':'||k);
    granted:=granted+1;
   end if;
  end loop;
 end loop;
 -- Close each ended calendar month that any membership touched.
 select min(starts_at) into first_start from public.ryvo_pro_members;
 if first_start is not null then
  mo:=date_trunc('month',first_start at time zone 'UTC')::date;
  while (mo+interval '1 month') at time zone 'UTC'<=now() loop
   if not exists(select 1 from public.ryvo_pro_revenue_months where month=mo) then
    perform pg_advisory_xact_lock(hashtext('ryvo_pro_month'));
    if not exists(select 1 from public.ryvo_pro_revenue_months where month=mo) then
     select count(*) into v_n from public.ryvo_pro_members x
      where x.starts_at<(mo+interval '1 month') at time zone 'UTC' and x.ends_at>mo::timestamp at time zone 'UTC';
     v_rev:=public.ryvo_pro_revenue(mo::timestamp at time zone 'UTC',(mo+interval '1 month') at time zone 'UTC');
     v_pool:=floor(v_rev*st.revenue_percent/100);
     v_each:=case when v_n>0 then v_pool/v_n else 0 end;
     insert into public.ryvo_pro_revenue_months(month,revenue_micro,pool_micro,members,per_member_micro) values(mo,v_rev,v_pool,v_n,v_each);
     if v_each>0 then
      insert into public.ryvo_pro_revenue_shares(month,user_id,amount_micro)
      select mo,x.user_id,v_each from public.ryvo_pro_members x
       where x.starts_at<(mo+interval '1 month') at time zone 'UTC' and x.ends_at>mo::timestamp at time zone 'UTC';
      insert into public.ryvo_usdc_entries(user_id,amount_micro,kind,reference)
      select x.user_id,v_each,'earning','pro-revenue:'||to_char(mo,'YYYY-MM')||':'||x.user_id from public.ryvo_pro_revenue_shares x where x.month=mo;
      insert into public.ryvo_usdc_earnings(user_id,available_micro)
      select x.user_id,v_each from public.ryvo_pro_revenue_shares x where x.month=mo
      on conflict(user_id) do update set available_micro=public.ryvo_usdc_earnings.available_micro+excluded.available_micro;
     end if;
     closed:=closed+1;
    end if;
   end if;
   mo:=(mo+interval '1 month')::date;
  end loop;
 end if;
 return jsonb_build_object('granted',granted,'monthsClosed',closed);
end $$;

-- Service only: open a $10 PRO payment.
create or replace function public.ryvo_pro_prepare(actor uuid, v_handle text, ref text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare st public.ryvo_pro_settings; p public.ryvo_pro_payments; h text:=lower(trim(coalesce(v_handle,'')));
begin
 select * into st from public.ryvo_pro_settings where id=1;
 if exists(select 1 from public.ryvo_pro_members where user_id=actor) then raise exception 'You are already a RYVO PRO member.'; end if;
 if (select count(*) from public.ryvo_pro_members)>=st.seats then raise exception 'All % RYVO PRO seats are taken.', st.seats; end if;
 if not public.ryvo_pro_handle_free(h,actor) then raise exception 'That username isn''t available. Use 3 to 20 letters, numbers, dots or underscores.'; end if;
 update public.ryvo_pro_payments set status='expired' where user_id=actor and status='pending';
 insert into public.ryvo_pro_payments(user_id,amount_micro,reference,handle) values(actor,st.price_micro,ref,h) returning * into p;
 return jsonb_build_object('id',p.id,'amountMicro',p.amount_micro,'handle',h);
end $$;

-- Service only: record a confirmed PRO payment and hand out the perks.
create or replace function public.ryvo_pro_settle(payment uuid, sig text, v_wallet text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare p public.ryvo_pro_payments; st public.ryvo_pro_settings; v_seat int; h text; tp public.token_program;
begin
 select * into p from public.ryvo_pro_payments where id=payment for update;
 if not found then raise exception 'Payment not found.'; end if;
 if p.status in ('paid','refund_due') then return jsonb_build_object('status',p.status); end if;
 select * into st from public.ryvo_pro_settings where id=1;
 perform pg_advisory_xact_lock(hashtext('ryvo_pro_seat'));
 update public.ryvo_pro_payments set signature=sig, payer_wallet=v_wallet where id=p.id;
 select count(*) into v_seat from public.ryvo_pro_members;
 if v_seat>=st.seats or exists(select 1 from public.ryvo_pro_members where user_id=p.user_id) then
  update public.ryvo_pro_payments set status='refund_due' where id=p.id;
  return jsonb_build_object('status','refund_due');
 end if;
 -- Someone may have claimed the username meanwhile; the member then picks another.
 h:=case when public.ryvo_pro_handle_free(p.handle,p.user_id) then p.handle else null end;
 insert into public.ryvo_pro_members(user_id,seat,handle,wallet,payment_id,ends_at) values(p.user_id,v_seat+1,h,v_wallet,p.id,now()+st.days*interval '1 day');
 update public.ryvo_pro_payments set status='paid' where id=p.id;
 select * into tp from public.token_program where id=1 for update;
 if tp.distributed+st.join_tokens<=8000000 then
  update public.token_program set distributed=distributed+st.join_tokens where id=1;
  insert into public.wallets(user_id,tokens) values(p.user_id,st.join_tokens) on conflict(user_id) do update set tokens=public.wallets.tokens+excluded.tokens;
 end if;
 insert into public.ryvo_audit(actor,action,subject) values(p.user_id,'pro:join','seat '||(v_seat+1));
 perform public.ryvo_pro_due();
 return jsonb_build_object('status','paid','seat',v_seat+1,'handle',h);
end $$;

-- Service only: open a username transfer; returns where it goes.
create or replace function public.ryvo_pro_transfer_open(actor uuid, v_handle text, amount bigint, v_from text, v_note text, ref text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare me public.ryvo_pro_members; them public.ryvo_pro_members; t public.ryvo_pro_transfers;
begin
 select * into me from public.ryvo_pro_members where user_id=actor;
 if not found or me.ends_at<=now() then raise exception 'Sending by username is a RYVO PRO feature.'; end if;
 select * into them from public.ryvo_pro_members where handle=lower(trim(coalesce(v_handle,''))) and ends_at>now();
 if not found then raise exception 'No RYVO PRO member uses that username.'; end if;
 if them.user_id=actor then raise exception 'You can''t send to yourself.'; end if;
 if amount is null or amount<10000 or amount>10000000000 then raise exception 'Send from 0.01 to 10,000 USDC.'; end if;
 if v_from=them.wallet then raise exception 'That username receives at the wallet you are sending from.'; end if;
 insert into public.ryvo_pro_transfers(sender_id,recipient_id,to_handle,amount_micro,reference,from_wallet,to_wallet,note)
 values(actor,them.user_id,them.handle,amount,ref,v_from,them.wallet,nullif(trim(coalesce(v_note,'')),'')) returning * into t;
 return jsonb_build_object('id',t.id,'toWallet',t.to_wallet,'handle',t.to_handle,'amountMicro',t.amount_micro);
end $$;

create or replace function public.ryvo_pro_transfer_sent(transfer uuid, sig text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare t public.ryvo_pro_transfers;
begin
 update public.ryvo_pro_transfers set status='sent', signature=sig, sent_at=now() where id=transfer and status='pending' returning * into t;
 if not found then select * into t from public.ryvo_pro_transfers where id=transfer; end if;
 return jsonb_build_object('status',t.status,'signature',t.signature);
end $$;

-- Player-facing PRO calls.
create or replace function public.ryvo_pro(action text, payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); st public.ryvo_pro_settings; me public.ryvo_pro_members; h text; v_taken int;
begin
 select * into st from public.ryvo_pro_settings where id=1;
 select count(*) into v_taken from public.ryvo_pro_members;
 if action='seats' then
  return jsonb_build_object('seats',st.seats,'taken',v_taken,'left',greatest(0,st.seats-v_taken),'priceMicro',st.price_micro,
   'days',st.days,'monthlyCredits',st.monthly_credits,'joinTokens',st.join_tokens,'revenuePercent',st.revenue_percent);
 end if;
 if uid is null then raise exception 'Sign in to continue.'; end if;
 perform public.ryvo_pro_due();
 select * into me from public.ryvo_pro_members where user_id=uid;

 if action='state' then
  return jsonb_build_object('seats',st.seats,'left',greatest(0,st.seats-v_taken),'priceMicro',st.price_micro,
   'member',case when me.user_id is null then null else jsonb_build_object('seat',me.seat,'handle',me.handle,'wallet',me.wallet,
     'startsAt',me.starts_at,'endsAt',me.ends_at,'active',me.ends_at>now(),
     'creditMonths',(select count(*) from public.ryvo_pro_grants g where g.user_id=uid),
     'revenueMicro',coalesce((select sum(amount_micro) from public.ryvo_pro_revenue_shares r where r.user_id=uid),0)) end,
   'transfers',coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'out',t.sender_id=uid,'handle',case when t.sender_id=uid then t.to_handle else coalesce((select m.handle from public.ryvo_pro_members m where m.user_id=t.sender_id),'member') end,
      'amountMicro',t.amount_micro,'note',t.note,'signature',t.signature,'at',coalesce(t.sent_at,t.created_at)) order by coalesce(t.sent_at,t.created_at) desc)
     from (select * from public.ryvo_pro_transfers x where (x.sender_id=uid or x.recipient_id=uid) and x.status='sent' order by coalesce(x.sent_at,x.created_at) desc limit 20) t),'[]'));
 end if;

 if action='available' then
  h:=lower(trim(coalesce(payload->>'handle','')));
  return jsonb_build_object('handle',h,'free',public.ryvo_pro_handle_free(h,uid));
 end if;

 if action='lookup' then
  h:=lower(trim(coalesce(payload->>'handle','')));
  return (select jsonb_build_object('handle',m.handle,'name',coalesce(u.raw_user_meta_data->>'name',m.handle),'self',m.user_id=uid)
   from public.ryvo_pro_members m join auth.users u on u.id=m.user_id where m.handle=h and m.ends_at>now());
 end if;

 if action='set-handle' then
  if me.user_id is null then raise exception 'Join RYVO PRO to claim a username.'; end if;
  if me.handle is not null then raise exception 'Your RYVO username is already claimed.'; end if;
  h:=lower(trim(coalesce(payload->>'handle','')));
  if not public.ryvo_pro_handle_free(h,uid) then raise exception 'That username isn''t available. Use 3 to 20 letters, numbers, dots or underscores.'; end if;
  update public.ryvo_pro_members set handle=h where user_id=uid;
  return jsonb_build_object('handle',h);
 end if;
 raise exception 'Invalid request.';
end $$;

-- A friend's referral code, after sign-up and until the first paid entry.
create or replace function public.ryvo_apply_referral(code text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); h text:=lower(trim(coalesce(code,''))); own text; referrer uuid; existing text;
begin
 if uid is null then raise exception 'Sign in to add a referral code.'; end if;
 select via_username into existing from public.ryvo_referrals where referred_id=uid;
 if existing is not null then return jsonb_build_object('status','linked','username',existing); end if;
 if exists(select 1 from public.competition_entries where user_id=uid) then
  raise exception 'Referral codes can only be added before your first paid entry.'; end if;
 select lower(raw_user_meta_data->>'username') into own from auth.users where id=uid;
 if h !~ '^[a-z0-9_.]{3,24}$' then raise exception 'Enter your friend''s Ryvo username.'; end if;
 if h=own then raise exception 'You can''t use your own code.'; end if;
 select u.id into referrer from auth.users u where lower(u.raw_user_meta_data->>'username')=h and u.id<>uid order by u.created_at limit 1;
 if referrer is null then raise exception 'No player uses that code. Check the spelling.'; end if;
 insert into public.ryvo_referrals(referred_id,referrer_id,via_username) values(uid,referrer,h) on conflict do nothing;
 return jsonb_build_object('status','linked','username',h);
end $$;

create or replace function public.ryvo_my_referrer() returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('username',(select via_username from public.ryvo_referrals where referred_id=auth.uid()),
  'canAdd',not exists(select 1 from public.ryvo_referrals where referred_id=auth.uid()) and not exists(select 1 from public.competition_entries where user_id=auth.uid()))
$$;

revoke all on function public.ryvo_pro_handle_free(text,uuid), public.ryvo_pro_revenue(timestamptz,timestamptz), public.ryvo_pro_due(),
 public.ryvo_pro_prepare(uuid,text,text), public.ryvo_pro_settle(uuid,text,text), public.ryvo_pro_transfer_open(uuid,text,bigint,text,text,text),
 public.ryvo_pro_transfer_sent(uuid,text), public.ryvo_pro(text,jsonb), public.ryvo_apply_referral(text), public.ryvo_my_referrer() from public, anon, authenticated;
grant execute on function public.ryvo_pro(text,jsonb) to anon, authenticated;
grant execute on function public.ryvo_pro_due(), public.ryvo_apply_referral(text), public.ryvo_my_referrer() to authenticated;
grant execute on function public.ryvo_pro_prepare(uuid,text,text), public.ryvo_pro_settle(uuid,text,text), public.ryvo_pro_transfer_open(uuid,text,bigint,text,text,text),
 public.ryvo_pro_transfer_sent(uuid,text), public.ryvo_pro_due() to service_role;
grant select, update on public.ryvo_pro_payments, public.ryvo_pro_transfers to service_role;
grant select on public.ryvo_pro_members to service_role;
commit;

do $$ begin
 if exists(select 1 from pg_extension where extname='pg_cron') then
  perform cron.schedule('ryvo-pro-due','*/10 * * * *','select public.ryvo_pro_due()');
 end if;
exception when others then null;
end $$;
