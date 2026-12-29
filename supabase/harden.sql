-- SNAP × WHITE RABBIT security hardening.
-- Revised to keep RLS enabled without FORCE ROW LEVEL SECURITY.
-- Does not drop tables, rewrite functions, or change registration records.
-- Do not execute until reviewed and approved.

-- Keep RLS on. Explicitly leave FORCE off so the SECURITY DEFINER
-- registration function can still insert as the table owner.
alter table public.tournament_registrations enable row level security;
alter table public.tournament_registrations no force row level security;

-- Remove direct table access from browser/public roles.
revoke all on table public.tournament_registrations from anon, authenticated, public;

-- Drop every existing policy on this table, regardless of name.
-- This prevents an old permissive policy from remaining in place.
do $$
declare
  existing_policy record;
begin
  for existing_policy in
    select policyname
    from pg_policies
    where schemaname = 'public'
      and tablename = 'tournament_registrations'
  loop
    execute format(
      'drop policy if exists %I on public.tournament_registrations',
      existing_policy.policyname
    );
  end loop;
end $$;

-- Deny all row access to anonymous and authenticated API roles.
-- service_role bypasses RLS in Supabase and is used only by the Node backend.
create policy "deny_anon_all"
  on public.tournament_registrations
  for all
  to anon
  using (false)
  with check (false);

create policy "deny_authenticated_all"
  on public.tournament_registrations
  for all
  to authenticated
  using (false)
  with check (false);

-- Keep helper and registration functions executable only by the backend role.
revoke all on function public.confirmed_registration_count() from public, anon, authenticated;
grant execute on function public.confirmed_registration_count() to service_role;

revoke all on function public.is_russian_citizenship(text) from public, anon, authenticated;
grant execute on function public.is_russian_citizenship(text) to service_role;

revoke all on function public.register_participant(text, text, text, date, text, text) from public, anon, authenticated;
grant execute on function public.register_participant(text, text, text, date, text, text) to service_role;

-- Live catalog confirmed: public.rls_auto_enable() has no arguments,
-- is SECURITY DEFINER, and is owned by postgres.
-- Revoke API-role EXECUTE only. Do not change the owner, function body,
-- or event trigger. PostgreSQL invokes event-trigger functions internally.
revoke all on function public.rls_auto_enable()
from public, anon, authenticated, service_role;
