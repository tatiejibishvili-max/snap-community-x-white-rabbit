# SNAP × WHITE RABBIT — Winter Edition Registration

Multi-step tournament registration for Gudauri on 30 January 2027.

## Run locally

```bash
npm start
```

Open [http://localhost:5188](http://localhost:5188).

## Registration storage

Successful registrations are stored in the Supabase table `tournament_registrations`. The Node.js server reads `SUPABASE_URL` and `SUPABASE_SECRET_KEY` from the environment.

Each record includes full name, phone, email, date of birth, citizenship, gender, registration date/time, and status.

The registration database starts empty. Previous participant records are not re-imported.

Copy `.env.example` to `.env` and add `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, and `SUPABASE_SECRET_KEY`. Keep the secret key on the server only. Then run `supabase/schema.sql` in the Supabase SQL editor.

The success screen appears only after the database confirms the save. Duplicate email submissions and repeated clicks are rejected.

Public visitors cannot list participant records. Admin APIs require a logged-in organizer session. Keep `SUPABASE_SECRET_KEY` on the server only. For production, set `ALLOWED_ORIGINS` to the real website origin and serve the site over HTTPS.

## Eligibility

- Participants must be at least 17 years old on 30 January 2027.
- Russian citizenship cannot register.
- Rejected attempts are not saved as successful participant records.

## Organizer admin

Open [http://localhost:5188/admin](http://localhost:5188/admin).

On first start, the server creates a password in `data/admin-password.txt`. You can also set `ADMIN_PASSWORD` in the environment.

The admin page can search, filter, and export registrations. Participant records are not publicly readable.
