-- Run in Supabase SQL Editor after 202612050029_piece_exchange.sql.
-- Share only the requested gameplay totals, never private wallet data.
begin;
create or replace function public.ryvo_player_stats(target_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare board_count bigint; complete_count bigint; token_count bigint;
begin
 if auth.uid() is null then raise exception 'Sign in to view player progress.' using errcode='42501'; end if;
 select w.tokens into token_count from public.wallets w where w.user_id=target_id;
 if not found then raise exception 'Player not found.'; end if;
 -- Match the account profile: only confirmed entries in published collections
 -- count as boards, and duplicate copies count once toward completion.
 select count(*),count(*) filter(where
   (select count(distinct piece) from unnest(coalesce(b.pieces,'{}'::integer[])) as p(piece)) >=
   case when c.definition->>'total' ~ '^[1-9][0-9]{0,2}$' then (c.definition->>'total')::integer else null end
 ) into board_count,complete_count
 from public.competition_entries e
 join public.competitions c on c.id=e.competition_id and c.published
 left join public.player_boards b on b.competition_id=e.competition_id and b.user_id=e.user_id
 where e.user_id=target_id;
 return jsonb_build_object('boards',board_count,'completed',complete_count,'tokens',token_count);
end $$;
revoke all on function public.ryvo_player_stats(uuid) from public,anon;
grant execute on function public.ryvo_player_stats(uuid) to authenticated;
commit;
