<!-- FILE: README.md -->
<!-- ROLE: Explains setup, configuration, operation, testing and project decisions. -->
<!-- USED BY: Students and anyone running the portal. -->

# GBA Civic Complaint System

An academic prototype for reporting and tracking civic complaints. It is not an official GBA service and submissions do not reach municipal officials.

## Prerequisites

- Node.js 22 LTS or later
- MongoDB 8 locally, or a reachable MongoDB instance

## Setup

1. Install dependencies:
   ```powershell
   npm install
   ```
2. Create your local environment file:
   ```powershell
   Copy-Item .env.example .env
   ```
3. Start MongoDB if using a local instance.
4. On first setup only, create the initial supervisor account using the hidden-password terminal prompts:
   ```powershell
   npm run create:supervisor
   ```
   The command refuses to create another supervisor when one already exists. After signing in, use the supervisor dashboard to create admin accounts.
5. Build the Tailwind stylesheet:
   ```powershell
   npm run css:build
   ```
6. Start the application:
   ```powershell
   npm run dev
   ```
7. Open `http://localhost:3000`.

The app retries MongoDB startup connections up to five times by default. Adjust `MONGO_CONNECT_RETRIES` and `MONGO_RETRY_DELAY_MS` in `.env` when needed. The `/health` endpoint returns HTTP 200 only when MongoDB is connected and includes a request ID for troubleshooting. The Express app trusts one HTTPS proxy so secure cookies work on common demo hosts.

## Scripts

- `npm start` â€” start with Node
- `npm run dev` â€” start with nodemon
- `npm run create:supervisor` â€” create the initial supervisor once using a hidden-password prompt
- `npm run check-env` â€” verify Node, required settings and the MongoDB connection
- `npm run css:build` â€” compile Tailwind CSS
- `npm run css:watch` â€” watch and compile Tailwind CSS
- `npm test` â€” run Jest tests

## Authentication and roles

Citizen accounts are created at `/register`. Passwords are hashed with bcrypt; login uses an HTTP-only session cookie, CSRF tokens on state-changing forms, and a basic in-memory login attempt limit. Staff cannot register publicly. Provision the first supervisor once with `npm run create:supervisor`; the password is entered without being echoed or saved in `.env`. Supervisors create and deactivate admin accounts in the protected supervisor dashboard. All accounts use the same `/login` page, and role checks decide which pages and actions each account can access.

Role-protected destinations include the admin complaint queue at `/admin/dashboard`, volunteer applications at `/admin/volunteers`, the volunteer workspace at `/volunteer/dashboard`, and supervisor oversight at `/supervisor/dashboard`. Sessions are stored in MongoDB, so a development login survives server restarts for up to 30 days. Production sessions expire after 8 hours. Signing out or changing `SESSION_SECRET` invalidates the current login.

## Current scope

Phases 0â€“8 of the attached Technical Blueprint v2.0 are implemented: setup, four roles, complaint reporting and evidence, volunteer checks, supervisor oversight, live updates, and core hardening. Phase 9 deployment preparation is documented and configured; the hosted deployment and two-phone rehearsal remain to be done.

Complaint photos are checked by file signature, rotated and resized to JPEG, then stored in MongoDB. The private `/photos/:id` route checks access before returning image bytes. A report needs photo GPS and both its photo point and issue pin inside the prototype's approximate GBA area. The four-step report flow uses a Leaflet map and a camera widget with a visible location stamp and EXIF GPS. Resolution photos in strict mode must use the in-app camera, be within 100 m of the issue, be no more than five minutes old and taken after work starts, have location accuracy of at most 100 m, and differ from prior evidence by more than three dHash bits. Exact SHA-256 reuse is blocked. Adjust thresholds with `PHOTO_MAX_DISTANCE_M`, `PHOTO_MAX_AGE_MIN` and `PHOTO_REUSE_HAMMING`. `PHOTO_CHECKS=relaxed` is for local demos: it allows up to 50 km and 60 minutes and does not require the in-app camera; the resulting evidence is marked as demo mode. Failed resolution checks return 422, store no photo and create a `RESOLVE_BLOCKED` audit event.

## Volunteer applications and demo accounts

Citizens can open **Become a volunteer** from their dashboard, submit a phone number and optional area/home pin, and accept the volunteer guidelines. Admins and supervisors can approve or reject pending applications at `/admin/volunteers`; rejection requires a reason. Decisions are written to the audit log and the applicant's notifications. Approval changes the account role to `VOLUNTEER`, so the volunteer dashboard opens on the next request or sign-in.

The classroom accounts and 12 generated sample complaints are opt-in and marked `isTestData`. In PowerShell, set `$env:SEED_DEMO="true"` and run `npm run seed`. The default logins are for isolated local demos only; set the `SEED_*_EMAIL` and `SEED_*_PASSWORD` overrides before using a hosted demo. Production seeding refuses any account whose default password is unchanged. The seed can be run again safely; it refuses to overwrite an account that is not marked as demo data. Use `npm run demo:reset` with `SEED_DEMO=true` to remove only records marked as test data.

Admins can open `/admin/dashboard`, claim a new report for review, accept it for action, mark work in progress, reject it with a required reason, or submit a checked after-photo and resolution note. Each status change is recorded in status history and the audit log. Resolution evidence moves a case to `RESOLVED_PENDING_VERIFICATION` with a seven-day feedback deadline; it does not close the case. The scheduled job closes eligible unanswered cases as `CLOSED_UNCONFIRMED` and adds them to the supervisor audit queue. It runs once at startup and hourly, requires the full passing Phase 4 checklist, and uses event keys plus a recovery marker to avoid duplicate side effects after retries.

Each resolution increments `resolutionRound`; citizen feedback and verification uniqueness are scoped to that round. A fixed confirmation closes the case as `CLOSED_VERIFIED` with the citizen trust label. A not-fixed response records the citizen's note and changes round one to `DISPUTED` (later rounds to `ESCALATED`), notifying the assigned admin and active supervisors. After a supervisor reopens the case and the admin resolves it again, the citizen can submit feedback in the new round. Auto-close only accepts after-photos with every required Phase 4 check recorded as passed. In-app notifications are always used; SMTP email is also attempted when configured.

On startup, a migration assigns legacy verification rows to round 1, backfills existing resolved complaints to round 1 and records the start time for work already in progress. It removes the former `(complaintId, verifierId)` unique index and creates the round-aware unique index.

Supervisors can review disputed, escalated, unconfirmed and rejected cases at `/supervisor/dashboard`, inspect evidence and the history/audit trail, reopen or close a dispute as unconfirmed with a reason, and reverse an admin rejection. The same dashboard supports creating and deactivating admin accounts. Reopened cases return to the assigned admin's queue for work to resume.

Volunteers can review nearby intake and fix-check tasks, record on-site findings with camera evidence, and file a report for a resident with consent. Supervisors can review volunteer evidence, manage accounts, search the read-only audit log, and use the manual auto-close control when `DEMO_MODE=true`.

## Live updates and security

Logged-in pages use a same-origin Server-Sent Events connection. The app publishes role-scoped events after completed database writes. If the stream is unavailable after repeated retries, the browser polls the summary endpoint every 10 seconds. Admin queues, citizen complaint lists, supervisor counters, notification badges and public statistics refresh from the summary API.

Helmet applies security headers and a Content Security Policy for local assets, Google Fonts, Leaflet and OpenStreetMap tiles. Camera and geolocation permissions are limited to the same origin. URL-encoded and JSON request bodies are limited to 32 KB; photo uploads are limited by `MAX_UPLOAD_MB` (5 MB by default). Write requests and live-summary polling have in-memory per-IP rate limits. These limits are intended for the single-process academic prototype and reset when the server restarts.

The shared layout includes a skip link, keyboard-visible focus, a responsive menu, text-size controls and high-contrast mode. The report wizard moves focus to each step heading, and the camera dialog releases the camera when it closes. Before a presentation, also check the home, login, report and dashboard pages with keyboard-only navigation and browser zoom at 200%; the automated test suite does not replace a browser accessibility audit.

## Email and scheduled jobs

The application reads SMTP settings from `MAIL_HOST`, `MAIL_PORT`, `MAIL_USER`, `MAIL_PASS`, and `MAIL_FROM`. Leave them blank for local in-app-only notifications; no email is claimed as sent. When configured, delivery failures are logged and retried every 15 minutes up to five attempts. The scheduler handles expired feedback deadlines hourly and once during startup, so a case that reaches its deadline while the app is stopped is processed on restart. Configure real SMTP credentials only in your private `.env` file.

## Hosted demo deployment

The optional `render.yaml` describes a Node web service with `npm ci`, the Tailwind build, `npm start`, and `/health` checks. Connect the repository to Render as a Blueprint, then set the prompted `MONGODB_URI` to a MongoDB Atlas database and `BASE_URL` to the deployed HTTPS URL. Keep `SESSION_SECRET` generated by the host and never commit `.env` or database credentials. Production startup rejects a non-HTTPS `BASE_URL`, a short session secret, or relaxed photo checks.

To provision the first supervisor for a hosted database, run `npm run create:supervisor` from a trusted local terminal whose `.env` points to that database; the password prompt is hidden. The supervisor can create admin accounts from the portal. Run `npm run check-env` against the same settings to verify Node, configuration and database connectivity before rehearsal.

Only run `npm run seed` with `SEED_DEMO=true` on an isolated classroom/demo database. The built-in sample accounts have known demo passwords; set the `SEED_*_EMAIL` and `SEED_*_PASSWORD` overrides before seeding any reachable hosted demo. Never seed classroom credentials into a real deployment. `DEMO_MODE=true` exposes the supervisor auto-close control; leave it false outside an isolated demo.

Before presenting, open the HTTPS site on separate citizen, volunteer, admin and supervisor sessions. Verify camera and location permissions on phones, confirm `/health` reports connected, run the complaint lifecycle once, and check live updates and audit history. Repeat the rehearsal. Free Render services can sleep when idle, so start the site before the demo.

## End-to-end demo

No direct database edits are needed. For a classroom demo, seed the isolated demo database and use the demo accounts listed above. For a non-demo setup, provision the supervisor with `npm run create:supervisor`, then create admins through the supervisor dashboard. As a citizen, submit a report; as an admin, claim and progress it, then submit valid resolution evidence. Sign in as the citizen and choose **Fixed** or **Not fixed**. For a dispute, sign in as supervisor and reopen or close the case with a reason.

The normal feedback window is seven days. To demonstrate auto-close locally without waiting, temporarily set `FEEDBACK_WINDOW_DAYS=0.001` and `AUTO_CLOSE_CRON=* * * * *` in `.env`, restart the app, and leave a resolution-ready complaint unanswered for about one to two minutes. Restore the normal values after the demo. Keep this short window for local development only.

## Try a complaint

1. Start MongoDB and set `MONGODB_URI` and `SESSION_SECRET` in `.env`.
2. Run `npm run dev`, open `http://localhost:3000/register`, and create a citizen account.
3. Sign in, choose **Report an issue**, complete the form, pin a location, attach a JPEG/PNG/WebP image, and submit.
4. Open **My complaints** to see the reference, status, details, photo and submission history.


## Decisions

- Phase 0 uses bounded MongoDB retries with a short increasing delay, and `/health` reflects Mongoose readiness.
- Local development uses the MongoDB-backed session store; Jest uses the in-memory store under `NODE_ENV=test`.
- The current GBA geographic bounds are approximate prototype values, not official municipal boundary data.
- Phase 1 uses a compact set of civic colours, square-edged controls, Noto typefaces with system fallbacks, and localStorage preferences that fail safely when browser storage is disabled.
- Landing statistics show an unavailable marker when MongoDB is disconnected; the page never invents public totals.
- Phase 2 writes uploaded photo bytes to MongoDB and leaves the source upload untouched in memory. If a database write fails after a photo record is created, it remains as an unlinked record rather than being hard-deleted; a later cleanup process can be added without violating the append-only rule.
- Admin after-photos now use the MongoDB Photo collection. Strict freshness, distance and reuse checks are intentionally left for Phase 4 in the build order.
