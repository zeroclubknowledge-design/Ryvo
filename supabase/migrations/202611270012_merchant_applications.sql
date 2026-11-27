-- Run in Supabase SQL Editor after the preceding Ryvo migrations.
-- Merchant onboarding is still required by the USDC merchant market.
-- Restore only application submission; retired credit trading stays blocked.
begin;

create or replace function public.ryvo_operation(action text,payload jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$ begin
 if action not in ('workspace','apply-merchant','review-merchant','moderate-competition') then
  raise exception 'Credit funding and wholesale trading have been retired. P2P is now USDC cash-out only.';
 end if;
 return public.ryvo_credit_operation_legacy(action,payload);
end $$;
revoke all on function public.ryvo_operation(text,jsonb) from public,anon;
grant execute on function public.ryvo_operation(text,jsonb) to authenticated;

commit;
