-- Run after 202612070035_instant_prize_payouts.sql in Supabase SQL Editor.
-- New free competitions give each player one third of the board free.
--
--  Before   a free competition gave every player as many free draws as the
--           board has pieces (15 free draws on a 15-piece board).
--  Now      competitions created from here on give one third of the board,
--           rounded up (5 of 15, 4 of 10, 17 of 50). Every further draw is
--           bought for 100 r/, as extra draws were before.
--  Stored   the free allowance is written into the competition as
--           definition.freeDraws when it is created, and follows the piece
--           count if the creator changes it before anyone has drawn.
--  Existing competitions have no freeDraws and keep their full free set.
--  Paid competitions are unchanged: their entry fee already buys the draws.
begin;
do $$ begin
 if to_regprocedure('public.ryvo_board(text,jsonb)') is null or to_regclass('public.ryvo_board_draws') is null then
  raise exception 'Run the board migrations (16 through 27) in this Supabase project first.';
 end if;
end $$;

-- Free draws a player gets in one competition (0 for paid competitions).
create or replace function public.ryvo_free_draws(d jsonb) returns int
language sql immutable set search_path='' as $$
 select case when coalesce((d->>'fee')::numeric,0)<>0 then 0
  when d ? 'freeDraws' then greatest(0,(d->>'freeDraws')::int)
  else greatest(0,coalesce((d->>'total')::int,0)) end
$$;
revoke all on function public.ryvo_free_draws(jsonb) from public, anon, authenticated;

-- Stamp one third of the board on new free competitions.
create or replace function public.ryvo_free_third() returns trigger
language plpgsql set search_path='' as $$
declare v_total int:=greatest(0,coalesce((new.definition->>'total')::int,0)); v_third int:=ceil(greatest(0,coalesce((new.definition->>'total')::int,0))/3.0);
begin
 if coalesce((new.definition->>'fee')::numeric,0)<>0 then return new; end if;
 if tg_op='INSERT' then
  if not new.definition ? 'freeDraws' then new.definition:=new.definition||jsonb_build_object('freeDraws',v_third); end if;
  return new;
 end if;
 -- A paid competition switched to free takes the new rule too.
 if coalesce((old.definition->>'fee')::numeric,0)<>0 and not new.definition ? 'freeDraws' then
  new.definition:=new.definition||jsonb_build_object('freeDraws',v_third); return new;
 end if;
 -- Only competitions created under this rule carry freeDraws.
 if not old.definition ? 'freeDraws' then return new; end if;
 if not new.definition ? 'freeDraws' then new.definition:=new.definition||jsonb_build_object('freeDraws',old.definition->'freeDraws'); end if;
 if (new.definition->>'total') is distinct from (old.definition->>'total')
    and not exists(select 1 from public.ryvo_board_draws d where d.competition_id=new.id) then
  new.definition:=new.definition||jsonb_build_object('freeDraws',v_third);
 end if;
 return new;
end $$;
drop trigger if exists ryvo_free_third on public.competitions;
create trigger ryvo_free_third before insert or update of definition on public.competitions
 for each row execute function public.ryvo_free_third();

-- The board prices draws from each competition's free allowance.
create or replace function public.ryvo_board(action text, payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); cid text:=payload->>'competitionId'; c public.competitions; total int; fee int; entry bigint;
 live boolean; ended boolean; joined boolean; draws int; v_price bigint; v_pieces int[]; ticket bigint; cursor_ bigint; picked int; s record;
 v_credits bigint; e public.ryvo_universal_entitlements; slot int; finish jsonb; title text; v_uprice bigint; v_missing int; v_held int; v_ref text; v_paid bigint; v_free int;
begin
 perform public.ryvo_board_settle(cid);
 select * into c from public.competitions where id=cid and published;
 if not found then raise exception 'This competition is unavailable.'; end if;
 total:=(c.definition->>'total')::int; fee:=(c.definition->>'fee')::int; entry:=fee::bigint*10; title:=c.definition->>'title';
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
   'remaining',coalesce((select sum(remaining) from public.ryvo_board_supply where competition_id=cid),(c.definition->>'capacity')::bigint*total),
   'universal',coalesce((select count(*) from public.ryvo_universal_entitlements x where x.user_id=uid and x.redeemed_at is null and x.expires_at>now() and not public.ryvo_piece_busy(x.id)),0),
   'finish',(select jsonb_build_object('place',f.place,'winner',f.winner,'completedAt',f.completed_at) from public.ryvo_board_finishers f where f.competition_id=cid and f.user_id=uid),
   'settlement',(select jsonb_build_object('uniquePieces',x.unique_pieces,'universal',x.universal_issued) from public.ryvo_board_settlements x where x.competition_id=cid and x.user_id=uid),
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
   insert into public.wallet_entries(user_id,label,amount,currency,reference) values(uid,'Piece draw #'||lpad((picked+1)::text,2,'0')||' · '||title,-v_price,'RYVO','draw:'||uid::text||':'||(payload->>'requestId'));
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

commit;

-- Verify: free competitions and how many free draws each player gets.
select definition->>'title' as title, definition->>'status' as status,
       (definition->>'total')::int as pieces, public.ryvo_free_draws(definition) as free_draws
from public.competitions
where coalesce((definition->>'fee')::numeric,0)=0
order by created_at desc;
