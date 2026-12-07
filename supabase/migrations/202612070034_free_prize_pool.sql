-- Run after 202612070033_required_task_proof.sql in Supabase SQL Editor.
-- Free joins only update a competition's seat count, so a free competition's
-- stored prize stayed at its creation value (0) even with a sponsored prize.
-- Once every seat filled and the round started, cards read that 0.
-- This keeps the stored prize of free competitions at the paid-in winners'
-- share plus the sponsored prize whenever the seat count changes, and repairs
-- existing rows. Paid competitions are untouched: their payment settlement
-- already writes the full pool. Balances and entries are not changed.
begin;

create or replace function public.ryvo_free_prize_pool() returns trigger
language plpgsql set search_path='' as $$
declare v_pool numeric;
begin
 if coalesce((new.definition->>'fee')::numeric,0)=0
    and (new.definition->>'joined') is distinct from (old.definition->>'joined') then
  v_pool:=floor(coalesce((new.definition->>'fundedWinnerMicro')::bigint,0)/10000.0)
         +floor(coalesce((new.definition->>'sponsorMicro')::bigint,0)/10000.0);
  if v_pool>coalesce((new.definition->>'prize')::numeric,0) then
   new.definition:=new.definition||jsonb_build_object('prize',v_pool);
  end if;
 end if;
 return new;
end $$;

drop trigger if exists ryvo_free_prize_pool on public.competitions;
create trigger ryvo_free_prize_pool before update of definition on public.competitions
 for each row execute function public.ryvo_free_prize_pool();

-- Repair free competitions that already have players.
update public.competitions
set definition=definition||jsonb_build_object('prize',
  floor(coalesce((definition->>'fundedWinnerMicro')::bigint,0)/10000.0)
 +floor(coalesce((definition->>'sponsorMicro')::bigint,0)/10000.0))
where coalesce((definition->>'fee')::numeric,0)=0
  and coalesce((definition->>'joined')::int,0)>0
  and floor(coalesce((definition->>'fundedWinnerMicro')::bigint,0)/10000.0)
     +floor(coalesce((definition->>'sponsorMicro')::bigint,0)/10000.0)
     >coalesce((definition->>'prize')::numeric,0);

commit;

-- Verify: every free competition with players shows its sponsored prize.
select definition->>'title' as title, definition->>'status' as status,
       (definition->>'joined')::int as joined, (definition->>'prize')::numeric as prize,
       floor(coalesce((definition->>'sponsorMicro')::bigint,0)/10000.0) as sponsored
from public.competitions
where coalesce((definition->>'fee')::numeric,0)=0
order by definition->>'title';
