-- Run after 202612070034_free_prize_pool.sql in Supabase SQL Editor.
-- Winners are paid the moment a competition is decided.
--
--  When     as soon as the last winner slot is filled (a player completes the
--           board in the final winning place), or the moment the round ends
--           if fewer players finished: whichever comes first.
--  How much the prize pool (the winners' share of every confirmed entry payment
--           plus any sponsored prize) is split equally between the winners.
--           Any leftover micro-USDC from rounding goes to 1st place.
--  Where    straight into each winner's RYVO Wallet in USDC (ledger kind
--           'earning', reference 'prize:<competition>:<place>'), available
--           to spend or withdraw immediately.
--  Once     each competition pays out once; payouts are recorded in
--           ryvo_prize_payouts and ryvo_prize_rounds.
--  No winner  if a round ends with no finishers, nothing moves; the round is
--           recorded so an administrator can decide what to do with the pool.
begin;
do $$ begin
 if to_regclass('public.ryvo_board_finishers') is null or to_regprocedure('public.ryvo_wallet_credit(uuid,bigint,text,text)') is null then
  raise exception 'Run the board and RYVO Wallet migrations (16, 17 and 19) in this Supabase project first.';
 end if;
end $$;

create table if not exists public.ryvo_prize_rounds(
 competition_id text primary key references public.competitions(id),
 pool_micro bigint not null check(pool_micro>=0),
 winners int not null check(winners>=0),
 reason text not null check(reason in ('slots-filled','round-ended','no-winner')),
 paid_at timestamptz not null default now()
);
create table if not exists public.ryvo_prize_payouts(
 competition_id text not null references public.competitions(id),
 user_id uuid not null references auth.users(id),
 place int not null,
 amount_micro bigint not null check(amount_micro>=0),
 created_at timestamptz not null default now(),
 primary key(competition_id,user_id)
);
alter table public.ryvo_prize_rounds enable row level security;
alter table public.ryvo_prize_payouts enable row level security;
revoke all on public.ryvo_prize_rounds, public.ryvo_prize_payouts from anon, authenticated;
-- Players may read their own prize payouts.
drop policy if exists "Players read their own prizes" on public.ryvo_prize_payouts;
create policy "Players read their own prizes" on public.ryvo_prize_payouts for select to authenticated using (user_id=auth.uid());
grant select on public.ryvo_prize_payouts to authenticated;

-- Pay one competition's winners, once, if it has been decided. Returns winners paid.
create or replace function public.ryvo_pay_prizes(competition text) returns int
language plpgsql security definer set search_path='' as $$
declare c public.competitions; v_slots int; v_won int; v_ended boolean; v_pool bigint; v_share bigint; v_rest bigint; w record; v_amount bigint;
begin
 if exists(select 1 from public.ryvo_prize_rounds where competition_id=competition) then return 0; end if;
 select * into c from public.competitions where id=competition for update;
 if not found or c.definition->>'status'='deleted' then return 0; end if;
 -- Re-check under the lock: another call may have just paid it.
 if exists(select 1 from public.ryvo_prize_rounds where competition_id=competition) then return 0; end if;

 v_slots:=greatest(coalesce((c.definition->>'winners')::int,0),0);
 select count(*) into v_won from public.ryvo_board_finishers f where f.competition_id=competition and f.winner;
 v_ended:=c.definition->>'status'='ended' or (c.definition ? 'endsAt' and (c.definition->>'endsAt')::timestamptz<=now());
 if not v_ended and (v_slots=0 or v_won<v_slots) then return 0; end if;

 v_pool:=coalesce((select sum(s.winners_micro) from public.ryvo_entry_splits s where s.competition_id=competition),0)
        +coalesce((c.definition->>'sponsorMicro')::bigint,0);

 if v_won=0 then
  insert into public.ryvo_prize_rounds(competition_id,pool_micro,winners,reason) values(competition,v_pool,0,'no-winner');
  insert into public.ryvo_audit(actor,action,subject) values(c.creator_id,'prize:unwon',competition||' · '||v_pool||' micro');
  return 0;
 end if;

 v_share:=v_pool/v_won; v_rest:=v_pool-v_share*v_won;
 for w in select f.user_id, f.place from public.ryvo_board_finishers f where f.competition_id=competition and f.winner order by f.place loop
  v_amount:=v_share+v_rest; v_rest:=0;
  insert into public.ryvo_prize_payouts(competition_id,user_id,place,amount_micro) values(competition,w.user_id,w.place,v_amount);
  if v_amount>0 then
   perform public.ryvo_wallet_credit(w.user_id,v_amount,'earning','prize:'||competition||':'||w.place);
  end if;
 end loop;

 insert into public.ryvo_prize_rounds(competition_id,pool_micro,winners,reason)
 values(competition,v_pool,v_won,case when v_won>=v_slots and v_slots>0 then 'slots-filled' else 'round-ended' end);
 update public.competitions set definition=definition||jsonb_build_object('prizePaid',true,'prizePaidAt',now(),'prizePaidMicro',v_pool)
 where id=competition;
 insert into public.ryvo_audit(actor,action,subject) values(c.creator_id,'prize:paid',competition||' · '||v_won||' winners · '||v_pool||' micro');
 return v_won;
end $$;
revoke all on function public.ryvo_pay_prizes(text) from public, anon, authenticated;

-- The last winning finish pays everyone at once.
create or replace function public.ryvo_prize_on_finish() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.winner then perform public.ryvo_pay_prizes(new.competition_id); end if;
 return new;
end $$;
drop trigger if exists ryvo_prize_on_finish on public.ryvo_board_finishers;
create trigger ryvo_prize_on_finish after insert on public.ryvo_board_finishers
 for each row execute function public.ryvo_prize_on_finish();

-- A round that ends (settled by the app on load, any board call, or pg_cron
-- every minute) pays whoever won.
create or replace function public.ryvo_prize_on_round_end() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 perform public.ryvo_pay_prizes(new.competition_id);
 return new;
end $$;
drop trigger if exists ryvo_prize_on_round_end on public.ryvo_board_rounds_settled;
create trigger ryvo_prize_on_round_end after insert on public.ryvo_board_rounds_settled
 for each row execute function public.ryvo_prize_on_round_end();

-- Pay competitions that were already decided before this migration.
select public.ryvo_pay_prizes(x.id) from public.competitions x
where x.definition->>'status'<>'deleted'
  and not exists(select 1 from public.ryvo_prize_rounds r where r.competition_id=x.id)
  and (x.definition->>'status'='ended'
       or (x.definition ? 'endsAt' and (x.definition->>'endsAt')::timestamptz<=now())
       or (select count(*) from public.ryvo_board_finishers f where f.competition_id=x.id and f.winner)>=greatest(coalesce((x.definition->>'winners')::int,0),1));

commit;

-- Verify: decided competitions and what each winner received.
select r.competition_id, r.reason, r.winners, r.pool_micro/1e6 as pool_usdc,
       (select jsonb_agg(jsonb_build_object('place',p.place,'usdc',p.amount_micro/1e6) order by p.place) from public.ryvo_prize_payouts p where p.competition_id=r.competition_id) as paid
from public.ryvo_prize_rounds r order by r.paid_at desc;
