-- Run after 202612080039_leaderboard_profiles.sql in Supabase SQL Editor.
-- Only the winners finish. A competition with N winner slots ends the moment
-- the Nth player completes their board (migration 37); nobody completes after
-- that. This closes the last gap: a board completed in the same instant the
-- last slot was taken (or after the round ended) is no longer recorded as a
-- finish. That player's board is converted at round end like every other
-- unfinished board: every 2 different pieces make 1 Universal piece.
-- Finishes already recorded after the winner slots filled are removed, so those
-- players count as unfinished. Pieces, prizes and balances are not changed.
begin;
do $$ begin
 if to_regprocedure('public.ryvo_end_when_won()') is null or to_regprocedure('public.ryvo_board_settle_player(text,uuid)') is null then
  raise exception 'Run migrations 37 and 38 in this Supabase project first.';
 end if;
end $$;

-- Record a finish only while a winner slot is open and the round is live.
create or replace function public.ryvo_board_check_finish(competition text, player uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c public.competitions; total int; owned int; v_place int; v_slots int; v_won int; f public.ryvo_board_finishers;
begin
 select * into f from public.ryvo_board_finishers where competition_id=competition and user_id=player;
 if found then return jsonb_build_object('place',f.place,'winner',f.winner); end if;
 select * into c from public.competitions where id=competition;
 total:=(c.definition->>'total')::int;
 select count(distinct p) into owned from public.player_boards b, unnest(b.pieces) p where b.competition_id=competition and b.user_id=player and p between 0 and total-1;
 if owned<total then return null; end if;
 -- Lock, then re-read: another player may have just taken the last slot.
 select * into c from public.competitions where id=competition for update;
 v_slots:=greatest(coalesce((c.definition->>'winners')::int,0),0);
 select count(*) into v_won from public.ryvo_board_finishers x where x.competition_id=competition and x.winner;
 if c.definition->>'status'<>'active' or (c.definition ? 'endsAt' and (c.definition->>'endsAt')::timestamptz<=now()) or v_won>=v_slots then
  return null;
 end if;
 select coalesce(max(x.place),0)+1 into v_place from public.ryvo_board_finishers x where x.competition_id=competition;
 insert into public.ryvo_board_finishers(competition_id,user_id,place,winner) values(competition,player,v_place,true) returning * into f;
 update public.competitions set definition=definition||jsonb_build_object('remaining',greatest(0,v_slots-v_won-1)) where id=competition;
 insert into public.ryvo_audit(actor,action,subject) values(player,'board:complete',competition||' #'||v_place);
 return jsonb_build_object('place',f.place,'winner',f.winner);
end $$;
revoke all on function public.ryvo_board_check_finish(text,uuid) from public, anon, authenticated;

-- Remove finishes recorded after the winner slots were full. Rounds already
-- settled convert those boards again under the unfinished-board rule.
create temp table late_finish on commit drop as
 select f.competition_id, f.user_id from public.ryvo_board_finishers f where not f.winner;
delete from public.ryvo_board_finishers f using late_finish l where f.competition_id=l.competition_id and f.user_id=l.user_id;
-- Rounds already settled: anyone not yet converted is converted now.
select public.ryvo_board_settle_player(l.competition_id,l.user_id) from late_finish l
 join public.ryvo_board_rounds_settled r on r.competition_id=l.competition_id;

commit;

-- Verify: finishers per competition never exceed its winner slots.
select c.definition->>'title' as title, (c.definition->>'winners')::int as winner_slots,
       (select count(*) from public.ryvo_board_finishers f where f.competition_id=c.id) as finishers,
       c.definition->>'status' as status
from public.competitions c where exists(select 1 from public.ryvo_board_finishers f where f.competition_id=c.id);
