# ABSAS-SIMS (School Information Management System)

Web-based School Information Management System for **A.B. Simpson Alliance School, Inc.** built with **React + Vite**, hosted on **Cloudflare Workers (Static Assets SPA)**, and backed by a single shared **Supabase (PostgreSQL + Auth + RLS)** database across all three portals:

1. **Admin / Registrar / Finance** (`/dashboard/*`) — School Years, Settings, Enrollment, Students, Faculty, Subjects, Schedules, Scholarships, Finance, Transcripts.
2. **Teacher / Adviser** (`/teacher/*`) — Class List, Schedules, Daily Attendance, Quarterly Grades, Profile & Password.
3. **Student** (`/student/*`) — Personal Profile, Weekly Schedule, Attendance History, Quarterly Grades, My Balance & Payments, Academic Transcript (automatically locked when on Financial Hold).

---

## Architecture

```text
Browser SPA (React + React Router, served via Cloudflare Workers static assets)
  ├── src/lib/supabaseClient.js   (single centralized Supabase client + error logger)
  ├── src/lib/roles.js            (canonical role mapping reconciling spec <-> DB <-> routes)
  ├── src/contexts/AuthContext.jsx (session, role resolution, School Year / Quarter context)
  └── Supabase Project (https://<project-ref>.supabase.co)
        ├── Supabase Auth (email + password, password reset, self-service password update)
        ├── PostgREST API (19 core tables + portal_roles reference table, protected by Role-Based RLS)
        └── RPC Functions (resolve_login_email, get_my_additional_fees)
```

### Portal Role Mapping (`src/lib/roles.js` & `public.portal_roles`)

| Internal Key | Specification Label | Source DB Table | Sub-Role Column | Portal Route |
|---|---|---|---|---|
| `admin` | Admin / Registrar / Finance | `admins` | `account_type` | `/dashboard` |
| `teacher` | Teacher / Adviser | `faculty` | `role` | `/teacher` |
| `student` | Student | `students` | *(none)* | `/student` |

---

## Local Development Setup

1. **Install dependencies:**
   ```bash
   npm ci
   ```

2. **Configure environment variables:**
   Copy `.env.example` to `.env` and fill in your Supabase project URL and publishable/anon key (from **Supabase Dashboard -> Project Settings -> API**). Never commit `.env` or use the `service_role` key in the browser.
   ```bash
   cp .env.example .env
   ```
   Required variables:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`

3. **Run the development server:**
   ```bash
   npm run dev
   ```

---

## Database Setup & Migrations

Run the idempotent SQL files in **Supabase Dashboard -> SQL Editor** in this exact order:

1. `supabase/migrations/20260101000000_base_core_tables.sql` *(bootstraps core tables on a fresh DB; safe no-op on existing DBs)*
2. `supabase_complete_migration.sql` *(creates academic/finance/policy tables, indexes, starter seed data, and base RLS)*
3. `supabase_patch_revisions.sql` *(syncs multi-year constraints, foreign keys, and role-based RLS)*
4. `supabase/migrations/20261219000000_db_connectivity_rls_hardening.sql` *(backfills `user_id` UUID links, adds RLS indexes, enables ID/LRN/username login via `resolve_login_email`, hardens `school_policies` against cross-student PII leakage, and adds `get_my_additional_fees` RPC)*

---

## Verification & Testing

```bash
# Unit & static architecture regression suite
npm test

# Static + live anonymous RLS boundary checks
npm run test:rls

# Live read-only schema check against Supabase (requires .env)
npm run test:schema

# Authenticated 3-role & cross-role E2E check (requires .env + TEST_* credentials)
npm run test:e2e

# Lint & production build check
npm run lint
npm run build
```

---

## Deploying to Cloudflare Workers

`wrangler.jsonc` serves the compiled Vite SPA from `./dist`. Because Vite inlines `VITE_*` variables **at build time**:

1. Ensure `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` are set in your build environment (local `.env` or **Cloudflare Dashboard -> Workers & Pages -> Settings -> Build -> Variables and Secrets**).
2. Build and deploy:
   ```bash
   npm run build
   npx wrangler deploy
   ```
