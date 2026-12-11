-- Run after 202612110041_merchant_one_balance.sql in Supabase SQL Editor.
--
--  Activate PRO   ryvo_pro_activate pays the $10 from the RYVO Wallet with no
--                 Phantom connection needed. The member's RYVO username then
--                 receives USDC in their RYVO Wallet. (Paying with Phantom is
--                 unchanged and still goes through /api/pro.)
--  RYVY avatars   players pick one of 10 RYVY mascot avatars: 1-3 for everyone,
--                 4-10 for PRO members, who can also recolour them and change
--                 the frame shape. When PRO ends, a PRO avatar shows as RYVY #1.
begin;
do $$ begin
 if to_regprocedure('public.ryvo_pro_prepare(uuid,text,text)') is null or to_regprocedure('public.ryvo_wallet_debit(uuid,bigint,text,text)') is null then
  raise exception 'Run the RYVO PRO and RYVO Wallet migrations (18 and 19) in this Supabase project first.';
 end if;
end $$;

-- 1. Pay for PRO from the RYVO Wallet.
create or replace function public.ryvo_pro_activate(payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); p jsonb; settled jsonb; v_wallet text:=trim(coalesce(payload->>'wallet',''));
begin
 if uid is null then raise exception 'Sign in to continue.'; end if;
 if exists(select 1 from public.ryvo_pro_members where user_id=uid) then raise exception 'You are already a RYVO PRO member.'; end if;
 -- Without a Phantom address, username transfers land in the RYVO Wallet.
 if v_wallet !~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$' then v_wallet:='ryvo'; end if;
 p:=public.ryvo_pro_prepare(uid,payload->>'handle',public.ryvo_random_reference());
 if payload ? 'expectedMicro' and payload->>'expectedMicro'<>p->>'amountMicro' then
  raise exception 'The price changed to % USDC. Refresh and try again.', round((p->>'amountMicro')::numeric/1e6,2); end if;
 perform public.ryvo_wallet_debit(uid,(p->>'amountMicro')::bigint,'payment','ryvo-wallet-pro:'||(p->>'id'));
 settled:=public.ryvo_pro_settle((p->>'id')::uuid,'ryvo-wallet-pro:'||(p->>'id'),v_wallet);
 if settled->>'status'='refund_due' then
  perform public.ryvo_wallet_credit(uid,(p->>'amountMicro')::bigint,'refund','ryvo-wallet-pro-refund:'||(p->>'id'));
 end if;
 return settled||jsonb_build_object('handle',(select handle from public.ryvo_pro_members where user_id=uid));
end $$;
revoke all on function public.ryvo_pro_activate(jsonb) from public,anon;
grant execute on function public.ryvo_pro_activate(jsonb) to authenticated;

-- Members without a Phantom address are paid RYVO Wallet to RYVO Wallet only.
create or replace function public.ryvo_pro_transfer_open(actor uuid, v_handle text, amount bigint, v_from text, v_note text, ref text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare me public.ryvo_pro_members; them public.ryvo_pro_members; t public.ryvo_pro_transfers;
begin
 select * into me from public.ryvo_pro_members where user_id=actor;
 if not found or me.ends_at<=now() then raise exception 'Sending by username is a RYVO PRO feature.'; end if;
 select * into them from public.ryvo_pro_members where handle=lower(trim(coalesce(v_handle,''))) and ends_at>now();
 if not found then raise exception 'No RYVO PRO member uses that username.'; end if;
 if them.user_id=actor then raise exception 'You can''t send to yourself.'; end if;
 if them.wallet !~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$' then raise exception '@% receives in their RYVO Wallet. Send from your RYVO Wallet instead.', them.handle; end if;
 if amount is null or amount<10000 or amount>10000000000 then raise exception 'Send from 0.01 to 10,000 USDC.'; end if;
 if v_from=them.wallet then raise exception 'That username receives at the wallet you are sending from.'; end if;
 insert into public.ryvo_pro_transfers(sender_id,recipient_id,to_handle,amount_micro,reference,from_wallet,to_wallet,note)
 values(actor,them.user_id,them.handle,amount,ref,v_from,them.wallet,nullif(trim(coalesce(v_note,'')),'')) returning * into t;
 return jsonb_build_object('id',t.id,'toWallet',t.to_wallet,'handle',t.to_handle,'amountMicro',t.amount_micro);
end $$;
revoke all on function public.ryvo_pro_transfer_open(uuid,text,bigint,text,text,text) from public,anon,authenticated;
grant execute on function public.ryvo_pro_transfer_open(uuid,text,bigint,text,text,text) to service_role;

-- 2. RYVY avatars.
create table if not exists public.ryvo_avatars(
 user_id uuid primary key references auth.users(id) on delete cascade,
 variant int not null check(variant between 1 and 10),
 colors jsonb,
 shape text not null default 'circle' check(shape in ('circle','squircle','hexagon','blob','diamond')),
 updated_at timestamptz not null default now()
);
alter table public.ryvo_avatars enable row level security;
revoke all on public.ryvo_avatars from anon,authenticated;

create or replace function public.ryvo_is_pro(target uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.ryvo_pro_members where user_id=target and ends_at>now())
$$;

create or replace function public.ryvo_avatar(action text, payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); v int; c jsonb; s text; k text; is_pro boolean;
begin
 if action='get' then
  -- Up to 100 players: their avatar as shown (PRO looks fall back once PRO ends) and PRO badge.
  return coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'pro',public.ryvo_is_pro(x.id),
     'variant',case when a.user_id is null then null when a.variant<=3 or public.ryvo_is_pro(x.id) then a.variant else 1 end,
     'colors',case when public.ryvo_is_pro(x.id) then a.colors else null end,
     'shape',case when public.ryvo_is_pro(x.id) then coalesce(a.shape,'circle') else 'circle' end))
   from (select distinct (value#>>'{}')::uuid id from jsonb_array_elements(coalesce(payload->'ids','[]'::jsonb))
         where value#>>'{}' ~ '^[0-9a-f-]{36}$' limit 100) x
   left join public.ryvo_avatars a on a.user_id=x.id),'[]');
 end if;
 if uid is null then raise exception 'Sign in to continue.'; end if;
 if action='clear' then
  delete from public.ryvo_avatars where user_id=uid;
  return jsonb_build_object('ok',true);
 end if;
 if action='set' then
  v:=nullif(payload->>'variant','')::int;
  if v is null or v<1 or v>10 then raise exception 'Choose one of the 10 RYVY avatars.'; end if;
  is_pro:=public.ryvo_is_pro(uid);
  c:=case when jsonb_typeof(payload->'colors')='object' then payload->'colors' else null end;
  s:=coalesce(nullif(payload->>'shape',''),'circle');
  if not is_pro and (v>3 or c is not null or s<>'circle') then raise exception 'RYVY avatars 4 to 10 and custom colours are for RYVO PRO members.'; end if;
  if c is not null then
   for k in select jsonb_object_keys(c) loop
    if k not in ('bg','hair','skin','shirt','accent') or coalesce(c->>k,'') !~ '^#[0-9a-fA-F]{6}$' then raise exception 'Colours must be hex values like #7c3aed.'; end if;
   end loop;
  end if;
  insert into public.ryvo_avatars(user_id,variant,colors,shape) values(uid,v,c,s)
  on conflict(user_id) do update set variant=excluded.variant, colors=excluded.colors, shape=excluded.shape, updated_at=now();
  return jsonb_build_object('variant',v,'colors',c,'shape',s,'pro',is_pro);
 end if;
 raise exception 'Unknown avatar action.';
end $$;
revoke all on function public.ryvo_avatar(text,jsonb) from public;
grant execute on function public.ryvo_avatar(text,jsonb) to anon,authenticated;
revoke all on function public.ryvo_is_pro(uuid) from public,anon,authenticated;

commit;

-- Verify: PRO members and avatar choices.
select (select count(*) from public.ryvo_pro_members where ends_at>now()) as active_pro_members,
       (select count(*) from public.ryvo_avatars) as ryvy_avatars_chosen;
