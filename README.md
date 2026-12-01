# Scheda

A private workout tracker for one person: my upper/lower program, the weights I lift, session after session.
Mobile-first installable web app (PWA), Italian UI, offline-first, synced to my own Supabase project.

- **Oggi**: the next workout by weekday (today's, or the next one after a rest day), a resume card for an unfinished one, every other day one tap away, the last workouts and the muscles of the week. No weeks, no blocks to keep track of.
- **Sessione**: one card per exercise with picture, **under every exercise always on screen: last time (every set, from the most recent log of that exercise on any day) and what to try today** (double progression: same load and one more rep per set, or "Sali a X kg" when every set reached the top of the range; "Scendi di un passo di carico" after two sessions under the range; a warning after 4 sessions without progress, never a replacement of the exercise). Fast logging: the sets come filled with today's target, "Come l'ultima volta" copies the last session set by set, weight and reps both have − / + keys, inputs are 16 px or more (no zoom on iPhone) and every key is at least 48 px, one tap on the check logs a set. Warm-ups (never counted), skip, "Sostituisci per oggi", undo, rest timer (every exercise has its own), screen kept awake. At the end: a summary with totals, records and the **body map of the muscles trained** (this workout or the calendar week).
- **Programma**: days, weekdays, exercises with pictures, a fixed number of sets, reps, RIR, rest, notes; drag to reorder, swap exercises (history kept). No supersets: every exercise is done on its own, numbered 1..n.
- **Storico**: the Excel-like grid (one column per workout, by date, best set per cell, a green arrow when you improved, tap to edit; "Aggiungi una seduta passata" for one you forgot to write down), history by exercise, **Muscoli** (pick a calendar week and see which muscles were hit on the body map), session list.
- **Impostazioni**: name, load step, sound, theme, **Esporta JSON** (the full backup, same ids as the database), CSV export, JSON import (repeatable, no doubles), sync, sign out, credits.

React 19 + TypeScript + Vite + Tailwind CSS 4, Lucide icons, Dexie (IndexedDB) on the device, Supabase (Postgres, Auth, Storage) in the background. No analytics, no trackers, no ads, no third-party scripts.

## Run it locally

Needs **Node.js 22.12 or newer** (Vite 8). Check with `node -v`; `.nvmrc` pins 22 for nvm, and `.npmrc` makes `npm install` stop with a clear message on an older Node.

```bash
npm install
```

```bash
npm run dev
```

Without Supabase settings the app runs local-only (data in the browser, JSON export/import as backup).
To sync, copy `.env.example` to `.env.local` and fill in your project's URL and key (see below).

```bash
npm test
```

```bash
npm run build && npm run preview
```

`npm test` runs the unit tests: the double-progression rules (every case), the next workout by weekday, the fixed program (29 / 30 / 29 / 28 sets), the versioned migrations (an old device, sessions and weights untouched, repeatable), "Ultima volta" across days, seed import, program editor, JSON export/import (twice, no doubles), sync with last-write-wins, the secret scanner.
`e2e/acceptance.mjs` runs the acceptance checks in Chromium at 390 × 844 against a production build with a fake Supabase in memory, including "a weight logged on the phone shows up on the computer" (needs Playwright; see the comment at the top of the file).
`npm run check:secrets` looks for keys, tokens, database URLs and email addresses in the repository (an address found is shown masked); `npm run check:dist` does the same on the built site and accepts only the public anon key. Both run in GitHub Actions before every deploy.

## 1. Supabase project (the steps only you can do)

Nothing here can be done by the app or by me: it needs your Supabase account. Do the steps in order; each one is a few clicks.

1. **Create the project** at [supabase.com](https://supabase.com) → New project (pick an EU region, e.g. Frankfurt). Keep the database password somewhere safe; the app doesn't need it.
2. **Create the tables.** **SQL Editor → New query**: paste the whole of [`supabase/schema.sql`](supabase/schema.sql) and **Run**. It creates `settings`, `exercises`, `days`, `slots`, `sessions`, `set_logs`, `media` (the same ids and keys as the "Esporta JSON" backup, soft delete with `deleted_at`), Row Level Security on every table (`auth.uid() = user_id`), a second restrictive lock that only lets the allowed email in, the last-write-wins trigger and the private `media` Storage bucket. It is safe to run again, and you run it again after every update of that file.
3. **Authentication → Sign In / Providers**:
   - turn **off** "Allow new users to sign up" (sign-ups disabled);
   - in **Email**, keep the provider on and set **Email OTP Length** to **6** (expiry 3600 seconds).
4. **Authentication → Emails → Templates → Magic Link** (this is the template Supabase sends for a sign-in code):
   - Subject: `Il tuo codice per Scheda`
   - Body: paste [`supabase/email-template.html`](supabase/email-template.html). The important part is `{{ .Token }}`, which prints the 6-digit code. Don't put `{{ .ConfirmationURL }}` in it: on iPhone a link opens Safari, not the installed app. That's why the app signs in with a code, and calls `signInWithOtp` with `shouldCreateUser: false`.
5. **Authentication → Users → Add user → Create new user**: your email, any password, tick **Auto Confirm User**. This is the only user.
6. **Project Settings → API keys** (or **Data API**): copy the **Project URL** and the **anon / publishable** key. Never copy the `service_role` / secret key anywhere. Put the two values in the places where the app is built (never in a file of the repository):
   - GitHub Pages: **Settings → Secrets and variables → Actions** → variable `VITE_SUPABASE_URL`, secret `VITE_SUPABASE_ANON_KEY` (details in 2b);
   - Vercel / Netlify: Environment Variables `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (details in 2);
   - on your computer, to try it: copy `.env.example` to `.env.local` (ignored by Git) and fill it in.
7. **Your email on the allowed list.** **SQL Editor → New query**, with your own address between the quotes:

   ```sql
   insert into private.allowed_emails (email) values (lower('YOUR-EMAIL-HERE')) on conflict do nothing;
   ```

   Run it once and check with `select email from private.allowed_emails;`. Until you do, the database refuses everything (fail closed) and the app says "Accesso al database non consentito". The address stays in your database: it is not in the app, not in the repository, not in the commits and not in the published site.
8. Recommended: **Authentication → Emails → SMTP Settings**. Supabase's built-in email sender is rate-limited to a few emails per hour and is meant for testing; any SMTP provider's free tier is plenty for one person.
9. Optional: **Authentication → URL Configuration → Site URL** = your deployed URL.

**Why there is no `ALLOWED_EMAIL` variable.** Anything a Vite app reads from the environment is written, in clear text, into the public JavaScript of the site (on GitHub Pages and on Vercel alike), and a check made in the browser can be skipped by anyone. The lock that actually holds is in the database: sign-ups off, one user, and the allowed list checked by Row Level Security on every table and on the photo bucket. If someone created a second user by mistake, that user still could not read or write anything.

## Security, in short

- **Login**: a 6-digit code by email (no magic link), sign-ups disabled, `shouldCreateUser: false`.
- **Row Level Security** on every table with `auth.uid() = user_id`, plus the restrictive "only the allowed email" policy; the allowed list itself (`private.allowed_emails`) can't be read through the API.
- **Keys**: only the public anon key reaches the client, and only through build variables; nothing secret is in the repository (`npm run check:secrets`, run on every deploy, also checks the built site for a `service_role` key). The `anon` role has no access to any table.
- **Your data is never lost by a sync**: the phone keeps everything in IndexedDB; the database is a copy that follows. A deleted record is only marked (`deletedAt`), never removed.

## Is my data really saved? How to check

1. **Phone → computer.** Sign in on both (same email). On the phone, start a workout, enter a weight (say 27,5 kg on the bench press), tick the set and wait for the dot at the top right to turn green ("Sincronizzato"). On the computer, open the app (or reload it) and go to **Storico → Esercizi → Bench press**: the 27,5 kg set is there. In the other direction it works the same way.
2. **In the database.** Supabase → **Table Editor → `set_logs`**: the columns `exercise_key`, `weight_kg`, `reps`, `done_at` show the set. Or in the SQL Editor: `select exercise_key, weight_kg, reps, done_at from public.set_logs order by done_at desc nulls last limit 10;`
3. **Offline.** Turn on airplane mode, log a set, close and reopen the app: it is still there, the dot shows a ring ("Offline: le modifiche restano sul telefono"). Turn the connection back on: the dot goes amber and then green by itself.
4. **A backup file.** **Impostazioni → Dati → Esporta JSON** saves `scheda-AAAA-MM-GG.json`: all seven tables, same ids as the database. **Importa un backup JSON** merges it back (the newest version of each record wins) and can be repeated without creating doubles.

## 2. Deploy on Vercel

1. Push this repository to GitHub (already there: `EndyXVIII/Gym`). Merge the work branch into `main`, or pick it as the production branch in step 4.
2. [vercel.com](https://vercel.com) → **Add New → Project → Import** `EndyXVIII/Gym`. Vercel detects Vite (`npm run build`, output `dist`; `vercel.json` sets the same).
3. **Environment Variables** (Production and Preview):
   - `VITE_SUPABASE_URL` = the Project URL, e.g. `https://abcd1234.supabase.co`
   - `VITE_SUPABASE_ANON_KEY` = the anon / publishable key
4. **Deploy**. If the branch isn't `main`: **Settings → Git → Production Branch**.
5. Open the URL on the Mac to check: you should see "Accedi a Scheda".

`vercel.json` adds the SPA rewrite, a strict Content-Security-Policy (only this site and `*.supabase.co`), `noindex`, and the cache headers the service worker needs. If you use a custom Supabase domain, add it to `connect-src` there.
Netlify works the same way with `netlify.toml` (same build, same variables).

## 2b. Or: deploy on GitHub Pages

Free for public repositories. The site will be at `https://<your-user>.github.io/Gym/`. The workflow in [`.github/workflows/pages.yml`](.github/workflows/pages.yml) runs the tests, builds with the base path `/Gym/`, adds a `404.html` copy of the app for direct links, and publishes.

1. **Settings → Pages → Build and deployment → Source: GitHub Actions**.
2. **Settings → Secrets and variables → Actions**:
   - tab **Variables** → New repository variable `VITE_SUPABASE_URL` = the Project URL;
   - tab **Secrets** → New repository secret `VITE_SUPABASE_ANON_KEY` = the anon / publishable key.
3. **Actions → Deploy to GitHub Pages → Run workflow** (afterwards it runs by itself on every push to `main` or to the work branch). When it's green, the URL is on the run page and in **Settings → Pages**.
4. In Supabase, set **Authentication → URL Configuration → Site URL** to that URL (optional).
5. On the iPhone, follow section 3 with the Pages URL (`…/Gym/`, with the final slash).

The workflow also runs `npm run check:secrets` before the build and `npm run check:dist` after it: it stops if a key, a token or an email address is in the repository, or if the built site holds anything but the public anon key.

Differences from Vercel, all minor for this app:
- Pages can't send headers, so the Content-Security-Policy comes as a `<meta>` tag (production builds always include it, with only this site and your Supabase project in `connect-src`); there is no `X-Frame-Options`.
- Pages has no rewrites: opening a deep link like `…/Gym/storico` in a fresh browser gets a 404 status with the app in it (it still works). The installed app starts at `…/Gym/` and its service worker answers every link itself.
- All your GitHub Pages sites share the origin `<your-user>.github.io`, so they share browser storage. Fine if the other sites are yours; if you publish third-party code on Pages, prefer Vercel (its own origin) for Scheda.
- For a custom domain, add the repository variable `BASE_PATH` = `/`.

## 3. Put it on the iPhone home screen

1. On the iPhone, open the Vercel URL in **Safari**.
2. Tap **Condividi** (the square with the arrow) → scroll down → **Aggiungi alla schermata Home** → name **Scheda** → **Aggiungi**.
3. Close Safari and open **Scheda from the Home Screen**. The installed app has its own storage, separate from Safari, so sign in there.
4. Type your email → **Invia il codice** → the code arrives by email. iOS usually offers it above the keyboard ("Da Mail"); otherwise copy it from Mail. The app signs in when the 6th digit is typed.
5. Done. The program and your first numbers are already there; from now on it works offline and syncs in the background when there's a connection. The dot at the top right shows the sync state (green = synced, amber = changes waiting, ring = offline or not signed in).

Tips: the rest-timer beep follows the ring/silent switch (it mixes with your music); the screen stays on during a session; if you update the app, a banner offers "Aggiorna".

## How the data works

- **Where it is saved.** IndexedDB (Dexie) on the device is the source of truth: every set is written there first, so the app works offline. If the project is configured and you are signed in, the same records follow to Supabase (Postgres) in the background. Without the two build variables the app is local-only (and says so on the status dot).
- Every record has a UUID, `updatedAt` and a soft `deletedAt`; nothing is ever hard-deleted.
- **Sync**: push the records changed locally, pull the rows changed on the server after a cursor (server time). Conflicts: the latest `updatedAt` wins, on the client and in a Postgres trigger, so an older copy can never overwrite a newer one. The status dot says "Sincronizzato", "Modifiche da sincronizzare", "Errore di sincronizzazione" (with the reason), or offline.
- Seed records (program + first numbers) have deterministic ids (UUID v5 of keys like `slot:upper-a:6a`) and an old timestamp: importing the seed on a second device creates no duplicates and never overwrites real edits.
- Photos/videos: shrunk to 1200 px, stored in IndexedDB and in the private `media` bucket under your user id.
- History belongs to the exercise, not to the slot: "Ultima volta" and the suggestion come from the latest sessions of that exercise on any day.
- **Backup format** (`Esporta JSON`): `{ app: "scheda", format: 2, exportedAt, settings, exercises, days, slots, sessions, setLogs, media }`, the same records as the database `data` column, ids and `deletedAt` untouched. Old sessions keep their `week` and `blockStart` fields (the app no longer reads them); format 1 files (slots with `sets` as a pair) are still read.

## The program

- **No weeks, no blocks.** Every exercise has one fixed number of `sets` and the RIR written on it; nothing changes with the date. Upper A 29 sets (8 exercises: bench press 3, lat pulldown 4, chest-supported row 4, pec deck 3, cable lateral raise 5, overhead cable triceps extension 4, cable pushdown 2, Bayesian cable curl 4), Upper B 30, Lower A 29, Lower B 28. `src/data/seed.json` has them.
- **Double progression** (`src/lib/suggestion.ts`, pure functions): same load and one more rep per set (never above the top of the range) until every working set reaches the top at the same load, then "Sali a X kg" (X = last load + the exercise's load step, or the default one in the settings) and start again from the bottom of the range; first set under the bottom of the range on two sessions in a row at the same load → "Scendi di un passo di carico"; 4 sessions in a row where neither the load nor the total reps went up → "Fermo da 4 sedute: controlla sonno, cibo e tecnica prima di cambiare esercizio". Warm-ups never count. The first time there is only the range. The app never replaces an exercise by itself.
- **Changing the program goes through a versioned migration**, never by hand-editing the data: add an entry at the end of `MIGRATIONS` in `src/lib/migrations.ts` (`001-no-supersets`, `002-fixed-program`, ...) and change `seed.json` for new installs. A migration only updates slots/days (or adds a missing one), decides from the data (so it is idempotent, also on a second device and after a sync), leaves a value you changed by hand alone, and never deletes or touches sessions, set logs or weights. Migrations run at every start and after every import. `002-fixed-program` is the one that removed weeks and blocks, added the Cable pushdown to Upper A and moved the day lengths to 75 / 70 / 65 / 65 minutes.
- Direct sets per muscle (primary muscles; an exercise with two primary muscles counts for both), per day and per week:

```bash
npm run sets
```

  To compare with an earlier version of the program:

```bash
git show HEAD~1:src/data/seed.json > /tmp/before.json && node scripts/count-direct-sets.mjs --before /tmp/before.json
```

## Muscle map

Every working set done counts 1 for the exercise's primary muscles and 0.5 for its secondary ones (warm-ups never count; see `src/lib/muscleStats.ts`). The map colours each muscle in five steps of one hue (more serie = more intense) on a fixed scale (6 serie for a workout, 12 for a calendar week, Monday to Sunday), so weeks can be compared. The list under the map is the same data as numbers.

## Exercise images

Exercise data by [RepDB](https://repdb.co) (repdb.co).

The illustrations come from the free edition of the RepDB exercise dataset ([github.com/sergei-argutin/exercise-dataset](https://github.com/sergei-argutin/exercise-dataset)), used in-app under its Free Tier License: visible credit (About screen, under every enlarged image, here), no redistribution as a dataset, no generative-AI use. Only the 54 files for my exercises are in `public/exercises`; the dataset itself is not in this repository. To refresh them from a local clone: `node scripts/copy-exercise-images.mjs ../exercise-dataset`.

| My exercise | Dataset id | Confidence |
|---|---|---|
| Bench press | `bench-press` | high |
| Lat pulldown | `lat-pulldown` | high |
| Chest-supported row | `chest-supported-machine-row` | high |
| Pec deck | `pec-deck` | high |
| Cable lateral raise | `cable-lateral-raise` | high |
| Overhead cable triceps extension | `cable-overhead-tricep-extension` | high |
| Bayesian cable curl | `cable-curl` (doubtful: faces the stack) | low → muscle map |
| Hack squat | `hack-squat` | high |
| Lying leg curl | `leg-curl` | high |
| Leg extension | `leg-extension` | high |
| Hip abduction machine | `hip-abduction` | high |
| Standing calf raise | `standing-calf-raise` | high |
| Reverse pec deck | `machine-reverse-fly` | high |
| Cable crunch | `cable-crunch` | high |
| Wrist curl | `wrist-curl` | medium |
| Wrist extension | `db-reverse-wrist-curl` | high |
| Machine chest press | `chest-press-machine` | high |
| Single-arm lat pulldown | `one-arm-lat-pulldown` | high |
| Seated cable row | `seated-cable-row` | high |
| Machine or dumbbell lateral raise | `lateral-raise` | medium |
| Preacher curl | `preacher-curl` | high |
| Overhead triceps extension | `overhead-tricep-extension` | medium |
| Cable pushdown | `tricep-pushdown` | high |
| Romanian deadlift | `romanian-deadlift` | high |
| Leg press | `leg-press` | high |
| Hanging leg raise | `hanging-leg-raise` | high |
| Rope hammer curl | `cable-hammer-curl` | high |
| Incline Dumbbell | `incline-db-press` | high |

Exercises without a picture (or with a doubtful match, or new ones I add) show an SVG muscle map drawn for this app. Any exercise can use my own photo or short video instead (exercise detail → "Mia foto/video").

## Project layout

```
src/
  lib/suggestion.ts      the double progression (pure functions, unit tested)
  lib/nextSession.ts     which workout is next, by weekday (pure)
  lib/program.ts         program and history logic (pure): ranges, last sessions, records
  lib/migrations.ts      versioned migrations of data that already exists
  lib/seed.ts            builds the deterministic seed from src/data/seed.json
  lib/db.ts, repo.ts     Dexie schema; every write stamps updatedAt, soft-deletes, supports undo
  lib/sync.ts            push/pull/last-write-wins, photo upload/download
  lib/supabase.ts        Supabase client (lazy-loaded), auth, storage adapter
  lib/exportImport.ts    JSON backup (format 2), repeatable import, CSV
  screens/               today, session, program, history, settings, auth
  components/            UI kit, sheets, exercise media, muscle map, sparkline
supabase/schema.sql      tables, RLS, the allowed-email lock, trigger, storage bucket
scripts/check-secrets.mjs   keys, tokens and email addresses must not be in the repository or the site
e2e/acceptance.mjs       the acceptance checks in Chromium
```

Icons: [Lucide](https://lucide.dev) (ISC). System font (SF Pro on iOS).
