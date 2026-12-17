# PlixOps Unified — Team-Abstracted Operations Platform

A complete, full-stack Next.js web application that unifies **Brand**, **Content**, **Video**, and **Performance** marketing workflows under **Team-Abstracted Role-Based Access Control (RBAC)** with automated **Stage Execution & Turnaround Time (TAT)** tracking.

---

## 🌟 What This Application Solves

1. **Total Team Abstraction**:
   * Each team operates in a focused queue with irrelevant upstream/downstream clutter removed.
   * **Brand Team**: Brief intake, Hook configuration, Script review, Video review, and campaign oversight.
   * **Content Team**: Script queue, Category auto-routing (Skin $\rightarrow$ Himani, Hair $\rightarrow$ Zoha, Nutra $\rightarrow$ Tanmay), Google Docs script submissions.
   * **Video Team**: Receives Brand-approved brief and script, automatic fallback editor `Other`, Google Drive video cut submissions with aspect ratios (9:16, 16:9, 1:1).
   * **Performance Team**: `Ready for Live` queue of Brand-approved videos, UTM tagging, and Go-Live publishing execution.
   * **Operations Admin**: End-to-end pipeline visibility, SLA tracking, and audit history.

2. **Stage Turnaround Tracking (No Artificial Target Dates)**:
   * Instead of arbitrary target dates, the system records immutable timestamps for every handoff.
   * Automatically calculates turnaround time (hours and days) spent by each team and cumulative pipeline lead time (e.g., *Brand 14 Oct $\rightarrow$ Content 14 Oct $\rightarrow$ Video 15 Oct $\rightarrow$ Perf 20 Oct = 6.3 days total*).

3. **Persistence & sign-in**:
   * **Supabase is the source of truth.** Each task is stored in `tasks.data` (the full workflow document) with filterable fields mirrored into columns; notifications live in `notifications`. Schema lives in `supabase/migrations/`.
   * **Google Drive** archives review and final videos; **Google Sheets** is an export mirror updated after each change.
   * **Sign-in is Supabase Auth.** Every person has a Supabase user id; their team comes from `workspace_members`. Accounts are provisioned with `scripts/provision-team.mjs` (see below).
   * Review-video uploads are still cached on local disk before the Drive copy; moving that off-disk is part of the Cloudflare Workers migration.

---

## 🚀 Quick Start (Local Run)

```bash
npm install
cp .env.local.example .env   # fill in Supabase + the integrations you need
# apply supabase/migrations/*.sql in order (Supabase SQL editor or `supabase db push`)
npm run dev                  # http://localhost:4500
```

### Team accounts

```bash
node --env-file=.env scripts/provision-team.mjs            # dry run
node --env-file=.env scripts/provision-team.mjs --apply    # create accounts + team memberships
node --env-file=.env scripts/provision-team.mjs --invite --app-url=https://<deployed-url>   # email set-password links
```

Invite links open `/auth/confirm`, which signs the person in and takes them to their profile to choose a password.

End-to-end tests (Selenium, needs Chrome): `npm run test:e2e` and `npm run test:e2e:video`. Set `BASE_URL` to test a deployed instance.

---

## ☁️ Deploying to Cloudflare Workers

The app runs on Cloudflare Workers through [OpenNext](https://opennext.js.org/cloudflare). Config: `wrangler.jsonc`, `open-next.config.ts`, and `worker.js` (app + daily Cron Trigger for video-archive maintenance).

```bash
npx wrangler login                                   # once per machine
npm run preview                                      # build + run in the real Workers runtime on :8787 (reads secrets from .dev.vars)
npm run deploy                                       # build + deploy
node --env-file=.env scripts/cf-secrets.mjs --apply  # upload secrets from .env (dry run without --apply)
npx wrangler tail                                    # live logs
```

- `npm run cf:build` sets local `.env*` files aside while building, because OpenNext would otherwise copy their values into the Worker bundle. Production secrets live only in `wrangler secret`.
- `R2_BUCKET` is a plain variable in `wrangler.jsonc`.
- After the first deploy, set `NEXT_PUBLIC_APP_URL` to the live URL (in `.env`, then re-run `cf-secrets.mjs --apply`), and add that URL to the R2 bucket CORS rule and to Supabase → Auth → URL configuration.

## 📂 Project Structure

```text
app/
  api/
    auth/            # login, logout, signup, password change (Supabase Auth)
    tasks/           # task listing, brief creation, and per-task handoff actions
    approvals/[id]/  # Brand script & video review decisions
    events/          # SSE stream for dashboard updates
    integrations/    # Google Drive OAuth
    maintenance/     # video archive retention job
    notifications/   # in-app, email and SMS notifications
    products/        # Plix product catalog
    health/          # health check
  login/  profile/  page.js
components/          # UnifiedDashboard, PersonalSpace, ProfileClient, FinalVideoForm
lib/
  auth/              # Supabase session, team directory, route guards
  supabase/          # admin client + workspace lookup
  store/             # unified store and change events
  workflow/          # teams, contracts (zod), state machine & turnaround
  video/             # review-video storage and Google Drive archive
  notifications/     # Gmail, SMS, ntfy
  sheets/            # Google Sheets export
  catalog/           # Plix product catalog scraper
data/                # product catalog
scripts/             # team provisioning
supabase/migrations/ # PostgreSQL schema & RLS
docs/design/         # design previews
tests/selenium/      # end-to-end suites
```

---

## 🔒 Contracted Milestone Handoffs

```text
1. Brand creates brief (Hook Name, Product, Category, Requirements)
   └── Delivered to: Content Team ("Script queue")

2. Content prepares script and submits Google Docs link
   └── Delivered to: Brand Gate ("Brand script approval")

3. Brand approves script
   └── Delivered to: Video Team ("Video queue", fallback editor: 'Other')

4. Video editor cuts video and submits Google Drive link (9:16 / 16:9)
   └── Delivered to: Brand Gate ("Brand video review")

5. Brand approves video
   └── Delivered to: Performance Team ("Ready for live")

6. Performance team configures UTMs and records Live URL
   └── Delivered to: Live in Market ("published") + Full Pipeline Completion
```

---

## Google Drive Video Iteration Archive

Every uploaded or revised Video Team cut is logged as a separate version in the configured Drive folder. The dashboard records the Drive file ID, archive link, version number, submission time, and last access time.

Configure one authentication method:

- OAuth web client JSON: save it as the ignored file `credentials/google-oauth-client.json`, register `http://localhost:4500/api/integrations/google-drive/callback` as an authorized redirect URI, sign in as an administrator, and visit `http://localhost:4500/api/integrations/google-drive/authorize` once. The encrypted transport response is reduced to a server-only refresh token in `credentials/google-drive-token.json`; neither credential file is committed.
- OAuth environment variables: set `GOOGLE_DRIVE_CLIENT_ID`, `GOOGLE_DRIVE_CLIENT_SECRET`, and `GOOGLE_DRIVE_REFRESH_TOKEN` with the `https://www.googleapis.com/auth/drive` scope.
- Service account: `GOOGLE_SERVICE_ACCOUNT_FILE`; share the archive folder with the service-account email. Set `GOOGLE_DELEGATED_USER` when Workspace domain delegation is used.

The default archive folder is `1SbUwleFrdn97JNOZR4wA4W5c02vlK1yT` and can be overridden with `GOOGLE_DRIVE_VIDEO_ARCHIVE_FOLDER_ID`.

Retention maintenance runs automatically during authenticated dashboard activity and after video submissions. After 15 days without playback/access, the Drive file is moved to Trash and its local cache is removed; iteration metadata remains in the task log. A scheduler can also call `POST /api/maintenance/video-archives` with the `x-cron-secret` header matching `VIDEO_ARCHIVE_CRON_SECRET`.

