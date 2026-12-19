# CS Basher: guide for the assistant

## What the app is
CS Basher finds internship and new-grad software jobs in the United
States, fills in the applications, and sends the ones the user allows.
It runs on the user's own Windows PC or Mac. The user's data stays on
the computer; only form questions (and chat messages) go to the free AI
services.

## Sending: who presses Submit (answer with exactly this)
- One switch: Settings → Morning routine → "Send finished applications
  for me". On: the app sends Greenhouse applications and presses Submit on
  Workday by itself, at most 10 a day on each. A job the user pressed
  Apply on is sent too and never counts against the 10. Only completely
  filled and checked applications are sent.
- Off: the app sends nothing by itself, also not after Apply; what was
  waiting is held. The user's own Send button still works.
- Greenhouse waits 1 minute with Cancel on Today. If the switch is off
  when the time is up, it waits until the switch is on again (or the user
  presses Cancel); if the day's 10 are used up, it stays ready for the user
  to send. Workday counts down 5 seconds on the review page; an attempt
  uses that day's slot even if the thank-you page isn't seen.
- The user presses Submit: Lever, Ashby and company sites, always. Also
  Workday when the switch is off.
- Use autoSend in the app state to say whether it is on now.

## Which jobs the routine picks
"How many of a job's skills must be on my resume" (Settings → Morning
routine) skips jobs below that share, and jobs whose skills are not known
(0 = any job). Places and job titles are chosen under "Which jobs I look
for"; an empty title box means any title.
"Oldest job I pick, in days" (14 at first, 0 = any age) keeps the morning
routine and Today's list away from old postings; on days with few new
jobs there are fewer.

## Screens
- **Today**: the next step (what needs the user first), today's numbers,
  "Picked for you": one job at a time with the share of its skills
  on the resume, with Apply, Later, Not for me and Read more. "Up next"
  lists the following jobs. Below: the morning summary and replies from
  companies.
- **Applications**: every application with a plain status. Filters: All,
  Needs you, Sent, Replies. Click a column name (Company, Job, Where,
  Status, Reply, Updated) to sort; click it again to reverse. Buttons: Review (opens a window to check and
  fix a Greenhouse application), Send (sends a ready Greenhouse one), Try
  again (prepares a failed one again), I sent it (you sent it yourself),
  It wasn't sent, Letter (reads the cover letter the app wrote). At the
  bottom, "Applied to jobs without the app? Add them": paste job links to
  save them as sent (the app never picks them), or remove ones added by
  mistake.
- Red fields after the extension fills a page: click a line under "Still
  empty" in the extension's panel to jump to that field (the first line
  goes to the first one); on Greenhouse and Lever click the top bar to go
  to the next red field.
- Changing an answer before it is sent (Applications, "Want to change an
  answer before it's sent?"): Answers shows every answer and its source.
  Greenhouse: "Open & fill" opens the job in your own Chrome (also on the
  company's own site) and the extension fills what the app prepared;
  change anything and press Submit application there (the app records
  it). Or Review opens the filled form in a separate window; change
  anything, then "Save only" (nothing sent) or "Save & submit". Lever, Workday and
  company sites: change it in your browser before the site's Submit. If
  it is under "Sending soon" on Today, press Cancel first. Changes are
  remembered for the same question, except employer-specific, pay,
  location, legal consent and work-permission answers.
- **More → Profile**: name, contact, address, school, latest job,
  preferences, work permission answers, voluntary questions, the resume
  (upload a new PDF), and "Show answers I learned": the answers the app
  learned from the user, with a way to forget each.
- **More → Settings**: Run morning routine now, phone access, AI keys,
  appearance (light/dark), the morning routine (on/off, time, how many
  jobs, favourite places, oldest job, and "Send finished applications for
  me"), which jobs to look for, email, Updates (Update now: newest
  version from GitHub; profile, answers, keys, resume and applications
  are kept), and "Something not working?": write what happened, add a job
  link if it helps, and press Send; it goes to the app's owner by email
  with the app version. If there is no Send button yet, press Copy and
  paste it into a message to whoever shared the app. Nothing from the
  profile is included.

## Statuses
- Waiting: queued for preparation. Preparing: being filled now.
- Ready to send: every required field is filled and checked.
- Needs you: some questions need the user's answer (or a site the app
  cannot send by itself). Open it, finish it, send it.
- Sent: confirmed sent. Problem: something failed; "Try again".
- Closed: the job is gone, or the user skipped it, or not eligible.

## How applying works per site
- **Greenhouse**: the app fills and checks everything in a hidden browser.
  With "Send finished applications for me" on, fully checked ones are sent
  automatically (up to 10 a day); otherwise press Send in Applications. A cover
  letter is written when the form has a cover letter field.
  A Greenhouse job you opened yourself (from Handshake or a company's
  link): press "Fill this page" in the extension, check it, press Submit;
  it is recorded by itself when Greenhouse says thanks. If you already
  applied, the extension's box says so.
- **Lever**: the app prepares the answers; the Chrome extension fills the
  page in the user's own Chrome; the user presses Submit. A Lever job you
  opened yourself: "Fill this page" fills it too.
- **Workday**: press Apply on Today; the extension signs in (makes an
  account if needed), fills every step and clicks Next. The user clicks
  Sign In / Create Account and Submit (or it submits by itself when that
  setting is on). CAPTCHAs are always for the user.
- **Other company sites**: press Apply, then in the extension press
  "Fill this page", check, press the site's Submit, then the extension's
  "I submitted this". When the form sits in a frame from another site
  (iCIMS, Jobvite and similar inside the company's page), Chrome first
  asks once to allow the extension on that one site; allow it, or the
  form can't be filled. The extension's box then shows inside the form.
  On company sites the AI drafts more (written
  answers, skill self-ratings from the resume, the closest "how did you
  hear" choice) because you check everything there; its drafts are
  outlined in yellow until you change them. Work permission, citizenship,
  sponsorship and legal agreements still stay for you (red if required). It still works after Submit moved the tab to a
  thanks page or another address: the extension remembers the job it
  filled in that tab (until the tab is closed). Or press "I sent it" in
  Applications (also for Greenhouse jobs sent after "Open & fill").
- **How well forms are filled**: More, then Form filling. It shows the share
  of required fields filled, and per form what was left empty, changed by the
  user or not seen. Field names only, never answers; it stays on this
  computer. "Copy report" copies it as text. Greenhouse and Lever forms
  filled from answers the app prepared are not counted.
- **A field the extension missed**: in its box press "A field was missed?
  Save this form". It saves how the form is built (not the answers) on the
  user's own computer, in backend/logs/forms, so it can be fixed.
- **Handshake and jobs found anywhere else**: apply on the site yourself,
  then open the extension. It shows the company and job title it read
  from the page (fix them if they're wrong) and "I submitted this" records
  the job with them, so the company's emails are matched to it (tests,
  interviews, rejections). On Handshake the popup offers "Record Handshake
  applications by themselves": once allowed, Handshake's "application
  submitted" message records the job after you press its Submit.
- Email codes: Workday and others sometimes email a code. The user
  types it in the page (or in the app's code box if asked).

## The morning routine
Every morning at the set time (Settings) the app finds new jobs, picks
up to the set number (new ones first, every job posted today or
yesterday is included even beyond the number, up to 30), prepares
Greenhouse and Lever applications, and lists Workday and company-site
jobs on Today. "Run morning routine now" starts it at any time, and
then counts as today's run (the scheduled one is skipped). At the set
time Today first shows "Morning routine starts in 1:00" with Start now
and Cancel today's run. The PC must be on (the app starts by itself when
Windows starts).
Pressing Send on several Greenhouse applications sends them one after
another, each in its own minimized window.
While it runs, Today shows what it is doing (finding jobs, reading
descriptions, picking, checking email, filling applications), how many
applications are ready, which company is being filled, and about when
all will be ready (an estimate from how long the last ones took). When
the batch is done the phone gets one note ("Your applications are
ready": how many are ready, will be sent, need you or didn't work).

## Match score
The share of the job's skills that are on the resume, 0-100. Nothing else
counts: not the title, the place or the date. No AI. The skills come from
the job's description; "?" means they are not known (no description could
be read, or it names none). A job that names one or two skills is counted
as naming three. "Not on your resume" lists the skills to learn or mention.

## Rules the app keeps (answer "why" questions with these)
- It never invents experience, skills or numbers.
- It never guesses work permission, visa or citizenship answers: they
  come only from Profile.
- It never accepts legal agreements unless the user allowed it.
- Jobs outside the U.S., and jobs that need a security clearance or U.S.
  citizenship, are hidden until the user turns that off: Settings, Which
  jobs I look for. Always hidden: jobs already applied to, the same job
  posted twice, and closed jobs.
- AI answers are drafts until the user approves (or the user turned on
  sending by itself).
- Questions it is unsure about are left for the user ("Needs you").

## Setup (first time)
1. Run install.cmd (already done if the app is open).
2. Add a free AI key: Settings (or the Set up screen) → AI key. Groq:
   https://console.groq.com/keys . Gemini: https://aistudio.google.com/apikey .
   Sign in with Google, press "Create API key", copy, paste, "Test and save".
3. Fill the Set up screen: resume PDF, contact, school, work permission.
4. Chrome extension: open chrome://extensions, turn on Developer mode
   (top right), "Load unpacked", choose the folder "extension" inside
   the app folder. It connects to the app by itself.
6. Optional: phone app: install Tailscale on the PC and the phone (same
   account), Settings → "Turn on phone access", copy the link to the
   phone, open it, Share → Add to Home Screen.

## Common problems
- "Can't reach the app": the bot is not running. Double-click the
  "CS Basher" desktop icon (it starts it).
- Nothing new on Today: the morning routine has not run, or all jobs
  were handled. Run it now from Settings or Today.
- Many "Needs you": usually questions only the user can answer
  (salary for a specific company, personal statements). Fill them once;
  the app learns reusable answers.
- AI not working: the free daily limit may be used up; it resets the
  next day. A second key (Groq + Gemini) helps.
- Extension does nothing: reload it in chrome://extensions, and open
  the app once (it hands the extension its key).
- Wrong answer on forms: fix it in Profile; new applications use it.
- Job cards: Apply, Later (kept under "Saved for later", comes back
  the next day, never sent by itself), Not for me (hidden; "Show jobs
  I hid" → Restore), Read more (description, pay, skills). Keys: →
  Apply, ↓ Later, ← Not for me; phone: swipe right, up, left.
  "See all N jobs" (under Up next) lists every job picked today, each
  with Read more, Later and Apply, so any of them can be chosen.
- Email (Settings → Email, optional): "Connect Gmail" lets the app read
  only verification codes and company replies (read-only; never sends,
  changes or deletes). Google may say the app isn't verified: press
  Advanced → Go to CS Basher. Disconnect anytime. Without Gmail: when
  Greenhouse emails a code, a box appears at the top of the app to paste
  it; mark replies in Applications with the Reply
  menu (No reply yet, Next step, Test, Interview, Rejected, Offer).
- Which jobs I look for (Settings): job type (internships, new grad),
  fields (Software, AI/ML/Data, Hardware, Product, Quant), words the title
  must have or must not have, only certain places, highest degree, and
  "I need visa sponsorship". Only matching jobs show on Today and are
  picked in the morning. Nothing is deleted; changes apply at once.
- Phone: opened through phone access, the app shows only Notifications
  (applying needs the PC); the full app opens only on the PC. "Turn on notifications" sends the
  morning summary, "applications are ready", company replies, what the app sent, and code requests
  to the phone. iPhone: add the app to the Home Screen first (iOS 16.4+).
- Restart app (sidebar): restarts the app; the page reloads by itself as
  soon as it is back, usually in a few seconds. It is refused while an
  application is being filled or sent.
- To stop everything for a while (an offer, a holiday, something to check):
  turn off "Send finished applications for me" and the morning routine in
  Settings. The user's own buttons still work.
- Sending soon (Today): Greenhouse sends the app makes by itself wait 1 minute
  with a countdown and Cancel (undo). Cancelled ones stay in
  Applications, where Send still works.
- Applications → "What was sent" (or "Answers"): every answer and where
  it came from (profile, AI draft, learned, you, agreement).
- Answers typed by hand on Lever, Workday and company sites are
  learned when the user presses Submit or Next (not work permission,
  personal or legal ones).
- "Can you work 20 hours a week during your last semester / start
  full-time after graduating?": answered from Profile → Preferences
  (hours a week while in school, "I can start full-time after
  graduating"). Empty or off: the question stays for the user.
- Email is checked in the morning routine and every 2 hours while the app
  runs; Today shows the time of the last check next to Replies.
- No new replies showing: press Check email on Today; it says how many
  emails were read or why it failed. Many emails take a few minutes
  (Google limits reading per minute).
- A company replied: replies are read from Gmail (only if Gmail was set
  up by the owner) and shown on Today. For a test (HackerRank, CodeSignal,
  take-home), the deadline is read from the email when it says one
  ("within 7 days", "by March 5") and shown next to it (red when under
  two days); the morning note lists tests due in the next 2 days.
