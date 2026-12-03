-- Run in Supabase SQL Editor after 202612030022_influencer_20.sql.
-- Short competition links: every competition gets a unique short name made
-- from its title ("The Fisherman" -> "thefisherman"), stored as
-- definition->>'slug'. A second "The Fisherman" becomes "thefisherman2".
-- Links look like ryvoplayers.com/thefisherman/verse (competition, then the
-- sharer's username for referrals).
--
-- The name is set once, when the competition is created, and never changes,
-- so links already shared keep working after an edit. Names that match a page
-- of the app (wallet, explore, ...) get a number. Safe to run again.
begin;

create or replace function public.ryvo_competition_slug(title text, own_id text default null) returns text
language plpgsql stable security definer set search_path='' as $$
declare
 base text:=left(lower(regexp_replace(coalesce(title,''),'[^a-zA-Z0-9]','','g')),40);
 candidate text; n int:=1;
 reserved text[]:=array['admin','api','board','boards','collection','competitions','create','discover','explore','how-it-works',
  'influencers','marketplace','merchant','notifications','onboarding','players','pro','profile','profile-preview','referrals',
  'ryvo-credit','ryvo-token','scene-preview','signin','signup','wallet','workspace-preview','i','j','p2p','invite','settings',
  'manifest','favicon','icons','images','static','next','ryvo','help','about','terms','privacy'];
begin
 if length(base)<2 then base:='competition'; end if;
 candidate:=base;
 loop
  exit when not (candidate=any(reserved))
   and not exists(select 1 from public.competitions where definition->>'slug'=candidate and id is distinct from own_id);
  n:=n+1; candidate:=base||n;
 end loop;
 return candidate;
end $$;
revoke all on function public.ryvo_competition_slug(text,text) from public, anon, authenticated;

-- Keep a slug on every row: new competitions get one, edits keep the old one.
create or replace function public.ryvo_competition_slug_keep() returns trigger
language plpgsql security definer set search_path='' as $$
declare s text;
begin
 s:=case when tg_op='UPDATE' then coalesce(old.definition->>'slug',new.definition->>'slug') else new.definition->>'slug' end;
 if s is null or s !~ '^[a-z0-9]{2,50}$' then
  -- One at a time, so two competitions with the same title can't pick the same name.
  perform pg_advisory_xact_lock(hashtext('ryvo_competition_slug'));
  s:=public.ryvo_competition_slug(new.definition->>'title',new.id);
 end if;
 if new.definition->>'slug' is distinct from s then new.definition:=new.definition||jsonb_build_object('slug',s); end if;
 return new;
end $$;
revoke all on function public.ryvo_competition_slug_keep() from public, anon, authenticated;

-- Existing competitions, oldest first, so the first one keeps the plain name.
do $$ declare r record; begin
 for r in select id, definition->>'title' as title from public.competitions
          where definition->>'slug' is null or definition->>'slug' !~ '^[a-z0-9]{2,50}$' order by created_at, id loop
  update public.competitions set definition=definition||jsonb_build_object('slug',public.ryvo_competition_slug(r.title,r.id)) where id=r.id;
 end loop;
end $$;

drop trigger if exists ryvo_competition_slug_keep on public.competitions;
create trigger ryvo_competition_slug_keep before insert or update of definition on public.competitions
 for each row execute function public.ryvo_competition_slug_keep();
create unique index if not exists competitions_slug_unique on public.competitions((definition->>'slug'));

commit;
