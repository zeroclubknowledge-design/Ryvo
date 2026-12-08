-- Run after 202612070036_free_third_draws.sql in Supabase SQL Editor.
-- A competition ends the moment its winner slots fill, and players, merchants
-- and admins get notifications for the moments that need them.
--
--  Ends      when the last winner slot is filled the competition is marked
--            ended at once: the board stops selling draws, shows "Round
--            ended", unfinished boards are settled and the winners are paid
--            (migration 35). Competitions that already filled their winner
--            slots are ended by this migration.
--  Notices   one feed per player (ryvo_notices), read through ryvo_notices():
--             · a competition you joined has ended
--             · you won a prize (USDC in your RYVO Wallet)
--             · your withdrawal was requested, and when it was sent
--             · P2P cash-out: the merchant is told to pay you; you are told
--               the merchant says the money is sent; the merchant is told
--               their USDC is on its way to their wallet, and when it is sent
--             · admins: every payout waiting to be sent from the treasury
--               (player withdrawals to Phantom, merchant USDC), and disputes.
--  Balances and payouts are not changed by this migration.
begin;
do $$ begin
 if to_regprocedure('public.ryvo_pay_prizes(text)') is null or to_regprocedure('public.ryvo_board_settle(text)') is null
    or to_regclass('public.ryvo_treasury_payouts') is null or to_regclass('public.ryvo_merchant_orders') is null then
  raise exception 'Run migrations 11, 17, 19 and 35 in this Supabase project first.';
 end if;
end $$;

create table if not exists public.ryvo_notices(
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete cascade,
 kind text not null check(kind in ('round','prize','wallet','p2p','admin')),
 title text not null check(length(title) between 1 and 200),
 body text not null default '' check(length(body)<=500),
 href text check(href ~ '^/[A-Za-z0-9/_?=&.-]*$'),
 ref text not null unique,
 created_at timestamptz not null default now(),
 read_at timestamptz
);
create index if not exists ryvo_notices_inbox on public.ryvo_notices(user_id,created_at desc);
alter table public.ryvo_notices enable row level security;
revoke all on public.ryvo_notices from anon, authenticated;

create or replace function public.ryvo_notify(target uuid, v_kind text, v_title text, v_body text, v_href text, v_ref text) returns void
language sql security definer set search_path='' as $$
 insert into public.ryvo_notices(user_id,kind,title,body,href,ref)
 select target, v_kind, left(v_title,200), left(coalesce(v_body,''),500), v_href, v_ref
 where target is not null
 on conflict (ref) do nothing
$$;
revoke all on function public.ryvo_notify(uuid,text,text,text,text,text) from public, anon, authenticated;

create or replace function public.ryvo_notify_admins(v_title text, v_body text, v_href text, v_ref text) returns void
language sql security definer set search_path='' as $$
 select public.ryvo_notify(s.user_id,'admin',v_title,v_body,v_href,v_ref||':'||s.user_id)
 from public.ryvo_staff s where s.role='admin'
$$;
revoke all on function public.ryvo_notify_admins(text,text,text,text) from public, anon, authenticated;

create or replace function public.ryvo_usdc_text(micro bigint) returns text
language sql immutable set search_path='' as $$ select to_char(micro/1e6,'FM999,999,990.00')||' USDC' $$;
revoke all on function public.ryvo_usdc_text(bigint) from public, anon, authenticated;

-- Read and clear the feed.
create or replace function public.ryvo_notices(action text, payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid();
begin
 if uid is null then raise exception 'Sign in to see your notifications.' using errcode='42501'; end if;
 if action='read' then
  update public.ryvo_notices set read_at=now() where user_id=uid and read_at is null
   and (payload->>'id' is null or id::text=payload->>'id');
 elsif action<>'list' then raise exception 'Unknown notification action.';
 end if;
 return jsonb_build_object(
  'unread',(select count(*) from public.ryvo_notices where user_id=uid and read_at is null),
  'items',coalesce((select jsonb_agg(jsonb_build_object('id',n.id,'kind',n.kind,'title',n.title,'body',n.body,'href',n.href,'createdAt',n.created_at,'readAt',n.read_at) order by n.created_at desc)
   from (select * from public.ryvo_notices where user_id=uid order by created_at desc limit 60) n),'[]'::jsonb));
end $$;
revoke all on function public.ryvo_notices(text,jsonb) from public, anon;
grant execute on function public.ryvo_notices(text,jsonb) to authenticated;

-- End a competition as soon as every winner slot is taken.
create or replace function public.ryvo_end_when_won() returns trigger
language plpgsql security definer set search_path='' as $$
declare c public.competitions; v_slots int; v_won int;
begin
 if not new.winner then return new; end if;
 select * into c from public.competitions where id=new.competition_id for update;
 if not found or c.definition->>'status' in ('ended','deleted') then return new; end if;
 v_slots:=coalesce((c.definition->>'winners')::int,0);
 select count(*) into v_won from public.ryvo_board_finishers f where f.competition_id=new.competition_id and f.winner;
 if v_slots<1 or v_won<v_slots then return new; end if;
 update public.competitions set definition=definition||jsonb_build_object('status','ended','endedAt',now(),'endReason','winners','remaining',0)
 where id=new.competition_id;
 perform public.ryvo_board_settle(new.competition_id);
 return new;
end $$;
drop trigger if exists ryvo_end_when_won on public.ryvo_board_finishers;
create trigger ryvo_end_when_won after insert on public.ryvo_board_finishers
 for each row execute function public.ryvo_end_when_won();

-- Players hear when a competition they joined ends.
create or replace function public.ryvo_notice_round_end() returns trigger
language plpgsql security definer set search_path='' as $$
declare v_title text:=coalesce(new.definition->>'title','Your competition');
begin
 if new.definition->>'status'='ended' and (old.definition->>'status') is distinct from 'ended' then
  perform public.ryvo_notify(e.user_id,'round',
   v_title||' has ended',
   case when new.definition->>'endReason'='winners' then 'Every winner slot is filled. See the final board and results.' else 'The round is over. See the final board and results.' end,
   '/board/'||new.id,'round-end:'||new.id||':'||e.user_id)
  from public.competition_entries e where e.competition_id=new.id;
 end if;
 return new;
end $$;
drop trigger if exists ryvo_notice_round_end on public.competitions;
create trigger ryvo_notice_round_end after update of definition on public.competitions
 for each row execute function public.ryvo_notice_round_end();

-- Winners hear what they won.
create or replace function public.ryvo_notice_prize() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.amount_micro>0 then
  perform public.ryvo_notify(new.user_id,'prize',
   'You won '||public.ryvo_usdc_text(new.amount_micro),
   'Place '||new.place||' in '||coalesce((select definition->>'title' from public.competitions where id=new.competition_id),'a competition')||'. It’s in your RYVO Wallet now, ready to withdraw.',
   '/wallet','prize:'||new.competition_id||':'||new.user_id);
 end if;
 return new;
end $$;
drop trigger if exists ryvo_notice_prize on public.ryvo_prize_payouts;
create trigger ryvo_notice_prize after insert on public.ryvo_prize_payouts
 for each row execute function public.ryvo_notice_prize();

-- Treasury payouts: admins are told what to send; the receiver is told when it's sent.
create or replace function public.ryvo_notice_payout() returns trigger
language plpgsql security definer set search_path='' as $$
declare v_who text; v_amount text:=public.ryvo_usdc_text(new.amount_micro);
begin
 v_who:=coalesce((select coalesce(nullif(u.raw_user_meta_data->>'username',''),'player') from auth.users u where u.id=new.user_id),'player');
 if tg_op='INSERT' and new.status='queued' then
  perform public.ryvo_notify_admins(
   case new.kind when 'withdraw' then 'Withdrawal to send: '||v_amount when 'cashout' then 'Merchant payout to send: '||v_amount else 'Payout to send: '||v_amount end,
   '@'||v_who||' · to Phantom wallet '||left(new.wallet,4)||'…'||right(new.wallet,4)||coalesce(' ('||nullif(new.phantom_username,'')||')','')||'.',
   '/admin/p2p','payout-queued:'||new.id);
  if new.kind='withdraw' then
   perform public.ryvo_notify(new.user_id,'wallet','Withdrawal requested: '||v_amount,
    'An admin will send it to your Phantom wallet '||left(new.wallet,4)||'…'||right(new.wallet,4)||'.','/wallet','withdraw-queued:'||new.id);
  elsif new.kind='cashout' then
   perform public.ryvo_notify(new.user_id,'p2p',v_amount||' is on its way to you',
    'The player confirmed your payment. An admin will send the USDC to your Phantom wallet '||left(new.wallet,4)||'…'||right(new.wallet,4)||'.','/merchant/crypto','cashout-queued:'||new.id);
  end if;
 elsif tg_op='UPDATE' and new.status='paid' and old.status<>'paid' then
  perform public.ryvo_notify(new.user_id,case when new.kind='cashout' then 'p2p' else 'wallet' end,
   v_amount||' sent to your Phantom wallet',
   'It was sent to '||left(new.wallet,4)||'…'||right(new.wallet,4)||'. It can take a minute to show in Phantom.',
   case when new.kind='cashout' then '/merchant/crypto' else '/wallet' end,'payout-paid:'||new.id);
 end if;
 return new;
end $$;
drop trigger if exists ryvo_notice_payout on public.ryvo_treasury_payouts;
create trigger ryvo_notice_payout after insert or update of status on public.ryvo_treasury_payouts
 for each row execute function public.ryvo_notice_payout();

-- P2P cash-outs: each side hears when it's their move.
create or replace function public.ryvo_notice_cashout() returns trigger
language plpgsql security definer set search_path='' as $$
declare v_amount text:=public.ryvo_usdc_text(new.amount_micro);
 v_fiat text:=new.currency||' '||to_char(new.fiat_minor/100.0,'FM999,999,999,990.00');
begin
 if new.kind<>'cashout' or (tg_op='UPDATE' and new.status is not distinct from old.status) then return new; end if;
 if new.status='awaiting_merchant' then
  perform public.ryvo_notify(new.merchant_id,'p2p','Pay a player '||v_fiat,
   'A player is cashing out '||v_amount||'. Send '||v_fiat||' to '||new.account_name||' ('||new.bank_name||'), then mark it sent.',
   '/merchant/crypto','cashout-pay:'||new.id);
 elsif new.status='fiat_sent' then
  perform public.ryvo_notify(new.user_id,'p2p','Your merchant sent '||v_fiat,
   'Check your bank account, then confirm you received it so the merchant gets the '||v_amount||'.',
   '/wallet/p2p','cashout-sent:'||new.id);
 elsif new.status='completed' then
  perform public.ryvo_notify(new.user_id,'p2p','Cash-out complete',
   'You received '||v_fiat||' for '||v_amount||'.','/wallet/p2p','cashout-done:'||new.id);
 elsif new.status='disputed' then
  perform public.ryvo_notify_admins('P2P cash-out disputed',v_amount||' · '||v_fiat||'. Review it in the P2P desk.','/admin/p2p','cashout-dispute:'||new.id);
 elsif new.status in ('refunded','cancelled','expired') and tg_op='UPDATE' then
  perform public.ryvo_notify(new.user_id,'p2p','Cash-out '||new.status,
   'Nothing was paid out, and the '||v_amount||' you put in has been returned.','/wallet/p2p','cashout-closed:'||new.id);
 end if;
 return new;
end $$;
drop trigger if exists ryvo_notice_cashout on public.ryvo_merchant_orders;
create trigger ryvo_notice_cashout after insert or update of status on public.ryvo_merchant_orders
 for each row execute function public.ryvo_notice_cashout();

-- End competitions whose winner slots were already full.
do $$ declare k record; begin
 for k in select x.id from public.competitions x
  where x.definition->>'status' not in ('ended','deleted') and coalesce((x.definition->>'winners')::int,0)>0
    and (select count(*) from public.ryvo_board_finishers f where f.competition_id=x.id and f.winner)>=(x.definition->>'winners')::int loop
  update public.competitions set definition=definition||jsonb_build_object('status','ended','endedAt',now(),'endReason','winners','remaining',0) where id=k.id;
  perform public.ryvo_board_settle(k.id);
  perform public.ryvo_pay_prizes(k.id);
 end loop;
end $$;

-- Tell admins about payouts already waiting.
select public.ryvo_notify_admins('Payout to send: '||public.ryvo_usdc_text(p.amount_micro),
  'Waiting since '||to_char(p.created_at,'DD Mon')||' · to Phantom wallet '||left(p.wallet,4)||'…'||right(p.wallet,4)||'.','/admin/p2p','payout-queued:'||p.id)
from public.ryvo_treasury_payouts p where p.status='queued';

commit;

-- Verify: ended competitions and the notices each one sent.
select c.definition->>'title' as title, c.definition->>'status' as status, c.definition->>'endReason' as reason,
       (select count(*) from public.ryvo_notices n where n.ref like 'round-end:'||c.id||':%') as players_told,
       (select count(*) from public.ryvo_prize_payouts p where p.competition_id=c.id) as winners_paid
from public.competitions c where c.definition->>'status'='ended';
