-- Run in Supabase SQL Editor after 202611300016_board_play.sql.
-- Unfinished boards become Universal pieces, and 10 Universal pieces make 1 RYVO Token.
--
--  Round end  the moment a competition ends, every player who did not complete
--             their board gets 1 Universal piece for every 2 different pieces
--             on it (13 pieces -> 6 Universal pieces; the odd one is lost).
--             Duplicates don't count. Players who completed are left alone.
--             The board keeps its pieces as a record and shows the conversion.
--  Expiry     these Universal pieces expire 30 days after issue, like all others.
--  Tokens     players choose when to convert: 10 Universal pieces -> 1 RYVO Token.
--  When       ended rounds are settled by any board or Universal-piece call, by
--             the app on load (ryvo_board_settle_due), and every minute by
--             pg_cron where that extension is enabled.
begin;
do $$ begin
 if to_regclass('public.ryvo_board_finishers') is null then
  raise exception 'Run 202611300016_board_play.sql in this Supabase project first.';
 end if;
end $$;

alter table public.ryvo_universal_entitlements drop constraint if exists ryvo_universal_entitlements_source_check;
alter table public.ryvo_universal_entitlements add constraint ryvo_universal_entitlements_source_check check(source in ('welcome','referral','purchase','board'));

create table if not exists public.ryvo_board_rounds_settled(
 competition_id text primary key references public.competitions(id),
 settled_at timestamptz not null default now()
);
create table if not exists public.ryvo_board_settlements(
 competition_id text not null references public.competitions(id),
 user_id uuid not null references auth.users(id),
 unique_pieces int not null check(unique_pieces>=0),
 universal_issued int not null check(universal_issued>=0),
 created_at timestamptz not null default now(),
 primary key(competition_id,user_id)
);
alter table public.ryvo_board_rounds_settled enable row level security;
alter table public.ryvo_board_settlements enable row level security;
revoke all on public.ryvo_board_rounds_settled, public.ryvo_board_settlements from anon, authenticated;

-- Settle one ended competition, once.
create or replace function public.ryvo_board_settle(competition text) returns int
language plpgsql security definer set search_path='' as $$
declare c public.competitions; v_total int; b record; v_unique int; v_issue int; v_players int:=0; i int;
begin
 -- Quick check first, without a lock: most calls land on a round still running.
 if competition is null or exists(select 1 from public.ryvo_board_rounds_settled s where s.competition_id=competition) then return 0; end if;
 select * into c from public.competitions where id=competition;
 if not found or not (c.definition->>'status'='ended' or (c.definition ? 'endsAt' and (c.definition->>'endsAt')::timestamptz<=now())) then return 0; end if;
 select * into c from public.competitions where id=competition for update;
 insert into public.ryvo_board_rounds_settled(competition_id) values(competition) on conflict do nothing;
 if not found then return 0; end if;
 if c.definition->>'status'<>'ended' then
  update public.competitions set definition=definition||'{"status":"ended"}'::jsonb where id=competition;
 end if;
 v_total:=(c.definition->>'total')::int;
 for b in select pb.user_id, pb.pieces from public.player_boards pb
   join public.competition_entries ce on ce.competition_id=pb.competition_id and ce.user_id=pb.user_id
   where pb.competition_id=competition
     and not exists(select 1 from public.ryvo_board_finishers f where f.competition_id=competition and f.user_id=pb.user_id) loop
  select count(distinct p) into v_unique from unnest(b.pieces) p where p between 0 and v_total-1;
  v_issue:=v_unique/2;
  insert into public.ryvo_board_settlements(competition_id,user_id,unique_pieces,universal_issued) values(competition,b.user_id,v_unique,v_issue);
  for i in 1..v_issue loop
   insert into public.ryvo_universal_entitlements(user_id,source,source_reference,issued_at,expires_at)
   values(b.user_id,'board','board:'||competition||':'||b.user_id||':'||i,now(),now()+interval '720 hours');
  end loop;
  v_players:=v_players+1;
 end loop;
 insert into public.ryvo_audit(actor,action,subject) values(c.creator_id,'board:settle',competition||' · '||v_players||' unfinished');
 return v_players;
end $$;

-- Settle every competition whose round has ended. Cheap when nothing is due.
create or replace function public.ryvo_board_settle_due() returns int
language plpgsql security definer set search_path='' as $$
declare k record; n int:=0;
begin
 for k in select x.id from public.competitions x
   where (x.definition->>'status'='ended' or (x.definition ? 'endsAt' and (x.definition->>'endsAt')::timestamptz<=now()))
     and not exists(select 1 from public.ryvo_board_rounds_settled s where s.competition_id=x.id) loop
  n:=n+public.ryvo_board_settle(k.id);
 end loop;
 return n;
end $$;

-- Board state now reports the end-of-round conversion; every call settles first.
create or replace function public.ryvo_board(action text, payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); cid text:=payload->>'competitionId'; c public.competitions; total int; fee int; entry bigint;
 live boolean; ended boolean; joined boolean; draws int; v_price bigint; v_pieces int[]; ticket bigint; cursor_ bigint; picked int; s record;
 v_credits bigint; e public.ryvo_universal_entitlements; slot int; finish jsonb; title text;
begin
 perform public.ryvo_board_settle(cid);
 select * into c from public.competitions where id=cid and published;
 if not found then raise exception 'This competition is unavailable.'; end if;
 total:=(c.definition->>'total')::int; fee:=(c.definition->>'fee')::int; entry:=fee::bigint*10; title:=c.definition->>'title';
 ended:=c.definition->>'status'='ended' or (c.definition ? 'endsAt' and (c.definition->>'endsAt')::timestamptz<now());
 live:=c.definition->>'status'='active' and not ended;
 joined:=uid is not null and exists(select 1 from public.competition_entries where competition_id=cid and user_id=uid);
 draws:=coalesce((select count(*) from public.ryvo_board_draws where competition_id=cid and user_id=uid and source='draw'),0);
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
 if not live then raise exception 'Draws open when every place is filled.'; end if;
 if coalesce(payload->>'requestId','') !~ '^[A-Za-z0-9-]{8,64}$' then raise exception 'Invalid request.'; end if;
 select d.piece into picked from public.ryvo_board_draws d where d.request_id=uid::text||':'||(payload->>'requestId');
 if found then return jsonb_build_object('piece',picked,'repeat',true); end if;

 if action='draw' then
  select w.credits into v_credits from public.wallets w where w.user_id=uid for update;
  if coalesce(v_credits,0)<v_price then raise exception 'You need % r/ for this draw. You have % r/.', v_price, coalesce(v_credits,0); end if;
  perform public.ryvo_board_supply_ready(cid);
  perform 1 from public.ryvo_board_supply where competition_id=cid for update;
  select sum(remaining) into ticket from public.ryvo_board_supply where competition_id=cid;
  if coalesce(ticket,0)<1 then raise exception 'Every piece in this competition has been drawn.'; end if;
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
  select * into e from public.ryvo_universal_entitlements x where x.user_id=uid and x.redeemed_at is null and x.expires_at>now()
   and not exists(select 1 from public.ryvo_universal_listings ul where ul.entitlement_id=x.id and ul.status='active')
   order by x.expires_at limit 1 for update;
  if not found then raise exception 'You have no Universal piece available.'; end if;
  update public.ryvo_universal_entitlements set redeemed_at=now(), redeemed_for='board' where id=e.id;
  update public.player_boards set pieces=array_append(pieces,slot) where competition_id=cid and user_id=uid;
  insert into public.ryvo_board_draws(competition_id,user_id,piece,price,source,request_id) values(cid,uid,slot,0,'universal',uid::text||':'||(payload->>'requestId'));
  finish:=public.ryvo_board_check_finish(cid,uid);
  return jsonb_build_object('piece',slot,'finish',finish);
 end if;
 raise exception 'Invalid request.';
end $$;

-- 10 Universal pieces = 1 RYVO Token, at a fixed rate.
create or replace function public.ryvo_universal_token_rate() returns numeric
language sql stable security definer set search_path='' as $$ select 0.1::numeric $$;

create or replace function public.ryvo_universal(action text, payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); e public.ryvo_universal_entitlements; l public.ryvo_universal_listings; c public.competitions;
 cents int; micro bigint; price bigint; bal bigint; tp public.token_program; v_ids uuid[];
begin
 if uid is null then raise exception 'Sign in to continue.'; end if;
 perform public.ryvo_board_settle_due();

 if action='state' then
  return jsonb_build_object(
   'pieces',coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'source',x.source,'expiresAt',x.expires_at,
      'listingId',(select id from public.ryvo_universal_listings where entitlement_id=x.id and status='active'))
      order by x.expires_at) from public.ryvo_universal_entitlements x
     where x.user_id=uid and x.redeemed_at is null and x.expires_at>now()),'[]'),
   'tokenBatch',10,
   'tokenRate',public.ryvo_universal_token_rate(),
   'usdCents',(select universal_usd_cents from public.ryvo_economy_settings where id=1),
   'tokenMicro',coalesce((select token_micro from public.wallets where user_id=uid),0),
   'fromBoards',coalesce((select jsonb_agg(jsonb_build_object('competitionId',s.competition_id,'title',k.definition->>'title','uniquePieces',s.unique_pieces,'universal',s.universal_issued,'at',s.created_at) order by s.created_at desc)
     from public.ryvo_board_settlements s join public.competitions k on k.id=s.competition_id where s.user_id=uid and s.created_at>now()-interval '30 days'),'[]'),
   'competitions',coalesce((select jsonb_agg(jsonb_build_object('id',k.id,'title',k.definition->>'title'))
     from public.competitions k join public.competition_entries ce on ce.competition_id=k.id and ce.user_id=uid
     where k.definition->>'status' in ('open','active')),'[]'));
 end if;

 if action='market' then
  return coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'price',x.price_credits,'mine',x.seller_id=uid,'listedAt',x.created_at) order by x.price_credits)
   from public.ryvo_universal_listings x where x.competition_id=payload->>'competitionId' and x.status='active'),'[]');
 end if;

 -- Ten pieces at a time, soonest to expire first, never a listed one.
 if action='to-token' then
  select * into tp from public.token_program where id=1 for update;
  select array_agg(q.id) into v_ids from (
   select x.id from public.ryvo_universal_entitlements x
   where x.user_id=uid and x.redeemed_at is null and x.expires_at>now()
     and not exists(select 1 from public.ryvo_universal_listings ul where ul.entitlement_id=x.id and ul.status='active')
   order by x.expires_at limit 10 for update) q;
  if coalesce(cardinality(v_ids),0)<10 then
   raise exception 'You need 10 Universal pieces for 1 RYVO Token. You have %.', coalesce(cardinality(v_ids),0); end if;
  micro:=1000000;
  if tp.distributed::numeric*1000000+tp.converted_micro+micro>8000000000000 then raise exception 'The community token allocation is fully distributed.'; end if;
  update public.ryvo_universal_entitlements set redeemed_at=now(),redeemed_for='token' where id=any(v_ids);
  update public.token_program set converted_micro=converted_micro+micro where id=1;
  insert into public.wallets(user_id,token_micro) values(uid,micro) on conflict(user_id) do update set token_micro=public.wallets.token_micro+excluded.token_micro;
  insert into public.ryvo_universal_swaps(user_id,entitlement_id,kind,token_micro,rate) select uid,x,'token',100000,0.1 from unnest(v_ids) x;
  return jsonb_build_object('tokenMicro',micro,'pieces',10);
 end if;

 if action in ('to-usd','list') then
  select * into e from public.ryvo_universal_entitlements where id=(payload->>'id')::uuid and user_id=uid for update;
  if not found or e.redeemed_at is not null or e.expires_at<=now() then raise exception 'This Universal piece is no longer available.'; end if;
  if exists(select 1 from public.ryvo_universal_listings where entitlement_id=e.id and status='active') then
   raise exception 'Cancel this piece''s listing before using it.'; end if;
 end if;

 if action='to-usd' then
  select universal_usd_cents into cents from public.ryvo_economy_settings where id=1;
  if payload ? 'expectedCents' and cents<>(payload->>'expectedCents')::int then
   raise exception 'The price changed to $%. Review it and try again.', to_char(cents/100.0,'FM999990.00'); end if;
  micro:=cents::bigint*10000;
  update public.ryvo_universal_entitlements set redeemed_at=now(),redeemed_for='usd' where id=e.id;
  insert into public.ryvo_usdc_entries(user_id,amount_micro,kind,reference) values(uid,micro,'earning','universal:'||e.id);
  insert into public.ryvo_usdc_earnings(user_id,available_micro) values(uid,micro) on conflict(user_id) do update set available_micro=public.ryvo_usdc_earnings.available_micro+excluded.available_micro;
  insert into public.ryvo_universal_swaps(user_id,entitlement_id,kind,usd_micro) values(uid,e.id,'usd',micro);
  return jsonb_build_object('usdMicro',micro);
 end if;

 if action='list' then
  price:=(payload->>'price')::bigint;
  if price is null or price not between 100 and 1000000 then raise exception 'Set a price from 100 to 1,000,000 r/.'; end if;
  select * into c from public.competitions where id=payload->>'competitionId' and published;
  if not found or c.definition->>'status' not in ('open','active') then raise exception 'That competition isn''t taking listings.'; end if;
  if not exists(select 1 from public.competition_entries where competition_id=c.id and user_id=uid) then raise exception 'Join this competition to list in its marketplace.'; end if;
  insert into public.ryvo_universal_listings(seller_id,entitlement_id,competition_id,price_credits) values(uid,e.id,c.id,price) returning * into l;
  return jsonb_build_object('listingId',l.id);
 end if;

 if action='cancel' then
  update public.ryvo_universal_listings set status='cancelled',closed_at=now() where id=(payload->>'listingId')::uuid and seller_id=uid and status='active';
  if not found then raise exception 'This listing is no longer active.'; end if;
  return jsonb_build_object('status','cancelled');
 end if;

 if action='buy' then
  select * into l from public.ryvo_universal_listings where id=(payload->>'listingId')::uuid for update;
  if not found or l.status<>'active' then raise exception 'This piece has already been sold.'; end if;
  if l.seller_id=uid then raise exception 'You can''t buy your own listing.'; end if;
  if not exists(select 1 from public.competition_entries where competition_id=l.competition_id and user_id=uid) then raise exception 'Join this competition to buy from its marketplace.'; end if;
  select * into e from public.ryvo_universal_entitlements where id=l.entitlement_id for update;
  if e.redeemed_at is not null or e.expires_at<=now() then
   update public.ryvo_universal_listings set status='cancelled',closed_at=now() where id=l.id;
   raise exception 'This piece expired before it sold.'; end if;
  select w.credits into bal from public.wallets w where w.user_id=uid for update;
  if coalesce(bal,0)<l.price_credits then raise exception 'You need % r/ to buy this piece.', l.price_credits; end if;
  update public.wallets w set credits=w.credits-l.price_credits where w.user_id=uid;
  insert into public.wallet_entries(user_id,label,amount,currency,reference) values(uid,'Universal piece · bought',-l.price_credits,'RYVO','universal-buy:'||l.id);
  micro:=l.price_credits*995;
  insert into public.ryvo_usdc_entries(user_id,amount_micro,kind,reference) values(l.seller_id,micro,'earning','universal-sale:'||l.id);
  insert into public.ryvo_usdc_earnings(user_id,available_micro) values(l.seller_id,micro) on conflict(user_id) do update set available_micro=public.ryvo_usdc_earnings.available_micro+excluded.available_micro;
  update public.ryvo_universal_entitlements set redeemed_at=now(),redeemed_for='sold' where id=e.id;
  insert into public.ryvo_universal_entitlements(user_id,source,source_reference,issued_at,expires_at) values(uid,'purchase','purchase:'||l.id,e.issued_at,e.expires_at);
  update public.ryvo_universal_listings set status='sold',buyer_id=uid,closed_at=now() where id=l.id;
  return jsonb_build_object('status','sold','sellerMicro',micro);
 end if;

 raise exception 'Invalid request.';
end $$;

revoke all on function public.ryvo_board_settle(text), public.ryvo_board_settle_due(), public.ryvo_board(text,jsonb), public.ryvo_universal(text,jsonb), public.ryvo_universal_token_rate() from public, anon, authenticated;
grant execute on function public.ryvo_board(text,jsonb), public.ryvo_universal(text,jsonb), public.ryvo_board_settle_due() to authenticated;
grant execute on function public.ryvo_board_settle_due() to service_role;
commit;

-- Optional: settle rounds the minute they end, where pg_cron is enabled
-- (Database → Extensions → pg_cron). Safe to skip; the app settles on use.
do $$ begin
 if exists(select 1 from pg_extension where extname='pg_cron') then
  perform cron.schedule('ryvo-settle-boards','* * * * *','select public.ryvo_board_settle_due()');
 end if;
exception when others then null;
end $$;
