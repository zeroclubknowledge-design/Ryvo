-- Apply after 202612050028_edit_after_join.sql. One bid buys one spare piece.
begin;
create table if not exists public.ryvo_piece_bids(
 id uuid primary key default gen_random_uuid(), competition_id text not null references public.competitions(id),
 buyer_id uuid not null references auth.users(id),piece int not null check(piece>=0),
 price_credits bigint not null check(price_credits between 100 and 1000000),
 status text not null default 'open' check(status in ('open','filled','cancelled','expired')),
 request_id text not null unique,seller_id uuid references auth.users(id),created_at timestamptz not null default now(),expires_at timestamptz not null,closed_at timestamptz
);
create index if not exists ryvo_piece_bids_book on public.ryvo_piece_bids(competition_id,status,piece,price_credits);
alter table public.ryvo_piece_bids enable row level security;
revoke all on public.ryvo_piece_bids from public,anon,authenticated;

-- Return this player's held credits when a bid expires or its competition closes/deletes.
create or replace function public.ryvo_release_piece_bids() returns int
language plpgsql security definer set search_path='' as $$
declare b public.ryvo_piece_bids; released int:=0;
begin
 for b in select x.* from public.ryvo_piece_bids x join public.competitions c on c.id=x.competition_id
 where x.buyer_id=auth.uid() and x.status='open' and (x.expires_at<=now() or not c.published or c.definition->>'status'<>'active'
 or (c.definition ? 'endsAt' and (c.definition->>'endsAt')::timestamptz<=now()) or exists(select 1 from public.ryvo_board_finishers f where f.competition_id=x.competition_id and f.user_id=x.buyer_id)) order by x.id for update of x
 loop
  update public.ryvo_piece_bids set status='expired',closed_at=now() where id=b.id;
  update public.wallets set credits=credits+b.price_credits where user_id=b.buyer_id;
  insert into public.wallet_entries(user_id,label,amount,currency,reference) values(b.buyer_id,'Expired piece bid · credit returned',b.price_credits,'RYVO','bid-return:'||b.id);
  released:=released+1;
 end loop;
 return released;
end $$;
revoke all on function public.ryvo_release_piece_bids() from public,anon;
grant execute on function public.ryvo_release_piece_bids() to authenticated;

create or replace function public.ryvo_piece_exchange(action text,payload jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid();cid text:=payload->>'competitionId';c public.competitions;b public.ryvo_piece_bids;slot int;price bigint;bal bigint;finish jsonb;base jsonb;
begin
 if uid is null then raise exception 'Sign in to continue.';end if;
 perform public.ryvo_release_piece_bids();
 if action in ('cancel-bid','accept-bid') then
  select * into b from public.ryvo_piece_bids where id=nullif(payload->>'bidId','')::uuid for update;
  if not found then raise exception 'Bid not found.';end if;
  cid:=b.competition_id;
  if action='cancel-bid' then
   if b.buyer_id<>uid then raise exception 'This bid belongs to another player.';end if;
   if b.status<>'open' then return jsonb_build_object('status',b.status);end if;
   update public.ryvo_piece_bids set status='cancelled',closed_at=now() where id=b.id;
   update public.wallets set credits=credits+b.price_credits where user_id=uid;
   insert into public.wallet_entries(user_id,label,amount,currency,reference) values(uid,'Cancelled piece bid · credit returned',b.price_credits,'RYVO','bid-return:'||b.id);
   return jsonb_build_object('status','cancelled');
  end if;
  if b.status='filled' and b.seller_id=uid then return jsonb_build_object('status','filled');end if;
  if b.status<>'open' or b.expires_at<=now() then raise exception 'This bid is no longer available.';end if;
 end if;
 select * into c from public.competitions where id=cid and published for update;
 if not found then raise exception 'This competition is unavailable.';end if;
 if not exists(select 1 from public.competition_entries where user_id=uid and competition_id=cid) then raise exception 'Join this competition before trading.';end if;
 if action='state' then
  base:=public.ryvo_board_market('state',jsonb_build_object('competitionId',cid));
  return base||jsonb_build_object(
   'prices',coalesce((select jsonb_agg(jsonb_build_object('piece',q.piece,'marketPrice',q.avg_price,'bestAsk',q.best_ask,'asks',q.ask_count) order by q.piece) from (
    select l.piece,round(avg(l.price_credits),2) avg_price,min(l.price_credits) best_ask,count(*) ask_count from public.ryvo_board_listings l
    where l.competition_id=cid and l.status='active' and (base->>'live')::boolean group by l.piece) q),'[]'),
   'bids',coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'piece',x.piece,'price',x.price_credits,'mine',x.buyer_id=uid,'buyer',coalesce(u.raw_user_meta_data->>'username','player'),'expiresAt',x.expires_at) order by x.price_credits desc,x.created_at)
    from public.ryvo_piece_bids x join auth.users u on u.id=x.buyer_id where x.competition_id=cid and x.status='open' and x.expires_at>now() and (base->>'live')::boolean),'[]'),
   'held',coalesce((select sum(x.price_credits) from public.ryvo_piece_bids x where x.competition_id=cid and x.buyer_id=uid and x.status='open'),0),
   'trades',coalesce((select jsonb_agg(to_jsonb(q) order by q.at desc) from (
    select l.piece,l.price_credits price,l.closed_at at from public.ryvo_board_listings l where l.competition_id=cid and l.status='sold'
    union all select x.piece,x.price_credits,x.closed_at from public.ryvo_piece_bids x where x.competition_id=cid and x.status='filled'
    order by at desc limit 60) q),'[]'));
 end if;
 if c.definition->>'status'<>'active' or (c.definition ? 'endsAt' and (c.definition->>'endsAt')::timestamptz<=now()) then raise exception 'Trading opens when registration fills and closes when the round ends.';end if;
 if action='bid' then
  if coalesce(payload->>'requestId','') !~ '^[a-zA-Z0-9-]{8,64}$' then raise exception 'Invalid bid request.';end if;
  select * into b from public.ryvo_piece_bids where request_id=uid::text||':'||(payload->>'requestId');
  if found then return jsonb_build_object('status',b.status,'bidId',b.id);end if;
  if coalesce(payload->>'piece','') !~ '^\d{1,2}$' or (payload->>'piece')::int>=(c.definition->>'total')::int then raise exception 'Choose a valid piece.';end if;
  if coalesce(payload->>'price','') !~ '^\d{1,7}$' or (payload->>'price')::bigint not between 100 and 1000000 then raise exception 'Enter a bid from 100 to 1,000,000 r/.';end if;
  if exists(select 1 from public.ryvo_board_finishers where competition_id=cid and user_id=uid) then raise exception 'Your board is already complete.';end if;
  slot:=(payload->>'piece')::int;price:=(payload->>'price')::bigint;
  select credits into bal from public.wallets where user_id=uid for update;
  if (select count(*) from public.ryvo_piece_bids where buyer_id=uid and status='open')>=20 then raise exception 'You can keep up to 20 open bids.';end if;
  if coalesce(bal,0)<price then raise exception 'Not enough available RYVO Credit.';end if;
  insert into public.ryvo_piece_bids(competition_id,buyer_id,piece,price_credits,request_id,expires_at) values(cid,uid,slot,price,uid::text||':'||(payload->>'requestId'),least(now()+interval '24 hours',coalesce((c.definition->>'endsAt')::timestamptz,now()+interval '24 hours'))) returning * into b;
  update public.wallets set credits=credits-price where user_id=uid;
  insert into public.wallet_entries(user_id,label,amount,currency,reference) values(uid,'Piece bid · credit held',-price,'RYVO','bid-hold:'||b.id);
  return jsonb_build_object('status','open','bidId',b.id);
 elsif action='accept-bid' then
  if b.buyer_id=uid then raise exception 'You cannot fill your own bid.';end if;
  if (payload->>'expectedPrice')::bigint is distinct from b.price_credits then raise exception 'Refresh the bid price before selling.';end if;
  if exists(select 1 from public.ryvo_board_finishers where competition_id=cid and user_id=b.buyer_id) then raise exception 'This buyer has already completed their board.';end if;
  perform 1 from public.player_boards where competition_id=cid and user_id=uid for update;
  if public.ryvo_board_spare(cid,uid,b.piece)<1 then raise exception 'You need an unlisted spare copy to fill this bid.';end if;
  finish:=public.ryvo_board_move(cid,uid,b.buyer_id,b.piece,b.price_credits,'bid-fill:'||b.id);
  update public.wallets set credits=credits+b.price_credits where user_id=uid;
  insert into public.wallet_entries(user_id,label,amount,currency,reference) values(uid,'Piece bid filled · sale',b.price_credits,'RYVO','bid-sale:'||b.id);
  update public.ryvo_piece_bids set status='filled',seller_id=uid,closed_at=now() where id=b.id;
  insert into public.ryvo_audit(actor,action,subject) values(uid,'board:bid-filled',b.id::text);
  return jsonb_build_object('status','filled','finish',finish);
 end if;
 raise exception 'Invalid exchange action.';
end $$;
revoke all on function public.ryvo_piece_exchange(text,jsonb) from public,anon;
grant execute on function public.ryvo_piece_exchange(text,jsonb) to authenticated;
commit;
