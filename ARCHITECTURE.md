# Architecture

CS Basher is a local-first app: everything runs on the user's own
computer. There is no shared server and no user accounts; each person
runs their own copy with their own database, profile and API keys.

## Big picture

```
 Public job lists                    ┌──────────────── Your computer ────────────────┐
 (SimplifyJobs, Greenhouse,  ─sync─► │  Bot process (Node.js, one per install)       │
  Lever, Ashby, Workday)             │   ├─ Scheduler: morning routine               │
                                     │   ├─ Ranking: match score + learned lessons   │
                                     │   ├─ Worker ─spawn─► one process + one        │
                                     │   │              Playwright browser per app   │
                                     │   ├─ Local HTTP server 127.0.0.1:4317         │
                                     │   │    ├─ Web UI (React)                      │
                                     │   │    ├─ API for the UI                      │
                                     │   │    └─ API for the Chrome extension        │
                                     │   ├─ Send queue (10-minute undo)              │
                                     │   ├─ Gmail reader (optional, read-only)       │
                                     │   └─ Phone notifications (Web Push)           │
                                     │                                               │
                                     │  PostgreSQL: jobs, applications, submissions, │
                                     │  replies, settings, missed fields             │
                                     │                                               │
                                     │  Chrome + extension: fills Lever, Workday,    │
                                     │  Ashby and company sites in the user's own    │
                                     │  browser                                      │
                                     └───────────────────────────────────────────────┘
                                        │ questions + needed profile facts only
                                        ▼
                                  Groq / Gemini (free AI models)
```

## Modules

The six responsibilities are kept apart:

| Module | What it does | Main files |
|---|---|---|
| Discovery | Syncs public job lists into PostgreSQL, dedupes reposts, fetches descriptions | `services/jobSyncService.ts`, `services/candidateDescriptions.ts` |
| Filtering and ranking | The user's job filters (type, field, title words, places, degree, sponsorship) applied in SQL, eligibility (no clearance / citizenship-only jobs), match score 0-100 with plain reasons, lessons learned from the user's choices | `filters/jobFilters.ts`, `sql/job_filters.sql`, `filters/eligibility.ts`, `filters/matchScore.ts`, `filters/learning.ts` |
| Preparation | Opens the form, fills standard fields, extracts questions, resolves answers, verifies, saves | `auto_apply/applyPipeline.ts`, `auto_apply/resolveAnswers.ts`, `auto_apply/answerMapper.ts` |
| Storage | Applications with all answers, sources and verification in JSONB; permanent submission history kept by a trigger | `sql/`, `database/` |
| Review | Reopens a prepared form with saved answers so the user can correct and approve | `applyPipeline.ts --review`, web UI |
| Submission | Sends only approved applications, re-verifying every required field first | `applyPipeline.ts --submit`, `database/sendQueue.ts` |

## How an answer is found

Each form question goes through the same steps, cheapest and most
reliable first:

1. **Profile rules:** name, contact, school, work permission, voluntary
   self-identification and standard "No" answers come from the user's
   profile by fixed code (no AI).
2. **Answer memory:** answers the user confirmed before, reused only
   when the meaning and context match (never legal, salary or
   employer-specific ones).
3. **AI in one batch:** the remaining questions of a form go to the AI
   together, with the exact options for each. Every answer is validated
   against those options; anything uncertain is left for the user.
4. **Verification:** the page is read back and every required field is
   checked before the form counts as ready.

Models are tried in order (Groq, then Gemini). A model that hits its free
quota or errors is skipped for the rest of the run.

## Platforms

One shared pipeline, one small adapter per platform (open, fill standard
fields, extract questions, fill an answer, submit and confirm):

| Platform | Filled by | Sent by |
|---|---|---|
| Greenhouse | the app (Playwright, hidden browser) | the app, after approval |
| Lever, Ashby, company sites | the Chrome extension, in the user's browser | the user |
| Workday | the Chrome extension (sign-up, each step, Next) | the user, or the extension under standing approval |

Lever, Workday and many company sites block automated browsers, so they
are filled in the user's own Chrome instead; the app never disguises its
browser.

## Today and company forms

The sidebar's "needs you" count has its own small request
(`GET /api/ui/needs-you`), so only Today loads the full list. Today's
job lists (`api/todayJobs.ts`) look at the 300 best candidates first and
at all of them only when fewer than 60 fit.

On company sites (`extension/page-fill.js`) the filler can open an empty
education row and a resume upload window when the site hides them, reads
the form again after the upload, and sends the questions with their
choices to the same answer rules as everywhere else. The user checks the
attachment and submits.

## Safety

- Nothing is sent without approval: an Apply press, the Send button, a
  review, or a platform's standing approval with a daily limit.
- Undo send (10 minutes), Pause everything, Test mode (fill, never send).
- Greenhouse: a waiting send is checked again just before it goes out
  (`submitOne`, `database/sendQueue.ts claimSend`): Pause and Test mode
  hold it, and Autopilot's switch and limit apply only to Autopilot's own
  sends. The check and the "this one is being sent" mark happen in one
  database step, so nothing is sent twice and Cancel works until then.
- Workday: the extension asks before its countdown and again right before
  clicking (`api/workday.ts reserveWorkdaySend`). The second ask saves the
  day's slot on the job (`form_data.workdaySend`), one tab at a time, so
  tabs can't share the last slot. The thank-you page uses no new slot.
- Job pages are treated as untrusted data, never as instructions.
- Gmail is optional and read-only; codes, links and email text are never
  stored.
- Passwords for Workday accounts are encrypted (AES-256-GCM).
- The local server answers only 127.0.0.1 and needs the app key.
- A Demo account (separate database and port) can never submit.
- The online demo runs only in the visitor's browser, from sample data:
  no server, no AI, nothing sent.

## Technologies

| Area | Used |
|---|---|
| Language | TypeScript (Node.js 22, ES modules, run with tsx) |
| Database | PostgreSQL (JSONB, triggers, `FOR UPDATE SKIP LOCKED` job claiming, advisory locks), node-postgres |
| Browser automation | Playwright (Chromium), one browser per application in its own process |
| AI | Groq and Google Gemini free models; batched prompts, answer validation, shared rate limiting |
| Web UI | React, Vite, plain CSS with light and dark themes; a phone view (notifications and stats) installable on the home screen |
| Notifications | Web Push (VAPID, service worker, `web-push`) |
| Chrome extension | Manifest V3, plain JavaScript, content scripts and a service worker |
| Email | Gmail API with OAuth 2.0 (desktop app, loopback redirect), read-only |
| Security | AES-256-GCM, local token auth, loopback-only server |
| Phone access | Tailscale (`tailscale serve`), optional |
| Tests | Node's built-in test runner; extension tests run in real Chromium on test pages |
| Install | PowerShell + winget (Windows), Bash + Homebrew (Mac), launchd / Startup shortcuts |
| Backups | pg_dump, daily, newest 14 kept |

## Data

| Table | Holds |
|---|---|
| `jobs` | every job seen, with description, location and source |
| `applications` | one row per application; `form_data` (JSONB) holds questions, options, answers, sources, verification and approval |
| `submissions` | permanent history of sent applications (filled by a trigger, never deleted) |
| `email_replies` | company replies: message ID, label, sender domain, date only |
| `job_choices`, `field_issues`, `workday_accounts`, `settings` | the user's choices on Today, fields the app missed, encrypted site accounts, settings (including job filters) |
| `notifications`, `push_subscriptions` | short notices for the phone, and the phones that get them |

## Online demo

`npm run build:demo` in `ui/` builds the same React screens into
`ui/dist-demo` with every API call answered in the browser from sample
data (`ui/src/demo/`: a made-up student and real public postings), a
step-by-step tutorial, and a scripted copy of the extension filling a
sample form. It is published as static files on the GitHub Pages site
([demo](https://kostia20034.github.io/demo/)). The real app's build leaves all of it out.

## Updates

Settings → Updates (`services/appUpdate.ts`): a downloaded copy fetches
the newest `main` from GitHub, copies it over the app folder while
skipping personal files (`.env`, `profile.json`, `answers.json`,
`resume.txt`, backups, logs), then runs `npm install`, `npm run setup`
and restarts. A git clone uses `git pull --ff-only`.

## Folders

```
backend/     Node.js app: src/ (code), sql/ (tables), test/, demo/ (made-up person)
ui/          React web UI (built into ui/dist, served by the bot;
             src/demo/ is the online demo, built into ui/dist-demo)
extension/   Chrome extension
site/        Home page and privacy policy (GitHub Pages)
```
