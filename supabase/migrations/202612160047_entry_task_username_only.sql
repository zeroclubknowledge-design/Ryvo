-- Run in Supabase SQL Editor after 202612160046_entry_task_proofs.sql.
-- Entry tasks: players send only their X username.
-- Every task (follow, like, repost, reply) is done from that account, so RYVO
-- checks all of them by username on X. Repost and reply links are no longer
-- asked for; any sent by older app versions are ignored.
-- Safe to run again.
begin;
do $$ begin
 if to_regprocedure('public.ryvo_entry_proofs_clean(jsonb,text,jsonb)') is null then
  raise exception 'Run 202612160046_entry_task_proofs.sql in this Supabase project first.';
 end if;
end $$;

create or replace function public.ryvo_entry_proofs_clean(tasks jsonb, handle text, proofs jsonb) returns jsonb
language sql immutable set search_path='' as $$ select '{}'::jsonb $$;
revoke all on function public.ryvo_entry_proofs_clean(jsonb,text,jsonb) from public, anon, authenticated;

commit;
