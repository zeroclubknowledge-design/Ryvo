-- Run in Supabase SQL Editor after 202611280015_economic_phases.sql.
-- Live board play. The board page reads and plays through ryvo_board().
--
--  Supply   every piece of a competition has as many copies as it has player
--           places. Draws take a random copy from what's left, so common and
--           rare pieces follow the real remaining stock.
--  Draws    open once every place is filled (status 'active') and close when
--           the month ends. Price in RYVO Credit: one full set of draws costs
--           exactly the entry's credit (fee × 10 r/), spread evenly.
--  Boards   player_boards.pieces holds every copy a player owns (duplicates
--           included); the board shows the unique pieces.
--  Universal a Universal piece fills one missing slot on a live board.
--  Finish   the first players to own every piece take the winner slots, in
--           order; the finish is recorded with its place.
begin;
do $$ begin
 if to_regclass('public.player_boards') is null or to_regclass('public.competition_entries') is null or to_regclass('public.ryvo_universal_entitlements') is null then
  raise exception 'Run the earlier migrations (through 202611280015_economic_phases.sql) in this Supabase project first.';
 end if;
end $$;

create table if not exists public.ryvo_board_supply(
 competition_id text not null references public.competitions(id),
 piece int not null check(piece>=0),
 remaining int not null check(remaining>=0),
 primary key(competition_id,piece)
);
create table if not exists public.ryvo_board_draws(
 id uuid primary key default gen_random_uuid(),
 competition_id text not null references public.competitions(id),
 user_id uuid not null references auth.users(id),
 piece int not null,
 price bigint not null,
 source text not null default 'draw' check(source in ('draw','universal')),
 request_id text not null unique,
 created_at timestamptz not null default now()
);
create index if not exists ryvo_board_draws_player on public.ryvo_board_draws(competition_id,user_id);
create table if not exists public.ryvo_board_finishers(
 competition_id text not null references public.competitions(id),
 user_id uuid not null references auth.users(id),
 place int not null,
 winner boolean not null,
 completed_at timestamptz not null default now(),
 primary key(competition_id,user_id),
 unique(competition_id,place)
);
alter table public.ryvo_board_supply enable row level security;
alter table public.ryvo_board_draws enable row level security;
alter table public.ryvo_board_finishers enable row level security;
revoke all on public.ryvo_board_supply, public.ryvo_board_draws, public.ryvo_board_finishers from anon, authenticated;

-- Create a competition's supply on first use: capacity copies of each piece,
-- less any copies players already hold.
create or replace function public.ryvo_board_supply_ready(competition text) returns void
language plpgsql security definer set search_path='' as $$
declare c public.competitions; total int; cap int;
begin
 if exists(select 1 from public.ryvo_board_supply where competition_id=competition) then return; end if;
 select * into c from public.competitions where id=competition;
 total:=(c.definition->>'total')::int; cap:=(c.definition->>'capacity')::int;
 insert into public.ryvo_board_supply(competition_id,piece,remaining)
 select competition, g.i, greatest(0, cap - coalesce((select count(*) from public.player_boards b, unnest(b.pieces) p where b.competition_id=competition and p=g.i),0))
 from generate_series(0,total-1) g(i)
 on conflict do nothing;
end $$;

-- Record a finish when a player first owns every piece.
create or replace function public.ryvo_board_check_finish(competition text, player uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c public.competitions; total int; owned int; place int; f public.ryvo_board_finishers;
begin
 select * into f from public.ryvo_board_finishers where competition_id=competition and user_id=player;
 if found then return jsonb_build_object('place',f.place,'winner',f.winner); end if;
 select * into c from public.competitions where id=competition;
 total:=(c.definition->>'total')::int;
 select count(distinct p) into owned from public.player_boards b, unnest(b.pieces) p where b.competition_id=competition and b.user_id=player and p between 0 and total-1;
 if owned<total then return null; end if;
 perform 1 from public.competitions where id=competition for update;
 select coalesce(max(x.place),0)+1 into place from public.ryvo_board_finishers x where x.competition_id=competition;
 insert into public.ryvo_board_finishers(competition_id,user_id,place,winner) values(competition,player,place,place<=(c.definition->>'winners')::int) returning * into f;
 update public.competitions set definition=definition||jsonb_build_object('remaining',greatest(0,(definition->>'winners')::int-(select count(*) from public.ryvo_board_finishers x where x.competition_id=competition and x.winner)))
 where id=competition;
 insert into public.ryvo_audit(actor,action,subject) values(player,'board:complete',competition||' #'||place);
 return jsonb_build_object('place',f.place,'winner',f.winner);
end $$;

create or replace function public.ryvo_board(action text, payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); cid text:=payload->>'competitionId'; c public.competitions; total int; fee int; entry bigint;
 live boolean; ended boolean; joined boolean; draws int; v_price bigint; v_pieces int[]; ticket bigint; cursor_ bigint; picked int; s record;
 v_credits bigint; e public.ryvo_universal_entitlements; slot int; finish jsonb; title text;
begin
 select * into c from public.competitions where id=cid and published;
 if not found then raise exception 'This competition is unavailable.'; end if;
 total:=(c.definition->>'total')::int; fee:=(c.definition->>'fee')::int; entry:=fee::bigint*10; title:=c.definition->>'title';
 ended:=c.definition->>'status'='ended' or (c.definition ? 'endsAt' and (c.definition->>'endsAt')::timestamptz<now());
 live:=c.definition->>'status'='active' and not ended;
 joined:=uid is not null and exists(select 1 from public.competition_entries where competition_id=cid and user_id=uid);
 draws:=coalesce((select count(*) from public.ryvo_board_draws where competition_id=cid and user_id=uid and source='draw'),0);
 -- Integer pricing: draws spread the entry credit evenly over one full set.
 v_price:=floor(entry::numeric/total)+case when draws%total<entry%total then 1 else 0 end;

 if action='state' then
  select b.pieces into v_pieces from public.player_boards b where b.competition_id=cid and b.user_id=uid;
  return jsonb_build_object(
   'joined',joined,'live',live,'ended',ended,'status',case when ended then 'ended' else c.definition->>'status' end,
   'endsAt',c.definition->>'endsAt','pieces',to_jsonb(coalesce(v_pieces,'{}'::int[])),'draws',draws,'price',v_price,
   'credits',coalesce((select w.credits from public.wallets w where w.user_id=uid),0),
   'remaining',coalesce((select sum(remaining) from public.ryvo_board_supply where competition_id=cid),(c.definition->>'capacity')::bigint*total),
   'universal',coalesce((select count(*) from public.ryvo_universal_entitlements x where x.user_id=uid and x.redeemed_at is null and x.expires_at>now()),0),
   'finish',(select jsonb_build_object('place',f.place,'winner',f.winner,'completedAt',f.completed_at) from public.ryvo_board_finishers f where f.competition_id=cid and f.user_id=uid),
   'leaders',coalesce((select jsonb_agg(row_to_json(l) order by l.place nulls last, l.unique_pieces desc, l.updated) from (
     select coalesce(u.raw_user_meta_data->>'username','Player') as name, b.user_id=uid as you,
      (select count(distinct p) from unnest(b.pieces) p where p between 0 and total-1) as unique_pieces,
      f.place, f.winner, coalesce(f.completed_at,(select max(d.created_at) from public.ryvo_board_draws d where d.competition_id=cid and d.user_id=b.user_id)) as updated
     from public.player_boards b join auth.users u on u.id=b.user_id
     left join public.ryvo_board_finishers f on f.competition_id=cid and f.user_id=b.user_id
     where b.competition_id=cid order by f.place nulls last, unique_pieces desc limit 20) l),'[]'));
 end if;

 if uid is null then raise exception 'Sign in to continue.'; end if;
 if not joined then raise exception 'Join this competition to play its board.'; end if;
 if ended then raise exception 'This competition has ended.'; end if;
 if not live then raise exception 'Draws open when every place is filled.'; end if;
 if coalesce(payload->>'requestId','') !~ '^[A-Za-z0-9-]{8,64}$' then raise exception 'Invalid request.'; end if;
 -- The same request twice (a double tap, a retry) returns the first result.
 select d.piece into picked from public.ryvo_board_draws d where d.request_id=uid::text||':'||(payload->>'requestId');
 if found then return jsonb_build_object('piece',picked,'repeat',true); end if;

 if action='draw' then
  select w.credits into v_credits from public.wallets w where w.user_id=uid for update;
  if coalesce(v_credits,0)<v_price then raise exception 'You need % r/ for this draw. You have % r/.', v_price, coalesce(v_credits,0); end if;
  perform public.ryvo_board_supply_ready(cid);
  perform 1 from public.ryvo_board_supply where competition_id=cid for update;
  select sum(remaining) into ticket from public.ryvo_board_supply where competition_id=cid;
  if coalesce(ticket,0)<1 then raise exception 'Every piece in this competition has been drawn.'; end if;
  -- Uniform over the remaining physical copies.
  ticket:=floor(random()*ticket); cursor_:=0;
  for s in select piece, remaining from public.ryvo_board_supply where competition_id=cid and remaining>0 order by piece loop
   if ticket<cursor_+s.remaining then picked:=s.piece; exit; end if;
   cursor_:=cursor_+s.remaining;
  end loop;
  update public.ryvo_board_supply set remaining=remaining-1 where competition_id=cid and piece=picked;
  update public.wallets set credits=credits-v_price where user_id=uid;
  update public.player_boards set pieces=array_append(pieces,picked) where competition_id=cid and user_id=uid;
  insert into public.ryvo_board_draws(competition_id,user_id,piece,price,request_id) values(cid,uid,picked,v_price,uid::text||':'||(payload->>'requestId'));
  insert into public.wallet_entries(user_id,label,amount,currency,reference) values(uid,'Piece draw #'||lpad((picked+1)::text,2,'0')||' · '||title,-v_price,'RYVO','draw:'||uid::text||':'||(payload->>'requestId'));
  finish:=public.ryvo_board_check_finish(cid,uid);
  return jsonb_build_object('piece',picked,'price',v_price,'finish',finish);
 end if;

 if action='use-universal' then
  slot:=(payload->>'piece')::int;
  if slot is null or slot<0 or slot>=total then raise exception 'Choose a missing piece.'; end if;
  if exists(select 1 from public.player_boards b where b.competition_id=cid and b.user_id=uid and slot=any(b.pieces)) then raise exception 'You already have that piece. Choose a missing one.'; end if;
  select * into e from public.ryvo_universal_entitlements x where x.user_id=uid and x.redeemed_at is null and x.expires_at>now() order by x.expires_at limit 1 for update;
  if not found then raise exception 'You have no Universal piece available.'; end if;
  update public.ryvo_universal_entitlements set redeemed_at=now(), redeemed_for='board' where id=e.id;
  update public.player_boards set pieces=array_append(pieces,slot) where competition_id=cid and user_id=uid;
  insert into public.ryvo_board_draws(competition_id,user_id,piece,price,source,request_id) values(cid,uid,slot,0,'universal',uid::text||':'||(payload->>'requestId'));
  finish:=public.ryvo_board_check_finish(cid,uid);
  return jsonb_build_object('piece',slot,'finish',finish);
 end if;
 raise exception 'Invalid request.';
end $$;

revoke all on function public.ryvo_board(text,jsonb), public.ryvo_board_supply_ready(text), public.ryvo_board_check_finish(text,uuid) from public, anon, authenticated;
grant execute on function public.ryvo_board(text,jsonb) to authenticated;
commit;
