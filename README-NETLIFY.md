# SNAP × WHITE RABBIT — Netlify deployment

This package keeps the existing public site design and moves the API to Netlify Functions.
Participant records are stored in Supabase only. There is no SQLite or local-file fallback in production.

## Netlify build settings

The included `netlify.toml` sets:
- Publish directory: `site`
- Functions directory: `netlify/functions`
- Node.js: 22

Import the GitHub repository or deploy this folder to Netlify. Do not change the publish directory.

## Required Netlify environment variables

Set these in **Site configuration → Environment variables**, then trigger a new deploy:

- `SUPABASE_URL` — Supabase project URL
- `SUPABASE_SECRET_KEY` — server-only Supabase secret/service-role key; never use the publishable/anon key here
- `ADMIN_PASSWORD` — a strong private admin password known only to the organizer
- `SESSION_SECRET` — a random secret of at least 32 characters, used to sign admin sessions

Do not put these values in HTML, JavaScript, GitHub, or chat. The `.env.example` contains blank placeholders only.

## Supabase

The API expects the existing `tournament_registrations` table and these RPC functions:
- `confirmed_registration_count()`
- `register_participant(...)`

The provided `supabase/schema.sql` creates them and restricts table access from `anon` and `authenticated`; the RPCs are executable by `service_role` only. Do not rerun the schema against a database containing live registrations without first backing up and reviewing it. This deployment does not run SQL migrations automatically.

## Access control

- Public visitors can submit a registration and see only whether capacity is full.
- `GET /api/registrations` is deliberately denied.
- Registration lists and exports require a signed, HttpOnly, Secure, SameSite=Strict admin session.
- Admin password and signing secret are server-side environment variables.
- The static admin page is not private data; all data endpoints enforce authentication on the server.

## Important operational notes

- After adding or changing environment variables, redeploy the site.
- Test `/api/health`, one test registration (or a controlled production registration), `/admin`, login, participant list, exports, and logout before sharing the public link.
- The existing Supabase database is the source of truth. Do not delete or recreate it to fix deployment issues.
