-- Run in Supabase SQL Editor after 202612040026_custom_fees_credit_pieces.sql.
-- Automatic tasks, and trading the pieces players unlock.
--
--  Tasks      besides social tasks the admin checks by hand, admins can add
--             tasks RYVO checks by itself: refer friends (they count once the
--             friend joins a competition), join competitions, open pieces, or
--             complete a board. The admin sets how many times and the RYVO
--             Credit reward. Only activity after the task was created counts.
--             When it's done, the player claims and is paid at once, once.
--  Universal  Universal pieces can't be listed or sent any more. They are
--             bought with RYVO Credit (priced by the competition's entry fee)
--             or earned, and every one opens on a board as a random copy from
--             what's left, so nobody can choose or predict the piece.
--             Listings and offers of Universal pieces still open are cancelled.
--  Trading    during the live round, a player can sell a spare copy (any copy
--             beyond the one on their board) in that competition's marketplace
--             at their price, or send it to one player in the competition by
--             username, at a price or free. The piece moves when the buyer pays
--             or the player accepts. Trades stop when the round ends.
-- Safe to run again.
begin;
do $$ begin
 if to_regprocedure('public.ryvo_board_take(text)') is null or to_regclass('public.ryvo_tasks') is null then
  raise exception 'Run 202612040026_custom_fees_credit_pieces.sql in this Supabase project first.';
 end if;
end $$;

-- Tasks -----------------------------------------------------------------------
alter table public.ryvo_tasks add column if not exists kind text not null default 'social';
alter table public.ryvo_tasks drop constraint if exists ryvo_tasks_kind_check;
alter table public.ryvo_tasks add constraint ryvo_tasks_kind_check check(kind in ('social','refer','join','draw','complete'));
alter table public.ryvo_tasks add column if not exists target int not null default 1;
alter table public.ryvo_tasks drop constraint if exists ryvo_tasks_target_check;
alter table public.ryvo_tasks add constraint ryvo_tasks_target_check check(target between 1 and 1000);
alter table public.ryvo_task_claims alter column x_username drop not null;

-- Two starter tasks, off until the admin sets the reward and switches them on.
insert into public.ryvo_tasks(title,description,action_label,reward_credits,sort,kind,target)
select 'Refer 1 friend to RYVO','Share your invite link. It counts when your friend signs up with it and joins a competition.','Get your link',1000,3,'refer',1
where not exists(select 1 from public.ryvo_tasks where kind='refer');
insert into public.ryvo_tasks(title,description,action_label,reward_credits,sort,kind,target)
select 'Join a competition','Join any competition on RYVO, free or paid.','Find a competition',500,4,'join',1
where not exists(select 1 from public.ryvo_tasks where kind='join');

-- How far a player is with an automatic task, counting only what happened after
-- the task was created.
create or replace function public.ryvo_task_progress(k public.ryvo_tasks, player uuid) returns int
language sql stable security definer set search_path='' as $$
 select (case k.kind
  when 'refer' then (select count(*) from public.ryvo_referrals r where r.referrer_id=player and r.created_at>=k.created_at
     and exists(select 1 from public.competition_entries e where e.user_id=r.referred_id))
  when 'join' then (select count(*) from public.competition_entries e where e.user_id=player and e.created_at>=k.created_at)
  when 'draw' then (select count(*) from public.ryvo_board_draws d where d.user_id=player and d.created_at>=k.created_at and d.source in ('draw','unlock'))
  when 'complete' then (select count(*) from public.ryvo_board_finishers f where f.user_id=player and f.completed_at>=k.created_at)
  else 0 end)::int
$$;
revoke all on function public.ryvo_task_progress(public.ryvo_tasks,uuid) from public, anon, authenticated;

create or replace function public.ryvo_tasks(action text, payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 uid uuid:=auth.uid();
 t public.ryvo_tasks; cl public.ryvo_task_claims;
 handle text:=lower(regexp_replace(trim(coalesce(payload->>'xUsername','')),'^@',''));
 proof text:=nullif(trim(coalesce(payload->>'proofUrl','')),'');
 who uuid; amount bigint; v_note text; drop_id uuid; done int;
 v_kind text:=coalesce(nullif(payload->>'kind',''),'social'); v_target int;
begin
 -- Anyone: the live tasks; signed in, with your claims.
 if action='list' then
  return jsonb_build_object('tasks',coalesce((select jsonb_agg(jsonb_build_object('id',k.id,'title',k.title,'description',k.description,
    'actionLabel',k.action_label,'actionUrl',k.action_url,'reward',k.reward_credits,
    'kind',k.kind,'target',k.target,
    'progress',case when uid is null or k.kind='social' then null else least(k.target,public.ryvo_task_progress(k,uid)) end,
    'claim',(select jsonb_build_object('status',c.status,'note',c.note,'xUsername',c.x_username,'reward',c.reward_credits)
             from public.ryvo_task_claims c where c.task_id=k.id and c.user_id=uid)) order by k.sort, k.created_at)
   from public.ryvo_tasks k where k.active and (k.kind<>'social' or k.action_url is not null)),'[]'::jsonb),
   'xUsername',(select c.x_username from public.ryvo_task_claims c where c.user_id=uid order by c.created_at desc limit 1));
 end if;

 if uid is null then raise exception 'Sign in to do tasks.'; end if;

 -- A player says they've done a task.
 if action='claim' then
  select * into t from public.ryvo_tasks where id=nullif(payload->>'taskId','')::uuid and active and (kind<>'social' or action_url is not null);
  if t.id is null then raise exception 'This task isn''t available right now.'; end if;
  -- Automatic tasks: RYVO checks the activity itself and pays straight away.
  if t.kind<>'social' then
   select * into cl from public.ryvo_task_claims where task_id=t.id and user_id=uid for update;
   if cl.status='approved' then raise exception 'You''ve already been rewarded for this task.'; end if;
   done:=public.ryvo_task_progress(t,uid);
   if done<t.target then raise exception 'Finish the task first: % of % done.', done, t.target; end if;
   insert into public.ryvo_task_claims(task_id,user_id,reward_credits,status,reviewed_at) values(t.id,uid,t.reward_credits,'approved',now())
   on conflict(task_id,user_id) do update set status='approved',reward_credits=excluded.reward_credits,note=null,reviewed_at=now(),reviewed_by=null
    where public.ryvo_task_claims.status<>'approved'
   returning * into cl;
   if cl.id is null then raise exception 'You''ve already been rewarded for this task.'; end if;
   perform public.ryvo_grant_credits(uid,cl.reward_credits,'Task reward · '||t.title,'task:'||cl.id);
   return public.ryvo_tasks('list');
  end if;
  if handle !~ '^[a-z0-9_]{1,15}$' then raise exception 'Enter your X username: letters, numbers or _ (up to 15).'; end if;
  if proof is not null and proof !~ '^https://' then raise exception 'Paste a full link that starts with https://'; end if;
  select * into cl from public.ryvo_task_claims where task_id=t.id and user_id=uid for update;
  if cl.status='approved' then raise exception 'You''ve already been rewarded for this task.'; end if;
  if cl.status='pending' then raise exception 'This task is already waiting for review.'; end if;
  insert into public.ryvo_task_claims(task_id,user_id,x_username,proof_url,reward_credits) values(t.id,uid,handle,proof,t.reward_credits)
  on conflict(task_id,user_id) do update set x_username=excluded.x_username,proof_url=excluded.proof_url,reward_credits=excluded.reward_credits,
   status='pending',note=null,created_at=now(),reviewed_at=null,reviewed_by=null;
  return public.ryvo_tasks('list');
 end if;

 if not exists(select 1 from public.ryvo_staff where user_id=uid and role='admin') then raise exception 'Administrator access required.'; end if;

 if action='admin' then
  return jsonb_build_object(
   'pending',(select count(*) from public.ryvo_task_claims where status='pending'),
   'tasks',coalesce((select jsonb_agg(jsonb_build_object('id',k.id,'title',k.title,'description',k.description,'actionLabel',k.action_label,'kind',k.kind,'target',k.target,
     'actionUrl',k.action_url,'reward',k.reward_credits,'active',k.active,'sort',k.sort,
     'done',(select count(*) from public.ryvo_task_claims c where c.task_id=k.id and c.status='approved')) order by k.sort,k.created_at)
    from public.ryvo_tasks k),'[]'::jsonb),
   'claims',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'task',k.title,'kind',k.kind,'xUsername',c.x_username,'proofUrl',c.proof_url,'reward',c.reward_credits,
     'status',c.status,'note',c.note,'createdAt',c.created_at,'ryvoUsername',u.raw_user_meta_data->>'username','email',u.email) order by c.created_at)
    from public.ryvo_task_claims c join public.ryvo_tasks k on k.id=c.task_id join auth.users u on u.id=c.user_id
    where c.status='pending' or c.reviewed_at>now()-interval '3 days'),'[]'::jsonb),
   'airdrops',coalesce((select jsonb_agg(x order by x->>'createdAt' desc) from (select jsonb_build_object('id',a.id,'credits',a.credits,'note',a.note,'createdAt',a.created_at,
     'ryvoUsername',u.raw_user_meta_data->>'username','email',u.email) x
    from public.ryvo_airdrops a join auth.users u on u.id=a.user_id order by a.created_at desc limit 20) d),'[]'::jsonb));
 end if;

 -- The number waiting, for the admin's badge.
 if action='queue' then
  return jsonb_build_object('pending',(select count(*) from public.ryvo_task_claims where status='pending'));
 end if;

 if action='save-task' then
  if v_kind not in ('social','refer','join','draw','complete') then raise exception 'Choose what the player has to do.'; end if;
  if coalesce(payload->>'target','1') !~ '^\d{1,4}$' then raise exception 'Set how many times: 1 to 1,000.'; end if;
  v_target:=case when v_kind='social' then 1 else coalesce((payload->>'target')::int,1) end;
  if v_target not between 1 and 1000 then raise exception 'Set how many times: 1 to 1,000.'; end if;
  if coalesce(payload->>'reward','') !~ '^\d{1,7}$' or (payload->>'reward')::bigint not between 1 and 1000000 then
   raise exception 'Set a reward from 1 to 1,000,000 RYVO Credit.'; end if;
  if nullif(payload->>'id','') is null then
   insert into public.ryvo_tasks(title,description,action_label,action_url,reward_credits,active,sort,kind,target)
   values(trim(payload->>'title'),coalesce(trim(payload->>'description'),''),coalesce(nullif(trim(payload->>'actionLabel'),''),'Open on X'),
    case when v_kind='social' then nullif(trim(coalesce(payload->>'actionUrl','')),'') end,(payload->>'reward')::bigint,coalesce((payload->>'active')::boolean,false),
    coalesce((payload->>'sort')::int,(select coalesce(max(sort),0)+1 from public.ryvo_tasks)),v_kind,v_target);
  else
   update public.ryvo_tasks set title=trim(payload->>'title'),description=coalesce(trim(payload->>'description'),''),
    action_label=coalesce(nullif(trim(payload->>'actionLabel'),''),'Open on X'),
    action_url=case when v_kind='social' then nullif(trim(coalesce(payload->>'actionUrl','')),'') end,
    reward_credits=(payload->>'reward')::bigint,active=coalesce((payload->>'active')::boolean,active),kind=v_kind,target=v_target
   where id=(payload->>'id')::uuid;
   if not found then raise exception 'Task not found.'; end if;
  end if;
  if v_kind='social' and coalesce((payload->>'active')::boolean,false) and nullif(trim(coalesce(payload->>'actionUrl','')),'') is null then
   raise exception 'Add the X link before switching the task on.';
  end if;
  insert into public.ryvo_audit(actor,action,subject) values(uid,'task:save',coalesce(payload->>'id','new'));
  return public.ryvo_tasks('admin');
 end if;

 if action='review' then
  select * into cl from public.ryvo_task_claims where id=nullif(payload->>'claimId','')::uuid for update;
  if cl.id is null then raise exception 'Claim not found.'; end if;
  if cl.status<>'pending' then raise exception 'This claim has already been reviewed.'; end if;
  v_note:=nullif(left(trim(coalesce(payload->>'note','')),200),'');
  if payload->>'decision'='approve' then
   select * into t from public.ryvo_tasks where id=cl.task_id;
   perform public.ryvo_grant_credits(cl.user_id,cl.reward_credits,'Task reward · '||t.title,'task:'||cl.id);
   update public.ryvo_task_claims set status='approved',note=v_note,reviewed_at=now(),reviewed_by=uid where id=cl.id;
  elsif payload->>'decision'='reject' then
   update public.ryvo_task_claims set status='rejected',note=v_note,reviewed_at=now(),reviewed_by=uid where id=cl.id;
  else raise exception 'Unknown decision.'; end if;
  insert into public.ryvo_audit(actor,action,subject) values(uid,'task:'||(payload->>'decision'),cl.id::text);
  return public.ryvo_tasks('admin');
 end if;

 -- Send RYVO Credit straight to a player.
 if action='airdrop' then
  amount:=(payload->>'credits')::bigint;
  if amount is null or amount<1 or amount>10000000 then raise exception 'Enter 1 to 10,000,000 RYVO Credit.'; end if;
  v_note:=left(trim(coalesce(payload->>'note','')),120);
  if length(v_note)<1 then raise exception 'Add a short note the player will see.'; end if;
  select u.id into who from auth.users u
   where lower(u.raw_user_meta_data->>'username')=lower(regexp_replace(trim(coalesce(payload->>'recipient','')),'^@',''))
      or lower(u.email)=lower(trim(coalesce(payload->>'recipient','')))
   order by u.created_at limit 1;
  if who is null then raise exception 'No player has that username or email.'; end if;
  insert into public.ryvo_airdrops(user_id,credits,note,created_by) values(who,amount,v_note,uid) returning id into drop_id;
  perform public.ryvo_grant_credits(who,amount,'Airdrop · '||v_note,'airdrop:'||drop_id);
  insert into public.ryvo_audit(actor,action,subject) values(uid,'airdrop',drop_id::text);
  return public.ryvo_tasks('admin');
 end if;

 raise exception 'Unknown action.';
end $$;
revoke all on function public.ryvo_tasks(text,jsonb) from public;
grant execute on function public.ryvo_tasks(text,jsonb) to anon, authenticated;


-- Universal pieces: no more selling or sending -------------------------------
update public.ryvo_universal_listings set status='cancelled',closed_at=now() where status='active';
update public.ryvo_piece_offers set status='cancelled',closed_at=now() where status='pending';

-- Trading unlocked pieces -----------------------------------------------------
alter table public.ryvo_board_draws drop constraint if exists ryvo_board_draws_source_check;
alter table public.ryvo_board_draws add constraint ryvo_board_draws_source_check check(source in ('draw','universal','unlock','trade'));

create table if not exists public.ryvo_board_listings(
 id uuid primary key default gen_random_uuid(),
 competition_id text not null references public.competitions(id),
 seller_id uuid not null references auth.users(id),
 piece int not null check(piece>=0),
 price_credits bigint not null check(price_credits between 100 and 1000000),
 status text not null default 'active' check(status in ('active','sold','cancelled')),
 buyer_id uuid references auth.users(id),
 created_at timestamptz not null default now(),
 closed_at timestamptz
);
create index if not exists ryvo_board_listings_open on public.ryvo_board_listings(competition_id,status,price_credits);
create index if not exists ryvo_board_listings_seller on public.ryvo_board_listings(seller_id,competition_id,status);
create table if not exists public.ryvo_board_offers(
 id uuid primary key default gen_random_uuid(),
 competition_id text not null references public.competitions(id),
 seller_id uuid not null references auth.users(id),
 recipient_id uuid not null references auth.users(id),
 piece int not null check(piece>=0),
 price_credits bigint not null check(price_credits between 0 and 1000000),
 note text check(note is null or length(note)<=120),
 status text not null default 'pending' check(status in ('pending','accepted','declined','cancelled','expired')),
 created_at timestamptz not null default now(),
 expires_at timestamptz not null,
 closed_at timestamptz,
 check(seller_id<>recipient_id)
);
create index if not exists ryvo_board_offers_recipient on public.ryvo_board_offers(recipient_id,status);
create index if not exists ryvo_board_offers_seller on public.ryvo_board_offers(seller_id,competition_id,status);
alter table public.ryvo_board_listings enable row level security;
alter table public.ryvo_board_offers enable row level security;
revoke all on public.ryvo_board_listings, public.ryvo_board_offers from anon, authenticated;

-- Copies of one piece a player can still trade: what they hold, less the one
-- that stays on their board, less what's already listed or offered.
create or replace function public.ryvo_board_spare(competition text, player uuid, slot int) returns int
language sql stable security definer set search_path='' as $$
 select (coalesce((select count(*) from public.player_boards b, unnest(b.pieces) p where b.competition_id=competition and b.user_id=player and p=slot),0)
  - 1
  - (select count(*) from public.ryvo_board_listings l where l.competition_id=competition and l.seller_id=player and l.piece=slot and l.status='active')
  - (select count(*) from public.ryvo_board_offers o where o.competition_id=competition and o.seller_id=player and o.piece=slot and o.status='pending' and o.expires_at>now()))::int
$$;

-- Move one copy from the seller's board to the buyer's.
create or replace function public.ryvo_board_move(competition text, seller uuid, buyer uuid, slot int, price bigint, ref text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare arr int[]; pos int;
begin
 select b.pieces into arr from public.player_boards b where b.competition_id=competition and b.user_id=seller for update;
 pos:=array_position(arr,slot);
 if pos is null or (select count(*) from unnest(arr) p where p=slot)<2 then raise exception 'The seller no longer has a spare copy of this piece.'; end if;
 update public.player_boards set pieces=arr[1:pos-1]||arr[pos+1:] where competition_id=competition and user_id=seller;
 update public.player_boards set pieces=array_append(pieces,slot) where competition_id=competition and user_id=buyer;
 if not found then raise exception 'Join this competition first.'; end if;
 insert into public.ryvo_board_draws(competition_id,user_id,piece,price,source,request_id) values(competition,buyer,slot,price,'trade',ref);
 return public.ryvo_board_check_finish(competition,buyer);
end $$;
revoke all on function public.ryvo_board_spare(text,uuid,int), public.ryvo_board_move(text,uuid,uuid,int,bigint,text) from public, anon, authenticated;

create or replace function public.ryvo_board_market(action text, payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); cid text:=payload->>'competitionId'; c public.competitions; total int; ended boolean; live boolean; title text;
 l public.ryvo_board_listings; o public.ryvo_board_offers; slot int; price bigint; bal bigint; v_to uuid; v_handle text; v_seller text; v_buyer text; finish jsonb;
begin
 if uid is null then raise exception 'Sign in to continue.'; end if;
 update public.ryvo_board_offers set status='expired',closed_at=now() where status='pending' and expires_at<=now() and (seller_id=uid or recipient_id=uid);

 -- Pieces offered to you, on every board.
 if action='inbox' then
  return coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'competitionId',x.competition_id,'title',k.definition->>'title','piece',x.piece,
     'price',x.price_credits,'note',x.note,'expiresAt',x.expires_at,'from',coalesce(u.raw_user_meta_data->>'username','player')) order by x.created_at desc)
   from public.ryvo_board_offers x join public.competitions k on k.id=x.competition_id join auth.users u on u.id=x.seller_id
   where x.recipient_id=uid and x.status='pending' and k.definition->>'status'='active'),'[]');
 end if;

 if action='cancel' then
  update public.ryvo_board_listings set status='cancelled',closed_at=now() where id=nullif(payload->>'listingId','')::uuid and seller_id=uid and status='active';
  if not found then raise exception 'This listing is no longer active.'; end if;
  return jsonb_build_object('status','cancelled');
 end if;
 if action='cancel-offer' then
  update public.ryvo_board_offers set status='cancelled',closed_at=now() where id=nullif(payload->>'offerId','')::uuid and seller_id=uid and status='pending';
  if not found then raise exception 'This offer is no longer open.'; end if;
  return jsonb_build_object('status','cancelled');
 end if;
 if action='decline-offer' then
  update public.ryvo_board_offers set status='declined',closed_at=now() where id=nullif(payload->>'offerId','')::uuid and recipient_id=uid and status='pending';
  if not found then raise exception 'This offer is no longer open.'; end if;
  return jsonb_build_object('status','declined');
 end if;

 if action='buy' then
  select * into l from public.ryvo_board_listings where id=nullif(payload->>'listingId','')::uuid for update;
  if not found or l.status<>'active' then raise exception 'This piece has already been sold.'; end if;
  cid:=l.competition_id;
 elsif action='accept-offer' then
  select * into o from public.ryvo_board_offers where id=nullif(payload->>'offerId','')::uuid for update;
  if not found or o.recipient_id<>uid or o.status<>'pending' then raise exception 'This offer is no longer open.'; end if;
  cid:=o.competition_id;
 end if;

 perform public.ryvo_board_settle(cid);
 select * into c from public.competitions where id=cid and published;
 if not found then raise exception 'This competition is unavailable.'; end if;
 total:=(c.definition->>'total')::int; title:=c.definition->>'title';
 ended:=c.definition->>'status'='ended' or (c.definition ? 'endsAt' and (c.definition->>'endsAt')::timestamptz<now());
 live:=c.definition->>'status'='active' and not ended;
 if not exists(select 1 from public.competition_entries where competition_id=cid and user_id=uid) then raise exception 'Join this competition to trade its pieces.'; end if;

 if action='state' then
  return jsonb_build_object('live',live,
   'credits',coalesce((select w.credits from public.wallets w where w.user_id=uid),0),
   'listings',case when live then coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'piece',x.piece,'price',x.price_credits,'mine',x.seller_id=uid,
      'seller',coalesce(u.raw_user_meta_data->>'username','player'),'listedAt',x.created_at) order by x.piece, x.price_credits, x.created_at)
     from public.ryvo_board_listings x join auth.users u on u.id=x.seller_id where x.competition_id=cid and x.status='active'),'[]') else '[]' end,
   'offersIn',case when live then coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'piece',x.piece,'price',x.price_credits,'note',x.note,'expiresAt',x.expires_at,
      'from',coalesce(u.raw_user_meta_data->>'username','player')) order by x.created_at desc)
     from public.ryvo_board_offers x join auth.users u on u.id=x.seller_id where x.competition_id=cid and x.recipient_id=uid and x.status='pending'),'[]') else '[]' end,
   'offersOut',case when live then coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'piece',x.piece,'price',x.price_credits,'expiresAt',x.expires_at,
      'to',coalesce(u.raw_user_meta_data->>'username','player')) order by x.created_at desc)
     from public.ryvo_board_offers x join auth.users u on u.id=x.recipient_id where x.competition_id=cid and x.seller_id=uid and x.status='pending'),'[]') else '[]' end,
   'spare',case when live then coalesce((select jsonb_agg(jsonb_build_object('piece',s.p,'count',s.n) order by s.p) from (
      select d.p, public.ryvo_board_spare(cid,uid,d.p) as n from (select distinct p from public.player_boards b, unnest(b.pieces) p where b.competition_id=cid and b.user_id=uid) d) s
     where s.n>0),'[]') else '[]' end);
 end if;

 if not live then raise exception '%', case when ended then 'This round has ended, so its pieces can''t be traded.' else 'Trading opens when the round goes live.' end; end if;

 -- Sell a spare copy to anyone in this competition.
 if action='list' then
  if coalesce(payload->>'piece','') !~ '^\d{1,4}$' or (payload->>'piece')::int>=total then raise exception 'Choose one of your pieces.'; end if;
  slot:=(payload->>'piece')::int;
  if coalesce(payload->>'price','') !~ '^\d{1,7}$' or (payload->>'price')::bigint not between 100 and 1000000 then raise exception 'Set a price from 100 to 1,000,000 r/.'; end if;
  price:=(payload->>'price')::bigint;
  perform 1 from public.player_boards where competition_id=cid and user_id=uid for update;
  if public.ryvo_board_spare(cid,uid,slot)<1 then raise exception 'You can only trade a spare copy. Keep one #% on your board.', lpad((slot+1)::text,2,'0'); end if;
  if (select count(*) from public.ryvo_board_listings where competition_id=cid and seller_id=uid and status='active')>=20 then
   raise exception 'You have 20 pieces listed here. Cancel one or wait for a sale.'; end if;
  insert into public.ryvo_board_listings(competition_id,seller_id,piece,price_credits) values(cid,uid,slot,price) returning * into l;
  insert into public.ryvo_audit(actor,action,subject) values(uid,'board:list',l.id::text);
  return jsonb_build_object('status','listed','listingId',l.id,'piece',slot,'price',price);
 end if;

 if action='buy' then
  if l.seller_id=uid then raise exception 'You can''t buy your own listing.'; end if;
  if payload ? 'expectedPrice' and (payload->>'expectedPrice')::bigint<>l.price_credits then raise exception 'The price of this piece changed.'; end if;
  if exists(select 1 from public.ryvo_board_finishers f where f.competition_id=cid and f.user_id=uid) then raise exception 'Your board is already complete.'; end if;
  select w.credits into bal from public.wallets w where w.user_id=uid for update;
  if coalesce(bal,0)<l.price_credits then
   raise exception 'This piece costs % r/. You have % r/.', to_char(l.price_credits,'FM999,999,999'), to_char(coalesce(bal,0),'FM999,999,999,990'); end if;
  select coalesce(raw_user_meta_data->>'username','player') into v_seller from auth.users where id=l.seller_id;
  select coalesce(raw_user_meta_data->>'username','player') into v_buyer from auth.users where id=uid;
  finish:=public.ryvo_board_move(cid,l.seller_id,uid,l.piece,l.price_credits,'trade:'||l.id);
  update public.wallets set credits=credits-l.price_credits where user_id=uid;
  insert into public.wallet_entries(user_id,label,amount,currency,reference) values(uid,left('Piece #'||lpad((l.piece+1)::text,2,'0')||' · '||title||' · from @'||v_seller,200),-l.price_credits,'RYVO','trade-buy:'||l.id);
  insert into public.wallets(user_id,credits) values(l.seller_id,l.price_credits) on conflict(user_id) do update set credits=public.wallets.credits+excluded.credits;
  insert into public.wallet_entries(user_id,label,amount,currency,reference) values(l.seller_id,left('Piece #'||lpad((l.piece+1)::text,2,'0')||' · '||title||' · to @'||v_buyer,200),l.price_credits,'RYVO','trade-sale:'||l.id);
  update public.ryvo_board_listings set status='sold',buyer_id=uid,closed_at=now() where id=l.id;
  return jsonb_build_object('status','sold','piece',l.piece,'price',l.price_credits,'finish',finish);
 end if;

 -- Send a spare copy to one player here, at a price or free.
 if action='offer' then
  if coalesce(payload->>'piece','') !~ '^\d{1,4}$' or (payload->>'piece')::int>=total then raise exception 'Choose one of your pieces.'; end if;
  slot:=(payload->>'piece')::int;
  if coalesce(payload->>'price','') !~ '^\d{1,7}$' or (payload->>'price')::bigint>1000000 then raise exception 'Set a price from 0 to 1,000,000 r/.'; end if;
  price:=(payload->>'price')::bigint;
  v_handle:=lower(trim(ltrim(trim(coalesce(payload->>'to','')),'@')));
  if v_handle !~ '^[a-z0-9_.]{2,30}$' then raise exception 'Enter the player''s username.'; end if;
  select u.id into v_to from auth.users u where lower(u.raw_user_meta_data->>'username')=v_handle order by u.created_at limit 1;
  if v_to is null then raise exception 'No player uses the username @%.', v_handle; end if;
  if v_to=uid then raise exception 'You can''t send a piece to yourself.'; end if;
  if not exists(select 1 from public.competition_entries where competition_id=cid and user_id=v_to) then
   raise exception '@% hasn''t joined this competition, so they can''t take its pieces.', v_handle; end if;
  perform 1 from public.player_boards where competition_id=cid and user_id=uid for update;
  if public.ryvo_board_spare(cid,uid,slot)<1 then raise exception 'You can only trade a spare copy. Keep one #% on your board.', lpad((slot+1)::text,2,'0'); end if;
  if (select count(*) from public.ryvo_board_offers where seller_id=uid and status='pending' and expires_at>now())>=20 then
   raise exception 'You have 20 offers waiting. Cancel one or wait for an answer.'; end if;
  insert into public.ryvo_board_offers(competition_id,seller_id,recipient_id,piece,price_credits,note,expires_at)
  values(cid,uid,v_to,slot,price,nullif(left(trim(coalesce(payload->>'note','')),120),''),
   least(now()+interval '7 days',coalesce((c.definition->>'endsAt')::timestamptz,now()+interval '7 days'))) returning * into o;
  insert into public.ryvo_audit(actor,action,subject) values(uid,'board:offer',o.id::text);
  return jsonb_build_object('status','offered','offerId',o.id,'to',v_handle,'piece',slot,'price',price,'expiresAt',o.expires_at);
 end if;

 if action='accept-offer' then
  if o.expires_at<=now() then update public.ryvo_board_offers set status='expired',closed_at=now() where id=o.id; return jsonb_build_object('status','expired'); end if;
  if payload ? 'expectedPrice' and (payload->>'expectedPrice')::bigint<>o.price_credits then raise exception 'The price of this offer changed.'; end if;
  if exists(select 1 from public.ryvo_board_finishers f where f.competition_id=cid and f.user_id=uid) then raise exception 'Your board is already complete.'; end if;
  if o.price_credits>0 then
   select w.credits into bal from public.wallets w where w.user_id=uid for update;
   if coalesce(bal,0)<o.price_credits then
    raise exception 'This piece costs % r/. You have % r/.', to_char(o.price_credits,'FM999,999,999'), to_char(coalesce(bal,0),'FM999,999,999,990'); end if;
  end if;
  select coalesce(raw_user_meta_data->>'username','player') into v_seller from auth.users where id=o.seller_id;
  select coalesce(raw_user_meta_data->>'username','player') into v_buyer from auth.users where id=uid;
  finish:=public.ryvo_board_move(cid,o.seller_id,uid,o.piece,o.price_credits,'trade-offer:'||o.id);
  if o.price_credits>0 then
   update public.wallets set credits=credits-o.price_credits where user_id=uid;
   insert into public.wallet_entries(user_id,label,amount,currency,reference) values(uid,left('Piece #'||lpad((o.piece+1)::text,2,'0')||' · '||title||' · from @'||v_seller,200),-o.price_credits,'RYVO','trade-offer-buy:'||o.id);
   insert into public.wallets(user_id,credits) values(o.seller_id,o.price_credits) on conflict(user_id) do update set credits=public.wallets.credits+excluded.credits;
   insert into public.wallet_entries(user_id,label,amount,currency,reference) values(o.seller_id,left('Piece #'||lpad((o.piece+1)::text,2,'0')||' · '||title||' · to @'||v_buyer,200),o.price_credits,'RYVO','trade-offer-sale:'||o.id);
  end if;
  update public.ryvo_board_offers set status='accepted',closed_at=now() where id=o.id;
  return jsonb_build_object('status','accepted','piece',o.piece,'price',o.price_credits,'finish',finish);
 end if;

 raise exception 'Invalid request.';
end $$;
revoke all on function public.ryvo_board_market(text,jsonb) from public, anon, authenticated;
grant execute on function public.ryvo_board_market(text,jsonb) to authenticated;

create or replace function public.ryvo_universal(action text, payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); e public.ryvo_universal_entitlements; l public.ryvo_universal_listings; c public.competitions; o public.ryvo_piece_offers;
 micro bigint; price bigint; bal bigint; tp public.token_program; v_ids uuid[]; v_to uuid; v_handle text; v_name text;
begin
 if uid is null then raise exception 'Sign in to continue.'; end if;
 perform public.ryvo_board_settle_due();
 update public.ryvo_piece_offers set status='expired',closed_at=now() where status='pending' and expires_at<=now() and (seller_id=uid or recipient_id=uid);
 -- Universal pieces are only bought with RYVO Credit and unlocked on a board. The
 -- piece that comes out can then be listed or sent from that board.
 if action in ('list','offer','buy','accept-offer') then
  raise exception 'Universal pieces can''t be sold or sent. Unlock one on a board you''ve joined, then list or send the piece you get.';
 end if;

 if action='state' then
  return jsonb_build_object(
   'pieces',coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'source',x.source,'expiresAt',x.expires_at,
      'listingId',(select id from public.ryvo_universal_listings where entitlement_id=x.id and status='active'),
      'offerId',(select id from public.ryvo_piece_offers where entitlement_id=x.id and status='pending'))
      order by x.expires_at) from public.ryvo_universal_entitlements x
     where x.user_id=uid and x.redeemed_at is null and x.expires_at>now() and x.competition_id is null),'[]'),
   'boardPieces',coalesce((select jsonb_agg(jsonb_build_object('competitionId',q.competition_id,'title',q.title,'count',q.n)) from (
     select x.competition_id, k.definition->>'title' as title, count(*) as n from public.ryvo_universal_entitlements x join public.competitions k on k.id=x.competition_id
     where x.user_id=uid and x.redeemed_at is null and x.expires_at>now() group by x.competition_id, k.definition->>'title') q),'[]'),
   'tokenBatch',10,
   'tokenRate',public.ryvo_universal_token_rate(),
   'tokenMicro',coalesce((select token_micro from public.wallets where user_id=uid),0),
   'credits',coalesce((select credits from public.wallets where user_id=uid),0),
   'fromBoards',coalesce((select jsonb_agg(jsonb_build_object('competitionId',s.competition_id,'title',k.definition->>'title','uniquePieces',s.unique_pieces,'universal',s.universal_issued,'at',s.created_at) order by s.created_at desc)
     from public.ryvo_board_settlements s join public.competitions k on k.id=s.competition_id where s.user_id=uid and s.created_at>now()-interval '30 days'),'[]'),
   'competitions',coalesce((select jsonb_agg(jsonb_build_object('id',k.id,'title',k.definition->>'title',
      'price',public.ryvo_universal_credit_price(k.definition),'status',k.definition->>'status',
      'sealed',(select count(*) from public.ryvo_universal_entitlements x where x.user_id=uid and x.competition_id=k.id and x.redeemed_at is null and x.expires_at>now())))
     from public.competitions k join public.competition_entries ce on ce.competition_id=k.id and ce.user_id=uid
     where k.definition->>'status' in ('open','active') and k.published),'[]'),
   'offersIn',coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'price',x.price_credits,'note',x.note,'expiresAt',x.expires_at,'createdAt',x.created_at,
      'from',coalesce(u.raw_user_meta_data->>'username','player')) order by x.created_at desc)
     from public.ryvo_piece_offers x join auth.users u on u.id=x.seller_id where x.recipient_id=uid and x.status='pending'),'[]'),
   'offersOut',coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'price',x.price_credits,'note',x.note,'expiresAt',x.expires_at,'createdAt',x.created_at,
      'to',coalesce(u.raw_user_meta_data->>'username','player'),'pieceId',x.entitlement_id) order by x.created_at desc)
     from public.ryvo_piece_offers x join auth.users u on u.id=x.recipient_id where x.seller_id=uid and x.status='pending'),'[]'));
 end if;

 if action='market' then
  return coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'price',x.price_credits,'mine',x.seller_id=uid,'listedAt',x.created_at) order by x.price_credits)
   from public.ryvo_universal_listings x where x.competition_id=payload->>'competitionId' and x.status='active'),'[]');
 end if;

 if action='to-token' then
  select * into tp from public.token_program where id=1 for update;
  select array_agg(q.id) into v_ids from (
   select x.id from public.ryvo_universal_entitlements x
   where x.user_id=uid and x.redeemed_at is null and x.expires_at>now() and not public.ryvo_piece_busy(x.id)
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

 if action='to-usd' then raise exception 'Universal pieces can only be turned into RYVO Token.'; end if;

 if action='list' then
  select * into e from public.ryvo_universal_entitlements where id=(payload->>'id')::uuid and user_id=uid for update;
  if not found or e.redeemed_at is not null or e.expires_at<=now() then raise exception 'This Universal piece is no longer available.'; end if;
  if public.ryvo_piece_busy(e.id) then raise exception 'This piece is already listed or offered to a player.'; end if;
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
  insert into public.wallets(user_id,credits) values(l.seller_id,l.price_credits) on conflict(user_id) do update set credits=public.wallets.credits+excluded.credits;
  insert into public.wallet_entries(user_id,label,amount,currency,reference) values(l.seller_id,'Universal piece · sold',l.price_credits,'RYVO','universal-sale:'||l.id);
  update public.ryvo_universal_entitlements set redeemed_at=now(),redeemed_for='sold' where id=e.id;
  insert into public.ryvo_universal_entitlements(user_id,source,source_reference,issued_at,expires_at) values(uid,'purchase','purchase:'||l.id,e.issued_at,e.expires_at);
  update public.ryvo_universal_listings set status='sold',buyer_id=uid,closed_at=now() where id=l.id;
  return jsonb_build_object('status','sold','sellerCredits',l.price_credits);
 end if;

 -- Send a piece straight to one player, at a price.
 if action='offer' then
  select * into e from public.ryvo_universal_entitlements where id=(payload->>'id')::uuid and user_id=uid for update;
  if not found or e.redeemed_at is not null or e.expires_at<=now() then raise exception 'This Universal piece is no longer available.'; end if;
  if public.ryvo_piece_busy(e.id) then raise exception 'This piece is already listed or offered to a player.'; end if;
  v_handle:=lower(trim(ltrim(trim(coalesce(payload->>'to','')),'@')));
  if v_handle !~ '^[a-z0-9_.]{2,30}$' then raise exception 'Enter the player''s username.'; end if;
  select u.id into v_to from auth.users u where lower(u.raw_user_meta_data->>'username')=v_handle order by u.created_at limit 1;
  if v_to is null then raise exception 'No player uses the username @%.', v_handle; end if;
  if v_to=uid then raise exception 'You can''t send a piece to yourself.'; end if;
  if coalesce(payload->>'price','') !~ '^\d{1,7}$' then raise exception 'Set a price from 100 to 1,000,000 r/.'; end if;
  price:=(payload->>'price')::bigint;
  if price not between 100 and 1000000 then raise exception 'Set a price from 100 to 1,000,000 r/.'; end if;
  if (select count(*) from public.ryvo_piece_offers where seller_id=uid and status='pending')>=20 then
   raise exception 'You have 20 offers waiting. Cancel one or wait for an answer.'; end if;
  insert into public.ryvo_piece_offers(seller_id,recipient_id,entitlement_id,price_credits,note,expires_at)
  values(uid,v_to,e.id,price,nullif(left(trim(coalesce(payload->>'note','')),120),''),least(e.expires_at,now()+interval '7 days')) returning * into o;
  insert into public.ryvo_audit(actor,action,subject) values(uid,'piece:offer',o.id::text);
  return jsonb_build_object('status','offered','offerId',o.id,'to',v_handle,'price',price,'expiresAt',o.expires_at);
 end if;

 if action='cancel-offer' then
  update public.ryvo_piece_offers set status='cancelled',closed_at=now() where id=(payload->>'offerId')::uuid and seller_id=uid and status='pending';
  if not found then raise exception 'This offer is no longer open.'; end if;
  return jsonb_build_object('status','cancelled');
 end if;

 if action='decline-offer' then
  update public.ryvo_piece_offers set status='declined',closed_at=now() where id=(payload->>'offerId')::uuid and recipient_id=uid and status='pending';
  if not found then raise exception 'This offer is no longer open.'; end if;
  return jsonb_build_object('status','declined');
 end if;

 if action='accept-offer' then
  select * into o from public.ryvo_piece_offers where id=(payload->>'offerId')::uuid and recipient_id=uid for update;
  if not found or o.status<>'pending' then raise exception 'This offer is no longer open.'; end if;
  if payload ? 'expectedPrice' and (payload->>'expectedPrice')::bigint<>o.price_credits then raise exception 'The price of this offer changed.'; end if;
  select * into e from public.ryvo_universal_entitlements where id=o.entitlement_id for update;
  if e.user_id<>o.seller_id or e.redeemed_at is not null or e.expires_at<=now() then
   update public.ryvo_piece_offers set status='expired',closed_at=now() where id=o.id;
   raise exception 'This piece is no longer available.'; end if;
  select w.credits into bal from public.wallets w where w.user_id=uid for update;
  if coalesce(bal,0)<o.price_credits then
   raise exception 'This piece costs % r/. You have % r/.', to_char(o.price_credits,'FM999,999,999'), to_char(coalesce(bal,0),'FM999,999,999,990'); end if;
  select coalesce(raw_user_meta_data->>'username','player') into v_name from auth.users where id=o.seller_id;
  update public.wallets w set credits=w.credits-o.price_credits where w.user_id=uid;
  insert into public.wallet_entries(user_id,label,amount,currency,reference) values(uid,left('Universal piece · from @'||v_name,200),-o.price_credits,'RYVO','offer-buy:'||o.id);
  insert into public.wallets(user_id,credits) values(o.seller_id,o.price_credits) on conflict(user_id) do update set credits=public.wallets.credits+excluded.credits;
  select coalesce(raw_user_meta_data->>'username','player') into v_name from auth.users where id=uid;
  insert into public.wallet_entries(user_id,label,amount,currency,reference) values(o.seller_id,left('Universal piece · to @'||v_name,200),o.price_credits,'RYVO','offer-sale:'||o.id);
  update public.ryvo_universal_entitlements set redeemed_at=now(),redeemed_for='sold' where id=e.id;
  insert into public.ryvo_universal_entitlements(user_id,source,source_reference,issued_at,expires_at) values(uid,'purchase','offer:'||o.id,e.issued_at,e.expires_at);
  update public.ryvo_piece_offers set status='accepted',closed_at=now() where id=o.id;
  return jsonb_build_object('status','accepted','price',o.price_credits);
 end if;

 raise exception 'Invalid request.';
end $$;
revoke all on function public.ryvo_universal(text,jsonb) from public, anon, authenticated;
grant execute on function public.ryvo_universal(text,jsonb) to authenticated;

create or replace function public.ryvo_board(action text, payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); cid text:=payload->>'competitionId'; c public.competitions; total int; fee int; entry bigint;
 live boolean; ended boolean; joined boolean; draws int; v_price bigint; v_pieces int[]; ticket bigint; cursor_ bigint; picked int; s record;
 v_credits bigint; e public.ryvo_universal_entitlements; slot int; finish jsonb; title text; v_uprice bigint; v_missing int; v_held int; v_ref text; v_paid bigint;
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
 v_price:=case when fee=0 then case when draws<total then 0 else 100 end
  else floor(entry::numeric/total)+case when draws%total<entry%total then 1 else 0 end end;

 if action='state' then
  select b.pieces into v_pieces from public.player_boards b where b.competition_id=cid and b.user_id=uid;
  return jsonb_build_object(
   'joined',joined,'live',live,'ended',ended,'status',case when ended then 'ended' else c.definition->>'status' end,
   'endsAt',c.definition->>'endsAt','pieces',to_jsonb(coalesce(v_pieces,'{}'::int[])),'draws',draws,'price',v_price,
   'free',fee=0,'freeDrawsLeft',case when fee=0 then greatest(0,total-draws) else 0 end,'universalPrice',v_uprice,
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
