-- Run after 202612080037_round_end_notices.sql in Supabase SQL Editor.
-- Winners' spare copies become Universal pieces when the round ends.
--
--  Winners     keep their complete board. Only the extra copies they hold on
--              top of it (duplicates) are converted: every 2 spare copies make
--              1 Universal piece; an odd one left over doesn't count.
--              A winner with fewer than 2 spare copies gets none.
--  Everyone    else (unfinished boards, or a full board that came after the
--              winner slots were taken) is unchanged: every 2 different pieces
--              on the board make 1 Universal piece.
--  Universal pieces expire 30 days after issue, like all others.
--  Rounds that already ended are caught up: winners who were skipped get
--  their spare copies converted now.
--  P2P trades on Wallet → P2P now send notifications too (needs migration 37).
begin;
do $$ begin
 if to_regclass('public.ryvo_board_settlements') is null or to_regclass('public.ryvo_board_rounds_settled') is null then
  raise exception 'Run 202612010017_unfinished_boards.sql in this Supabase project first.';
 end if;
end $$;

alter table public.ryvo_board_settlements add column if not exists spare_pieces int not null default 0 check(spare_pieces>=0);
alter table public.ryvo_board_settlements add column if not exists winner boolean not null default false;

-- Convert one player's board, once. Returns Universal pieces issued.
create or replace function public.ryvo_board_settle_player(competition text, player uuid) returns int
language plpgsql security definer set search_path='' as $$
declare v_total int; v_pieces int[]; v_unique int; v_spare int; v_win boolean; v_issue int; i int;
begin
 if exists(select 1 from public.ryvo_board_settlements s where s.competition_id=competition and s.user_id=player) then return 0; end if;
 select (definition->>'total')::int into v_total from public.competitions where id=competition;
 select b.pieces into v_pieces from public.player_boards b where b.competition_id=competition and b.user_id=player;
 select count(distinct p), count(p) into v_unique, v_spare from unnest(coalesce(v_pieces,'{}'::int[])) p where p between 0 and v_total-1;
 v_spare:=greatest(0,v_spare-v_unique);
 v_win:=exists(select 1 from public.ryvo_board_finishers f where f.competition_id=competition and f.user_id=player and f.winner);
 v_issue:=case when v_win then v_spare/2 else v_unique/2 end;
 insert into public.ryvo_board_settlements(competition_id,user_id,unique_pieces,universal_issued,spare_pieces,winner)
 values(competition,player,v_unique,v_issue,v_spare,v_win);
 for i in 1..v_issue loop
  insert into public.ryvo_universal_entitlements(user_id,source,source_reference,issued_at,expires_at)
  values(player,'board','board:'||competition||':'||player||':'||i,now(),now()+interval '720 hours')
  on conflict (source_reference) do nothing;
 end loop;
 return v_issue;
end $$;
revoke all on function public.ryvo_board_settle_player(text,uuid) from public, anon, authenticated;

-- Settle one ended competition, once: every player who joined, winners included.
create or replace function public.ryvo_board_settle(competition text) returns int
language plpgsql security definer set search_path='' as $$
declare c public.competitions; b record; v_players int:=0;
begin
 if competition is null or exists(select 1 from public.ryvo_board_rounds_settled s where s.competition_id=competition) then return 0; end if;
 select * into c from public.competitions where id=competition;
 if not found or not (c.definition->>'status'='ended' or (c.definition ? 'endsAt' and (c.definition->>'endsAt')::timestamptz<=now())) then return 0; end if;
 select * into c from public.competitions where id=competition for update;
 insert into public.ryvo_board_rounds_settled(competition_id) values(competition) on conflict do nothing;
 if not found then return 0; end if;
 if c.definition->>'status'<>'ended' then
  update public.competitions set definition=definition||'{"status":"ended"}'::jsonb where id=competition;
 end if;
 for b in select pb.user_id from public.player_boards pb
   join public.competition_entries ce on ce.competition_id=pb.competition_id and ce.user_id=pb.user_id
   where pb.competition_id=competition loop
  perform public.ryvo_board_settle_player(competition,b.user_id);
  v_players:=v_players+1;
 end loop;
 insert into public.ryvo_audit(actor,action,subject) values(c.creator_id,'board:settle',competition||' · '||v_players||' boards');
 return v_players;
end $$;
revoke all on function public.ryvo_board_settle(text) from public, anon, authenticated;

-- Catch up rounds that already ended: winners and full boards that were skipped.
select public.ryvo_board_settle_player(pb.competition_id,pb.user_id)
from public.player_boards pb
join public.competition_entries ce on ce.competition_id=pb.competition_id and ce.user_id=pb.user_id
join public.ryvo_board_rounds_settled r on r.competition_id=pb.competition_id
where not exists(select 1 from public.ryvo_board_settlements s where s.competition_id=pb.competition_id and s.user_id=pb.user_id);

-- The board reports spare copies and the winner flag with the round-end conversion.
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
   'settlement',(select jsonb_build_object('uniquePieces',x.unique_pieces,'universal',x.universal_issued,'sparePieces',x.spare_pieces,'winner',x.winner) from public.ryvo_board_settlements x where x.competition_id=cid and x.user_id=uid),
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

-- P2P trades (Wallet → P2P) notify each side when it's their move.
create or replace function public.ryvo_notice_exchange() returns trigger
language plpgsql security definer set search_path='' as $$
declare v_amt text; v_fiat text;
begin
 if to_regprocedure('public.ryvo_notify(uuid,text,text,text,text,text)') is null then return new; end if;
 if tg_op='UPDATE' and new.status is not distinct from old.status then return new; end if;
 v_amt:=case new.asset when 'USDC' then to_char(new.units/1e6,'FM999,999,990.00')||' USDC'
  when 'SOL' then to_char(new.units/1e9,'FM999,999,990.0000')||' SOL' else to_char(new.units,'FM999,999,999,990')||' r/' end;
 v_fiat:=new.currency||' '||case when new.currency in ('JPY','KRW','UGX','XOF','XAF','RWF','VND','CLP') then to_char(new.fiat_minor,'FM999,999,999,990')
  else to_char(new.fiat_minor/100.0,'FM999,999,999,990.00') end;
 if new.side='sell' then
  if new.status='funded' then
   perform public.ryvo_notify(new.merchant_id,'p2p','A player is selling you '||v_amt,
    'Accept the order, then send '||v_fiat||' to '||new.account_name||' ('||new.bank_name||') and mark it sent.','/merchant/crypto','ex-funded:'||new.id);
  elsif new.status='fiat_sent' then
   perform public.ryvo_notify(new.user_id,'p2p','Your merchant sent '||v_fiat,
    'Check your bank account, then confirm the money arrived so the merchant receives your '||v_amt||'.','/wallet/p2p','ex-sent:'||new.id);
  elsif new.status='completed' then
   perform public.ryvo_notify(new.user_id,'p2p','Sale complete','You sold '||v_amt||' for '||v_fiat||'.','/wallet/p2p','ex-done:'||new.id);
   perform public.ryvo_notify(new.merchant_id,'p2p',v_amt||' added to your stock','The player confirmed your '||v_fiat||' payment.','/merchant/crypto','ex-done-m:'||new.id);
  end if;
 else
  if new.status='paid' then
   perform public.ryvo_notify(new.merchant_id,'p2p','Check a payment of '||v_fiat,
    'A player says they paid for '||v_amt||'. Release it once the money is in your account.','/merchant/crypto','ex-paid:'||new.id);
  elsif new.status in ('releasing','completed') then
   perform public.ryvo_notify(new.user_id,'p2p',case when new.status='releasing' then v_amt||' is on its way' else v_amt||' added' end,
    case when new.status='releasing' then 'The merchant confirmed your payment. An admin will send it to your wallet.' else 'The merchant confirmed your payment.' end,
    '/wallet/p2p','ex-released:'||new.id);
  end if;
 end if;
 if new.status='disputed' then
  perform public.ryvo_notify_admins('P2P trade disputed',initcap(new.side)||' '||v_amt||' · '||v_fiat||'. Review it in the P2P desk.','/admin/p2p','ex-dispute:'||new.id);
 elsif new.status in ('cancelled','refunded') and tg_op='UPDATE' then
  perform public.ryvo_notify(new.user_id,'p2p','Trade '||new.status,
   case when new.side='sell' then 'Nothing was paid out, and the '||v_amt||' you put in has been returned.' else 'This '||v_amt||' order was closed.' end,'/wallet/p2p','ex-closed:'||new.id);
 end if;
 return new;
end $$;
drop trigger if exists ryvo_notice_exchange on public.ryvo_exchange_orders;
create trigger ryvo_notice_exchange after insert or update of status on public.ryvo_exchange_orders
 for each row execute function public.ryvo_notice_exchange();


commit;

-- Verify: what each player's board became in ended rounds.
select k.definition->>'title' as title, coalesce(u.raw_user_meta_data->>'username','player') as player,
       s.winner, s.unique_pieces, s.spare_pieces, s.universal_issued
from public.ryvo_board_settlements s
join public.competitions k on k.id=s.competition_id
join auth.users u on u.id=s.user_id
order by s.created_at desc, s.winner desc;
