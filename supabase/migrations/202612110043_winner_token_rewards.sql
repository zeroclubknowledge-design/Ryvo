-- Run after 202612110042_pro_activate_ryvy_avatars.sql in Supabase SQL Editor.
--
-- RYVO token rewards for winning boards (pre-launch distribution).
--
--  Every board a winner completes earns RYVO tokens. How many depends on when
--  the player first became a winner, and they keep that rate for every board
--  they win after:
--     winners      1 – 100      1,000 RYVO per winning board
--     winners    101 – 1,000      100 RYVO
--     winners  1,001 – 10,000      10 RYVO
--     winners 10,001 and up         1 RYVO
--  Rewards stop when 8,000,000 RYVO have been distributed (token_program), the
--  point at which the RYVO token launches on Solana.
--
--  Winners who already completed boards are credited by this migration, in the
--  order they finished.
begin;
do $$ begin
 if to_regclass('public.ryvo_board_finishers') is null or to_regclass('public.token_program') is null or to_regprocedure('public.ryvo_notify(uuid,text,text,text,text,text)') is null then
  raise exception 'Run the board and notification migrations (16 and 37) in this Supabase project first.';
 end if;
end $$;

-- Each player's winner number, fixed the first time they win.
create table if not exists public.ryvo_token_winners(
 user_id uuid primary key references auth.users(id) on delete cascade,
 winner_no int not null unique check(winner_no>=1),
 created_at timestamptz not null default now()
);
-- One reward per winning board.
create table if not exists public.ryvo_token_rewards(
 competition_id text not null,
 user_id uuid not null references auth.users(id) on delete cascade,
 tokens bigint not null check(tokens>=0),
 rate bigint not null,
 created_at timestamptz not null default now(),
 primary key(competition_id,user_id)
);
alter table public.ryvo_token_winners enable row level security;
alter table public.ryvo_token_rewards enable row level security;
revoke all on public.ryvo_token_winners, public.ryvo_token_rewards from anon, authenticated;

create or replace function public.ryvo_token_rate(winner_no int) returns bigint
language sql immutable set search_path='' as $$
 select case when winner_no<=100 then 1000 when winner_no<=1000 then 100 when winner_no<=10000 then 10 else 1 end::bigint
$$;

create or replace function public.ryvo_award_winner_tokens(cid text, target uuid) returns bigint
language plpgsql security definer set search_path='' as $$
declare tp public.token_program; n int; rate bigint; amount bigint; title text;
begin
 if exists(select 1 from public.ryvo_token_rewards where competition_id=cid and user_id=target) then return 0; end if;
 -- Serialise awards so winner numbers and the 8,000,000 cap stay exact.
 select * into tp from public.token_program where id=1 for update;
 select winner_no into n from public.ryvo_token_winners where user_id=target;
 if n is null then
  insert into public.ryvo_token_winners(user_id,winner_no)
  values(target,coalesce((select max(winner_no) from public.ryvo_token_winners),0)+1) returning winner_no into n;
 end if;
 rate:=public.ryvo_token_rate(n);
 amount:=least(rate,greatest(0,8000000-tp.distributed));
 insert into public.ryvo_token_rewards(competition_id,user_id,tokens,rate) values(cid,target,amount,rate);
 if amount>0 then
  update public.token_program set distributed=distributed+amount where id=1;
  insert into public.wallets(user_id,tokens) values(target,amount)
  on conflict(user_id) do update set tokens=public.wallets.tokens+excluded.tokens;
  select definition->>'title' into title from public.competitions where id=cid;
  perform public.ryvo_notify(target,'prize','+'||to_char(amount,'FM9,999,999')||' RYVO tokens',
   'For winning '||coalesce(title,'a competition')||'. Every board you win earns '||to_char(rate,'FM9,999')||' RYVO until 8,000,000 are distributed and RYVO launches on Solana.',
   '/wallet','tokens:'||cid||':'||target);
 end if;
 return amount;
end $$;
revoke all on function public.ryvo_award_winner_tokens(text,uuid) from public, anon, authenticated;
revoke all on function public.ryvo_token_rate(int) from public, anon, authenticated;

create or replace function public.ryvo_winner_tokens_trigger() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.winner then perform public.ryvo_award_winner_tokens(new.competition_id,new.user_id); end if;
 return new;
end $$;
drop trigger if exists ryvo_winner_tokens on public.ryvo_board_finishers;
create trigger ryvo_winner_tokens after insert or update of winner on public.ryvo_board_finishers
 for each row execute function public.ryvo_winner_tokens_trigger();

-- What a player earned for one competition, plus their rate and the programme's progress.
create or replace function public.ryvo_token_reward(cid text) returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object(
  'tokens',(select tokens from public.ryvo_token_rewards where competition_id=cid and user_id=auth.uid()),
  'rate',(select public.ryvo_token_rate(winner_no) from public.ryvo_token_winners where user_id=auth.uid()),
  'winnerNo',(select winner_no from public.ryvo_token_winners where user_id=auth.uid()),
  'distributed',(select distributed from public.token_program where id=1),
  'cap',8000000)
$$;
revoke all on function public.ryvo_token_reward(text) from public, anon;
grant execute on function public.ryvo_token_reward(text) to authenticated;

-- Credit winners who already completed boards, in the order they finished.
do $$ declare r record; begin
 for r in select competition_id, user_id from public.ryvo_board_finishers where winner order by completed_at, place loop
  perform public.ryvo_award_winner_tokens(r.competition_id, r.user_id);
 end loop;
end $$;

commit;

-- Verify: winners credited and the distribution so far.
select w.winner_no, coalesce(u.raw_user_meta_data->>'username','player') as player, public.ryvo_token_rate(w.winner_no) as rate,
       (select sum(tokens) from public.ryvo_token_rewards r where r.user_id=w.user_id) as tokens_earned,
       (select distributed from public.token_program where id=1) as distributed_total
from public.ryvo_token_winners w left join auth.users u on u.id=w.user_id order by w.winner_no limit 50;
