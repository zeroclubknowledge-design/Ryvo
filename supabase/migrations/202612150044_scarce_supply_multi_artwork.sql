-- Run in Supabase SQL Editor after migrations through 202612080040_no_finish_after_winners.sql.
-- Scarce supply and up to three artworks per competition.
--
--  Supply      each piece now has as many copies as HALF the players (rounded
--              up), not one per player. Pieces in a game = pieces per artwork
--              × artworks × ceil(players ÷ 2). Not every player can finish, so
--              pieces are scarce. This applies to every competition whose
--              supply hasn't been created yet (supply is created at its first
--              draw); rounds already drawing keep the copies they have.
--  Artworks    creators upload 1 to 3 artworks. Each is split into the same
--              number of pieces (10–50). definition.total is every piece in
--              play (pieces per artwork × artworks), definition.artPieces the
--              pieces in one artwork, and definition.extraArtworks the storage
--              paths of artworks 2 and 3 (artwork 1 stays artworkKey). Piece p
--              belongs to artwork floor(p ÷ artPieces).
--  Winning     the first players to complete ANY one of the artworks take the
--              winner slots, in order. The finish records which artwork.
--  Launch fee  "pieces in play" follows the new supply: copies × all pieces.
-- Older competitions (no artPieces) are one artwork: artPieces = total.
-- Safe to run again.
begin;
do $$ begin
 -- What this migration uses: board play (16), Universal pricing and the secure
 -- picker (26), free draws (36), round-end settlement with spares (38).
 if to_regprocedure('public.ryvo_board_take(text)') is null or to_regprocedure('public.ryvo_universal_credit_price(jsonb)') is null
  or to_regprocedure('public.ryvo_free_draws(jsonb)') is null or to_regprocedure('public.ryvo_board_settle(text)') is null
  or not exists(select 1 from information_schema.columns where table_schema='public' and table_name='ryvo_board_settlements' and column_name='spare_pieces') then
  raise exception 'Run migrations through 202612080040_no_finish_after_winners.sql in this Supabase project first.';
 end if;
end $$;

alter table public.ryvo_board_finishers add column if not exists artwork int;

-- Copies of each piece: half the players, rounded up (at least 1).
create or replace function public.ryvo_piece_copies(cap int) returns int
language sql immutable set search_path='' as $$ select greatest(1,ceil(greatest(coalesce(cap,0),0)/2.0)::int) $$;
-- Pieces in one artwork of a competition.
create or replace function public.ryvo_art_pieces(d jsonb) returns int
language sql immutable set search_path='' as $$
 select greatest(1,coalesce(nullif((d->>'artPieces')::int,0),(d->>'total')::int,1)) $$;
revoke all on function public.ryvo_piece_copies(int), public.ryvo_art_pieces(jsonb) from public, anon, authenticated;

-- Supply: half the players' worth of copies of every piece.
create or replace function public.ryvo_board_supply_ready(competition text) returns void
language plpgsql security definer set search_path='' as $$
declare c public.competitions; total int; copies int;
begin
 if exists(select 1 from public.ryvo_board_supply where competition_id=competition) then return; end if;
 select * into c from public.competitions where id=competition;
 total:=(c.definition->>'total')::int; copies:=public.ryvo_piece_copies((c.definition->>'capacity')::int);
 insert into public.ryvo_board_supply(competition_id,piece,remaining)
 select competition, g.i, greatest(0, copies - coalesce((select count(*) from public.player_boards b, unnest(b.pieces) p where b.competition_id=competition and p=g.i),0))
 from generate_series(0,total-1) g(i)
 on conflict do nothing;
end $$;
revoke all on function public.ryvo_board_supply_ready(text) from public, anon, authenticated;

-- Launch fee: $1 + $0.01/player + $0.10/winner slot + $0.0005 per piece in play
-- (copies × every piece across all artworks). web/lib/launch-fee.ts matches.
create or replace function public.ryvo_launch_fee_micro(cap int, win int, total int) returns bigint
language sql immutable set search_path='' as $$
 select ceil(100 + cap*1 + win*10 + greatest(1,ceil(cap/2.0))::numeric*total*0.05)::bigint*10000 $$;
revoke all on function public.ryvo_launch_fee_micro(int,int,int) from public,anon,authenticated;

-- One check for every launch. The draft's total is pieces PER ARTWORK and
-- artworkPaths lists 1–3 uploads (artworkPath alone still works). The cleaned
-- draft carries total = every piece in play.
create or replace function public.ryvo_launch_draft(actor uuid, competition text, launch_draft jsonb, official boolean) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare fee int; cap int; win int; per int; total int; prize bigint; art_path text; cover_path text; jc bigint; arts jsonb; n int; p text;
begin
 if competition !~ '^custom-[a-f0-9-]{36}$' then raise exception 'Invalid competition.'; end if;
 if exists(select 1 from public.competitions where id=competition) then raise exception 'This competition already exists.'; end if;
 if not official and (select count(*) from public.competitions where creator_id=actor and created_at>now()-interval '1 day')>=5 then
  raise exception 'You can launch up to five competitions a day.'; end if;
 if coalesce(launch_draft->>'fee','') !~ '^\d{1,6}$' or coalesce(launch_draft->>'capacity','') !~ '^\d{1,6}$'
  or coalesce(launch_draft->>'winners','') !~ '^\d{1,6}$' or coalesce(launch_draft->>'total','') !~ '^\d{1,3}$'
  or coalesce(launch_draft->>'prizeMicro','0') !~ '^\d{1,12}$' or coalesce(launch_draft->>'joinCredits','1000') !~ '^\d{1,6}$' then
  raise exception 'Check your player capacity, winner slots, pieces, entry fee and prize.'; end if;
 arts:=case when jsonb_typeof(launch_draft->'artworkPaths')='array' then launch_draft->'artworkPaths'
  else jsonb_build_array(launch_draft->>'artworkPath') end;
 n:=jsonb_array_length(arts);
 if n not between 1 and 3 then raise exception 'Upload one to three artworks.'; end if;
 for p in select x from jsonb_array_elements_text(arts) x loop
  if p is null or p !~ ('^'||actor::text||'/[a-f0-9-]{36}\.(jpg|png|webp)$') then raise exception 'Check your artworks and upload them again.'; end if;
 end loop;
 if (select count(distinct x) from jsonb_array_elements_text(arts) x)<>n then raise exception 'Each artwork must be a different upload.'; end if;
 fee:=(launch_draft->>'fee')::int; cap:=(launch_draft->>'capacity')::int; win:=(launch_draft->>'winners')::int; per:=(launch_draft->>'total')::int;
 total:=per*n;
 prize:=coalesce((launch_draft->>'prizeMicro')::bigint,0);
 art_path:=arts->>0; cover_path:=coalesce(launch_draft->>'coverPath',art_path);
 if length(trim(coalesce(launch_draft->>'title','')))not between 3 and 70
  or length(trim(coalesce(launch_draft->>'description','')))not between 20 and 1200
  or length(trim(coalesce(launch_draft->>'artist','')))not between 2 and 80
  or not (fee=0 or fee between 100 and 100000)
  or per not between 10 and 50 or cap not between 2 and 10000 or win not between 1 and cap
  or cover_path !~ ('^'||actor::text||'/[a-f0-9-]{36}\.(jpg|png|webp)$')
 then raise exception 'Check your artwork, title, story, 10–50 pieces, player capacity, winner slots and entry fee ($1 to $1,000, or free).'; end if;
 jc:=case when official and fee=0 then coalesce((launch_draft->>'joinCredits')::bigint,1000) else 0 end;
 if jc>100000 then raise exception 'Give each player up to 100,000 r/.'; end if;
 if prize%10000<>0 then raise exception 'Use whole cents for the prize.'; end if;
 if prize>100000000000 then raise exception 'The prize pool can be up to 100,000 USDC.'; end if;
 if fee=0 and not official and prize<win::bigint*1000000 then
  raise exception 'Free competitions need a prize you sponsor: at least 1 USDC for each of the % winner slots.', win; end if;
 return jsonb_build_object('title',trim(launch_draft->>'title'),'description',trim(launch_draft->>'description'),'artist',trim(launch_draft->>'artist'),
  'fee',fee,'capacity',cap,'winners',win,'creatorShare',10,'total',total,'artPieces',per,'extraArtworks',arts-0,
  'artworkPath',art_path,'coverPath',cover_path,'prizeMicro',prize,'joinCredits',jc);
end $$;
revoke all on function public.ryvo_launch_draft(uuid,text,jsonb,boolean) from public, anon, authenticated;

-- The competition row a launch creates. Drafts saved before this migration
-- (pending payments) have no artPieces: they stay one artwork.
create or replace function public.ryvo_launch_definition(competition text, d jsonb, launch_micro bigint, official boolean) returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object(
  'id',competition,'title',d->>'title','description',d->>'description','artist',d->>'artist','category','Digital Art',
  'theme','art:'||(d->>'artworkPath'),'coverKey',d->>'coverPath','artworkKey',d->>'artworkPath',
  'total',(d->>'total')::int,'artPieces',coalesce((d->>'artPieces')::int,(d->>'total')::int),
  'extraArtworks',coalesce(d->'extraArtworks','[]'::jsonb),
  'owned','[]'::jsonb,'fee',(d->>'fee')::int,'capacity',(d->>'capacity')::int,'joined',0,
  'winners',(d->>'winners')::int,'remaining',(d->>'winners')::int,'days',30,'status','open',
  'prize',round((d->>'fee')::numeric*(d->>'capacity')::int*public.ryvo_winner_share((d->>'capacity')::int,(d->>'winners')::int)/100)
   +floor(coalesce((d->>'prizeMicro')::bigint,0)/10000.0),
  'sponsorMicro',coalesce((d->>'prizeMicro')::bigint,0),'joinCredits',coalesce((d->>'joinCredits')::bigint,0),'official',official,'free',(d->>'fee')::int=0,
  'winnerShare',(public.ryvo_current_economics()->>'winners')::numeric,'creatorShare',10,'economics',public.ryvo_current_economics(),
  'economyVersion',2,'fundedWinnerMicro',0,'launchFeeMicro',launch_micro,'createdAt',now())
$$;
revoke all on function public.ryvo_launch_definition(text,jsonb,bigint,boolean) from public, anon, authenticated;

-- The first artwork a player has every piece of (null when none is complete).
create or replace function public.ryvo_completed_artwork(competition text, player uuid) returns int
language sql stable security definer set search_path='' as $$
 with c as (select (k.definition->>'total')::int as total, public.ryvo_art_pieces(k.definition) as per from public.competitions k where k.id=competition)
 select q.art from c, lateral (
  select p/c.per as art, count(distinct p) as k from public.player_boards b, unnest(b.pieces) p
  where b.competition_id=competition and b.user_id=player and p between 0 and c.total-1 group by p/c.per) q
 where q.k>=c.per order by q.art limit 1
$$;
revoke all on function public.ryvo_completed_artwork(text,uuid) from public, anon, authenticated;

-- Record a finish when a player completes any one artwork, while a winner slot
-- is open and the round is live.
create or replace function public.ryvo_board_check_finish(competition text, player uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c public.competitions; v_art int; v_place int; v_slots int; v_won int; f public.ryvo_board_finishers;
begin
 select * into f from public.ryvo_board_finishers where competition_id=competition and user_id=player;
 if found then return jsonb_build_object('place',f.place,'winner',f.winner,'artwork',f.artwork); end if;
 v_art:=public.ryvo_completed_artwork(competition,player);
 if v_art is null then return null; end if;
 -- Lock, then re-read: another player may have just taken the last slot.
 select * into c from public.competitions where id=competition for update;
 v_slots:=greatest(coalesce((c.definition->>'winners')::int,0),0);
 select count(*) into v_won from public.ryvo_board_finishers x where x.competition_id=competition and x.winner;
 if c.definition->>'status'<>'active' or (c.definition ? 'endsAt' and (c.definition->>'endsAt')::timestamptz<=now()) or v_won>=v_slots then
  return null;
 end if;
 select coalesce(max(x.place),0)+1 into v_place from public.ryvo_board_finishers x where x.competition_id=competition;
 insert into public.ryvo_board_finishers(competition_id,user_id,place,winner,artwork) values(competition,player,v_place,true,v_art) returning * into f;
 update public.competitions set definition=definition||jsonb_build_object('remaining',greatest(0,v_slots-v_won-1)) where id=competition;
 insert into public.ryvo_audit(actor,action,subject) values(player,'board:complete',competition||' #'||v_place||' · artwork '||(v_art+1));
 return jsonb_build_object('place',f.place,'winner',f.winner,'artwork',f.artwork);
end $$;
revoke all on function public.ryvo_board_check_finish(text,uuid) from public, anon, authenticated;

-- The board. Same as migration 39, plus: copies follow half the players, the
-- finish says which artwork, and the leaderboard ranks by the player's best
-- artwork (best = most different pieces of any one artwork).
create or replace function public.ryvo_board(action text, payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); cid text:=payload->>'competitionId'; c public.competitions; total int; per int; fee int; entry bigint;
 live boolean; ended boolean; joined boolean; draws int; v_price bigint; v_pieces int[]; ticket bigint; cursor_ bigint; picked int; s record;
 v_credits bigint; e public.ryvo_universal_entitlements; slot int; finish jsonb; title text; v_uprice bigint; v_missing int; v_held int; v_ref text; v_paid bigint; v_free int;
begin
 perform public.ryvo_board_settle(cid);
 select * into c from public.competitions where id=cid and published;
 if not found then raise exception 'This competition is unavailable.'; end if;
 total:=(c.definition->>'total')::int; per:=public.ryvo_art_pieces(c.definition); fee:=(c.definition->>'fee')::int; entry:=fee::bigint*10; title:=c.definition->>'title';
 ended:=c.definition->>'status'='ended' or (c.definition ? 'endsAt' and (c.definition->>'endsAt')::timestamptz<now());
 live:=c.definition->>'status'='active' and not ended;
 joined:=uid is not null and exists(select 1 from public.competition_entries where competition_id=cid and user_id=uid);
 draws:=coalesce((select count(*) from public.ryvo_board_draws where competition_id=cid and user_id=uid and source='draw'),0);
 v_uprice:=public.ryvo_universal_credit_price(c.definition);
 v_free:=public.ryvo_free_draws(c.definition);
 v_price:=case when fee=0 then case when draws<v_free then 0 else 100 end
  else floor(entry::numeric/total)+case when draws%total<entry%total then 1 else 0 end end;

 if action='state' then
  select b.pieces into v_pieces from public.player_boards b where b.competition_id=cid and b.user_id=uid;
  return jsonb_build_object(
   'joined',joined,'live',live,'ended',ended,'status',case when ended then 'ended' else c.definition->>'status' end,
   'endsAt',c.definition->>'endsAt','pieces',to_jsonb(coalesce(v_pieces,'{}'::int[])),'draws',draws,'price',v_price,
   'free',fee=0,'freeDraws',v_free,'freeDrawsLeft',case when fee=0 then greatest(0,v_free-draws) else 0 end,'universalPrice',v_uprice,
   'sealed',coalesce((select count(*) from public.ryvo_universal_entitlements x where x.user_id=uid and x.competition_id=cid and x.redeemed_at is null and x.expires_at>now()),0),
   'credits',coalesce((select w.credits from public.wallets w where w.user_id=uid),0),
   'copies',public.ryvo_piece_copies((c.definition->>'capacity')::int),
   -- Copies in the game: what's left plus what was drawn (rounds created before
   -- this migration keep their full supply).
   'supply',case when exists(select 1 from public.ryvo_board_supply where competition_id=cid)
     then (select sum(remaining) from public.ryvo_board_supply where competition_id=cid)
      +(select count(*) from public.ryvo_board_draws d where d.competition_id=cid and d.source in ('draw','unlock'))
     else public.ryvo_piece_copies((c.definition->>'capacity')::int)::bigint*total end,
   'remaining',coalesce((select sum(remaining) from public.ryvo_board_supply where competition_id=cid),public.ryvo_piece_copies((c.definition->>'capacity')::int)::bigint*total),
   'universal',coalesce((select count(*) from public.ryvo_universal_entitlements x where x.user_id=uid and x.redeemed_at is null and x.expires_at>now() and not public.ryvo_piece_busy(x.id)),0),
   'finish',(select jsonb_build_object('place',f.place,'winner',f.winner,'artwork',f.artwork,'completedAt',f.completed_at) from public.ryvo_board_finishers f where f.competition_id=cid and f.user_id=uid),
   'settlement',(select jsonb_build_object('uniquePieces',x.unique_pieces,'universal',x.universal_issued,'sparePieces',x.spare_pieces,'winner',x.winner) from public.ryvo_board_settlements x where x.competition_id=cid and x.user_id=uid),
   'leaders',coalesce((select jsonb_agg(row_to_json(l) order by l.place nulls last, l.best desc, l.unique_pieces desc, l.updated) from (
     select coalesce(u.raw_user_meta_data->>'username','Player') as name, b.user_id=uid as you, b.user_id as id,
      case when coalesce(u.raw_user_meta_data->>'avatar_path','') ~ ('^'||u.id::text||'/avatar-[a-f0-9-]{36}\.jpg$') then u.raw_user_meta_data->>'avatar_path' else null end as avatar_path,
      (select count(distinct p) from unnest(b.pieces) p where p between 0 and total-1) as unique_pieces,
      coalesce((select max(z.k) from (select count(distinct p) as k from unnest(b.pieces) p where p between 0 and total-1 group by p/per) z),0) as best,
      f.place, f.winner, f.artwork, coalesce(f.completed_at,(select max(d.created_at) from public.ryvo_board_draws d where d.competition_id=cid and d.user_id=b.user_id)) as updated
     from public.player_boards b join auth.users u on u.id=b.user_id
     left join public.ryvo_board_finishers f on f.competition_id=cid and f.user_id=b.user_id
     where b.competition_id=cid order by f.place nulls last, best desc, unique_pieces desc limit 20) l),'[]'));
 end if;

 if uid is null then raise exception 'Sign in to continue.'; end if;
 if not joined then raise exception 'Join this competition to play its board.'; end if;
 if ended then raise exception 'This competition has ended.'; end if;
 if coalesce(payload->>'requestId','') !~ '^[A-Za-z0-9-]{8,64}$' then raise exception 'Invalid request.'; end if;

 -- RYVO Credit → a sealed Universal piece for this board, priced by the registration fee.
 -- Which piece it becomes is only decided when it's unlocked.
 if action='buy-universal' then
  v_ref:='credit:'||uid::text||':'||(payload->>'requestId');
  if exists(select 1 from public.ryvo_universal_entitlements where source_reference=v_ref) then return jsonb_build_object('status','bought','repeat',true); end if;
  if v_uprice is null then raise exception 'Free competitions don’t sell Universal pieces.'; end if;
  if c.definition->>'status' not in ('open','active') then raise exception 'This competition isn’t selling pieces now.'; end if;
  if exists(select 1 from public.ryvo_board_finishers f where f.competition_id=cid and f.user_id=uid) then raise exception 'Your board is already complete.'; end if;
  if payload ? 'expectedPrice' and (payload->>'expectedPrice')::bigint<>v_uprice then raise exception 'The price changed to % r/. Review it and try again.', v_uprice; end if;
  select count(distinct p) into v_missing from public.player_boards b, unnest(b.pieces) p where b.competition_id=cid and b.user_id=uid and p between 0 and total-1;
  v_missing:=total-coalesce(v_missing,0);
  select count(*) into v_held from public.ryvo_universal_entitlements x where x.user_id=uid and x.competition_id=cid and x.redeemed_at is null and x.expires_at>now();
  if v_held>=v_missing then raise exception 'You already hold % sealed pieces for your % missing slots. Unlock them first.', v_held, v_missing; end if;
  select w.credits into v_credits from public.wallets w where w.user_id=uid for update;
  if coalesce(v_credits,0)<v_uprice then raise exception 'A Universal piece here costs % r/. You have % r/.', v_uprice, coalesce(v_credits,0); end if;
  update public.wallets set credits=credits-v_uprice where user_id=uid;
  insert into public.wallet_entries(user_id,label,amount,currency,reference) values(uid,left('Universal piece · '||title,200),-v_uprice,'RYVO',v_ref);
  insert into public.ryvo_universal_entitlements(user_id,source,source_reference,issued_at,expires_at,competition_id) values(uid,'credit',v_ref,now(),now()+interval '720 hours',cid);
  return jsonb_build_object('status','bought','price',v_uprice);
 end if;

 if not live then raise exception 'Draws open when every place is filled.'; end if;
 select d.piece into picked from public.ryvo_board_draws d where d.request_id=uid::text||':'||(payload->>'requestId');
 if found then return jsonb_build_object('piece',picked,'repeat',true); end if;

 if action='draw' then
  select w.credits into v_credits from public.wallets w where w.user_id=uid for update;
  if coalesce(v_credits,0)<v_price then raise exception 'You need % r/ for this draw. You have % r/.', v_price, coalesce(v_credits,0); end if;
  picked:=public.ryvo_board_take(cid);
  if picked is null then raise exception 'Every piece in this competition has been drawn.'; end if;
  if v_price>0 then
   insert into public.wallets(user_id,credits) values(uid,0) on conflict(user_id) do nothing;
   update public.wallets set credits=credits-v_price where user_id=uid;
  end if;
  update public.player_boards set pieces=array_append(pieces,picked) where competition_id=cid and user_id=uid;
  insert into public.ryvo_board_draws(competition_id,user_id,piece,price,request_id) values(cid,uid,picked,v_price,uid::text||':'||(payload->>'requestId'));
  if v_price>0 then
   insert into public.wallet_entries(user_id,label,amount,currency,reference) values(uid,'Piece draw #'||lpad((picked%per+1)::text,2,'0')
    ||case when total>per then ' (artwork '||(picked/per+1)||')' else '' end||' · '||title,-v_price,'RYVO','draw:'||uid::text||':'||(payload->>'requestId'));
  end if;
  finish:=public.ryvo_board_check_finish(cid,uid);
  return jsonb_build_object('piece',picked,'price',v_price,'finish',finish);
 end if;

 -- Unlock a sealed piece: a random copy from what's left, picked right now.
 if action in ('unlock','use-universal') then
  select * into e from public.ryvo_universal_entitlements x where x.user_id=uid and x.redeemed_at is null and x.expires_at>now()
   and (x.competition_id=cid or (x.competition_id is null and not public.ryvo_piece_busy(x.id)))
   order by (x.competition_id is null), x.expires_at, x.issued_at limit 1 for update;
  if not found then raise exception 'You have no Universal pieces to unlock here.'; end if;
  picked:=public.ryvo_board_take(cid);
  if picked is null and e.competition_id is null then
   raise exception 'Every piece here has been drawn. Your Universal piece is still yours for another board.';
  end if;
  if picked is null then
   -- Nothing left to unlock: the RYVO Credit goes back.
   select -amount::bigint into v_paid from public.wallet_entries where reference=e.source_reference;
   update public.ryvo_universal_entitlements set redeemed_at=now(), redeemed_for='refund' where id=e.id;
   if coalesce(v_paid,0)>0 then
    update public.wallets set credits=credits+v_paid where user_id=uid;
    insert into public.wallet_entries(user_id,label,amount,currency,reference) values(uid,left('Universal piece refund · '||title,200),v_paid,'RYVO','refund:'||e.source_reference);
   end if;
   return jsonb_build_object('status','refunded','credits',coalesce(v_paid,0));
  end if;
  update public.ryvo_universal_entitlements set redeemed_at=now(), redeemed_for='board' where id=e.id;
  update public.player_boards set pieces=array_append(pieces,picked) where competition_id=cid and user_id=uid;
  insert into public.ryvo_board_draws(competition_id,user_id,piece,price,source,request_id) values(cid,uid,picked,0,'unlock',uid::text||':'||(payload->>'requestId'));
  finish:=public.ryvo_board_check_finish(cid,uid);
  return jsonb_build_object('piece',picked,'finish',finish);
 end if;

 raise exception 'Invalid request.';
end $$;
revoke all on function public.ryvo_board(text,jsonb) from public, anon, authenticated;
grant execute on function public.ryvo_board(text,jsonb) to authenticated;

-- Existing competitions are one artwork: stamp artPieces so the app reads them the same way.
update public.competitions set definition=definition||jsonb_build_object('artPieces',(definition->>'total')::int,'extraArtworks','[]'::jsonb)
 where not definition ? 'artPieces' and definition ? 'total';

commit;

-- Verify: copies per piece for competitions that haven't drawn yet.
select c.definition->>'title' as title, (c.definition->>'capacity')::int as players, public.ryvo_piece_copies((c.definition->>'capacity')::int) as copies_per_piece,
       public.ryvo_art_pieces(c.definition) as pieces_per_artwork, (c.definition->>'total')::int as pieces_in_play
from public.competitions c where c.published and c.definition->>'status' in ('open','active')
 and not exists(select 1 from public.ryvo_board_supply s where s.competition_id=c.id);
