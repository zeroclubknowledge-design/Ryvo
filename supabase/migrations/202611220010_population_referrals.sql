-- Run in Supabase SQL Editor after 202611210009_p2p_crypto_market.sql.
-- One referral programme: the rate follows Ryvo's total player count for
-- every referrer. The level programme is retired; any stored choice is ignored.
begin;
do $$ begin
 if to_regclass('public.ryvo_referrals') is null then raise exception 'Run 202611190008_referral_tracking.sql in this Supabase project first.'; end if;
end $$;

create or replace function public.ryvo_referral_rate(referrer uuid) returns int
language sql stable security definer set search_path='' as $$
 select case when n<10000 then 50 when n<100000 then 30 when n<1000000 then 20 else 10 end
 from (select count(*) n from public.wallets) w
$$;
revoke all on function public.ryvo_referral_rate(uuid) from public, anon, authenticated;
commit;
