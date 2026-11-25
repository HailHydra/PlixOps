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

3. **Dual Persistence Architecture**:
   * **Zero-Setup Local Mode**: Runs out of the box with atomic file storage (`.data/unified-state.json`), Server-Sent Events (`/api/events`), and seed data from `Brand Perf Edit.xlsx` (353 records).
   * **Supabase / PostgreSQL Ready**: Full schema and Row-Level Security (RLS) migration included in `supabase/migrations/20261023160000_plix_unified_ops_schema.sql`.

---

## 🚀 Quick Start (Local Run)

From inside the `plix-unified-ops` folder:

```bash
cd plix-unified-ops
npm install
npm run dev
```

Open [http://localhost:4500](http://localhost:4500) in your browser.

---

## 📂 Project Structure

```text
plix-unified-ops/
├── app/
│   ├── api/
│   │   ├── tasks/route.js            # Team-scoped task listing & Brand brief creation
│   │   ├── tasks/[id]/script/route.js # Content script submission gate
│   │   ├── tasks/[id]/video/route.js  # Video cut submission gate
│   │   ├── tasks/[id]/live/route.js   # Performance Go-Live gate
│   │   ├── approvals/[id]/route.js   # Brand script & video review decisions
│   │   └── events/route.js           # Realtime Server-Sent Events stream
│   ├── globals.css                   # Responsive dark-theme styling
│   ├── layout.js                     # Root layout
│   └── page.js                       # Unified workspace dashboard & team switcher
├── components/
│   ├── Header.jsx                    # Top brand bar, team switcher & brief trigger
│   ├── TaskBoard.jsx                 # Dynamic Kanban columns customized per team
│   ├── TaskList.jsx                  # Table view with stage turnaround column
│   ├── TaskCard.jsx                  # Task cards with hook names & elapsed duration
│   ├── TaskDrawer.jsx                # Detail slide-out with deliverables & decisions
│   ├── StageTimingTimeline.jsx       # Visual turnaround time breakdown
│   ├── NewBriefModal.jsx             # Brand intake form with category auto-routing
│   ├── SubmitScriptModal.jsx         # Content Google Docs handoff modal
│   ├── SubmitVideoModal.jsx          # Video Google Drive handoff modal
│   └── GoLiveModal.jsx               # Performance Go-Live execution modal
├── lib/
│   ├── store/
│   │   └── unified-store.js          # Atomic file store & realtime event emitter
│   └── workflow/
│       ├── constants.js              # Teams, allowed states, category routing
│       ├── contracts.js              # Zod validation schemas for all handoffs
│       └── engine.js                 # State machine & turnaround calculation
├── data/
│   ├── workbook-data.json            # 353 tasks seeded from Brand Perf Edit.xlsx
│   ├── mock-data.json                # User profiles & fixture tasks
│   └── workflow.json                 # Core permission & transition matrix
└── supabase/
    └── migrations/
        └── 20261023160000_plix_unified_ops_schema.sql # PostgreSQL schema & RLS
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

