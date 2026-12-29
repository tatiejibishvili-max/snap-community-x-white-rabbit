-- SNAP × WHITE RABBIT Winter Tournament
-- Run this in the Supabase SQL Editor.
-- This creates an empty tournament_registrations table.
-- It does not import old SQLite records.

create extension if not exists pgcrypto;

create table if not exists public.tournament_registrations (
  id uuid primary key default gen_random_uuid(),
  full_name text not null,
  phone_number text not null,
  email text not null,
  date_of_birth date not null,
  citizenship text not null,
  gender text not null check (gender in ('Female', 'Male')),
  registration_status text not null default 'confirmed',
  created_at timestamptz not null default now(),
  constraint tournament_registrations_email_key unique (email)
);

create index if not exists idx_tournament_registrations_full_name
  on public.tournament_registrations (full_name);
create index if not exists idx_tournament_registrations_phone
  on public.tournament_registrations (phone_number);
create index if not exists idx_tournament_registrations_citizenship
  on public.tournament_registrations (citizenship);
create index if not exists idx_tournament_registrations_created_at
  on public.tournament_registrations (created_at);
create index if not exists idx_tournament_registrations_status
  on public.tournament_registrations (registration_status);

alter table public.tournament_registrations enable row level security;
alter table public.tournament_registrations no force row level security;

revoke all on public.tournament_registrations from anon, authenticated, public;

drop policy if exists "deny_anon_all" on public.tournament_registrations;
drop policy if exists "deny_authenticated_all" on public.tournament_registrations;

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

create or replace function public.confirmed_registration_count()
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select count(*)::integer
  from public.tournament_registrations
  where registration_status = 'confirmed';
$$;

revoke all on function public.confirmed_registration_count() from public, anon, authenticated;
grant execute on function public.confirmed_registration_count() to service_role;

create or replace function public.is_russian_citizenship(value text)
returns boolean
language plpgsql
immutable
as $$
declare
  normalized text;
begin
  normalized := lower(trim(regexp_replace(coalesce(value, ''), '[._,()]', ' ', 'g')));
  normalized := regexp_replace(normalized, '\s+', ' ', 'g');
  return normalized in (
    'russia', 'russian', 'russian federation', 'the russian federation',
    'ru', 'rus', 'россия', 'российская федерация', 'рф',
    'რუსეთი', 'რუსეთის ფედერაცია'
  )
  or normalized like '%russian federation%'
  or normalized like '%российская федерация%'
  or normalized like '%რუსეთის ფედერაცია%';
end;
$$;

revoke all on function public.is_russian_citizenship(text) from public, anon, authenticated;
grant execute on function public.is_russian_citizenship(text) to service_role;

create or replace function public.register_participant(
  p_full_name text,
  p_phone_number text,
  p_email text,
  p_date_of_birth date,
  p_citizenship text,
  p_gender text
)
returns public.tournament_registrations
language plpgsql
security definer
set search_path = public
as $$
declare
  confirmed_count integer;
  new_row public.tournament_registrations;
begin
  if p_full_name is null or length(trim(p_full_name)) < 2 then
    raise exception 'invalid_full_name';
  end if;
  if p_phone_number is null or length(regexp_replace(p_phone_number, '\D', '', 'g')) < 8 then
    raise exception 'invalid_phone';
  end if;
  if p_email is null or p_email !~* '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]{2,}$' then
    raise exception 'invalid_email';
  end if;
  if p_gender not in ('Female', 'Male') then
    raise exception 'invalid_gender';
  end if;
  if public.is_russian_citizenship(p_citizenship) then
    raise exception 'ineligible';
  end if;
  -- Minimum age 17 on 30 January 2027: date of birth must be on or before 2010-01-30.
  if p_date_of_birth is null or p_date_of_birth > date '2010-01-30' then
    raise exception 'ineligible';
  end if;

  -- Serialize concurrent registrations so the 64-person cap cannot be exceeded.
  perform pg_advisory_xact_lock(64);

  select count(*)::integer
    into confirmed_count
  from public.tournament_registrations
  where registration_status = 'confirmed';

  if confirmed_count >= 64 then
    raise exception 'capacity_full';
  end if;

  insert into public.tournament_registrations (
    full_name, phone_number, email, date_of_birth, citizenship, gender, registration_status
  ) values (
    trim(p_full_name),
    trim(p_phone_number),
    lower(trim(p_email)),
    p_date_of_birth,
    trim(p_citizenship),
    p_gender,
    'confirmed'
  )
  returning * into new_row;

  return new_row;
end;
$$;

revoke all on function public.register_participant(text, text, text, date, text, text) from public, anon, authenticated;
grant execute on function public.register_participant(text, text, text, date, text, text) to service_role;
