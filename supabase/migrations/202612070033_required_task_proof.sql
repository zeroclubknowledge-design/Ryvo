-- Run after 202612070032_referral_history_rewards.sql in Supabase SQL Editor.
-- Proof links are mandatory for new/re-submitted social task confirmations.
-- Automatically verified referral/join/draw/completion tasks do not need links.
begin;
create or replace function public.ryvo_require_task_proof() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from public.ryvo_tasks where id=new.task_id and kind='social') then
  new.proof_url:=nullif(trim(new.proof_url),'');
  if new.proof_url is null then raise exception 'Add the task confirmation link before submitting.'; end if;
  if length(new.proof_url)>2048 or new.proof_url !~ '^https://[^[:space:]/?#]+([/?#][^[:space:]]*)?$' then
   raise exception 'Paste a valid full confirmation link that starts with https://';
  end if;
 end if;
 return new;
end $$;
revoke all on function public.ryvo_require_task_proof() from public,anon,authenticated;
drop trigger if exists ryvo_required_task_proof on public.ryvo_task_claims;
create trigger ryvo_required_task_proof before insert or update of proof_url on public.ryvo_task_claims
 for each row execute function public.ryvo_require_task_proof();
commit;
