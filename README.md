# FORMA — Training & Nutrition

FORMA is a responsive calisthenics training and nutrition tracker that builds on the original no-build workout planner. It now uses Vite for local development and Supabase Auth/Postgres for optional private, cross-device accounts.

## Run locally

1. Install Node.js 20 or newer.
2. Install project dependencies:

   ```sh
   npm install
   ```

3. Copy `.env.example` to `.env` and set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` from your Supabase project's API settings. The publishable/anon key is intended for browser use. **Never use a service-role or secret key in this app.**
4. In the Supabase SQL Editor, run [`supabase/migrations/001_init.sql`](supabase/migrations/001_init.sql).
5. In Supabase Authentication settings, enable email/password sign-in and set the local and deployed app URLs as allowed redirect URLs.
6. Start the app:

   ```sh
   npm run dev
   ```

   Use `npm run build` to create the production bundle in `dist/`.

Without Supabase credentials, the app opens in local-only mode. Local mode is for trying the interface; it does not provide account isolation, cloud persistence, or secure multi-user storage.

## Publish with GitHub Pages

The repository's Pages workflow builds and deploys the app when changes are pushed to `main`. For a free GitHub plan, the repository must be public; the deployed site and source code are publicly reachable. Supabase user records remain protected by the database's RLS policies.

1. In GitHub, open **Settings → Secrets and variables → Actions → Variables** and add:
   - `VITE_SUPABASE_URL` — the Supabase project URL.
   - `VITE_SUPABASE_ANON_KEY` — the Supabase publishable key. Never use a service-role or secret key.
2. Under **Settings → Pages**, set the source to **GitHub Actions**.
3. In Supabase **Authentication → URL Configuration**, set the site URL to `https://yahiaawad04-dot.github.io/workout-program/` and allow that exact URL as a redirect.
4. Push to `main` and wait for the **Deploy to GitHub Pages** workflow to finish. The site will be at `https://yahiaawad04-dot.github.io/workout-program/`.

## What's implemented

- Supabase email/password registration, sign-in, sign-out, session restoration, and password reset.
- First-use profile onboarding and editable profile, equipment, goals, experience, training maxes, and dietary preferences.
- Starter push, pull, strength/skill, and 20-minute Cindy workouts; editable plans and exercises.
- One-tap set logging that starts from your last workout, added weight, a simple effort rating (or per-set RPE, optional in Profile), notes, rest timer, workout editing/deletion, and history.
- Conservative, history-based next-set suggestions and exercise progress charts.
- Cindy screen with a 20-minute clock and a round counter.
- Mifflin–St Jeor BMR/TDEE estimates, goal-adjusted calorie and macro targets, Open Food Facts search, custom foods, meal logging/editing, and saved meals.
- Body-weight/waist logging, a first-to-current body-weight trend chart, and private progress-photo uploads.
- Per-user cloud state in `user_app_data`, a profile row in `profiles`, and row-level security policies for all user-owned tables in the migration.

Food search values come from Open Food Facts product labels. Custom-food values are user-entered estimates. Energy and macro goals are estimates, not medical advice.

## Data and security notes

- The Supabase browser client only receives the project URL and publishable/anon key; authorization is enforced by Postgres RLS.
- The app's current client persists its full editable planner state as a JSON document in `user_app_data` for simple, atomic restoration across devices. Profile fields use `profiles`; progress images use a private Supabase Storage bucket and owner-scoped `progress_photos` metadata. The migration also defines relational workout, set, food, measurement, recommendation, meal, and personal-record tables with user-scoped RLS; those normalized tables are available for the next data-model migration but are not yet the app's active write path.
- Local-only state uses browser storage and is not private from other people using the same browser profile. Do not enter sensitive data in local mode.
