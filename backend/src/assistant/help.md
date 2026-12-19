# CS Basher: guide for the assistant

## What the app is
CS Basher finds internship and new-grad software jobs in the United
States, fills in the applications, and sends the ones the user allows.
It runs on the user's own Windows PC or Mac. The user's data stays on
the computer; only form questions (and chat messages) go to the free AI
services.

## Sending: who presses Submit (answer with exactly this)
- The app sends by itself: Greenhouse (switch "Greenhouse" on, it is on
  in Autopilot) and Workday (only if the user turned on the "Workday"
  switch; no mode turns it on), never more than the daily limit per
  platform. A job the user pressed Apply on is sent too and never counts
  against the limit.
- Greenhouse waits 1 minute with Cancel on Today. If the switch is off
  or the limit is reached when the time is up, the job stays ready for
  the user to send. Workday counts down 5 seconds on the review page; an
  attempt uses that day's slot even if the thank-you page isn't seen.
- The user presses Submit: Lever, Ashby and company sites, always. Also
  Workday and Greenhouse when their switch is off.
- Test mode: the app sends nothing at all.
- Use the user's settings in the app state (autoSendGreenhouse,
  autoSendWorkday) to say what is on now.

## Places I like most
Jobs in the favourite places (Settings → Morning routine, e.g. Chicago,
Remote) get a higher match score (up to 15 points), so they come up
first. "Lowest match score I apply to" skips jobs below that score.
"Oldest job I pick, in days" (14 at first, 0 = any age) keeps the morning
routine away from old postings; on days with few new jobs it picks fewer.

## Screens
- **Today**: the next step (what needs the user first), today's numbers,
  "Picked for you": one job at a time with a match score (0-100) and
  reasons. Apply opens the job (on the PC); Skip hides it forever. Keys:
  right arrow = Apply, left arrow = Skip; on a phone, swipe. "Up next"
  lists the following jobs. Below: the morning summary and replies from
  companies.
- **Applications**: every application with a plain status. Filters: All,
  Needs you, Sent, Replies. Buttons: Review (opens a window to check and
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
  (upload a new PDF), and answers the app learned from the user.
- **More → Stats**: applications sent per week, replies, interviews.
- **More → Settings**: bot buttons (Run morning routine now, Restart bot),
  phone access, AI keys, appearance
  (light/dark), the morning routine (on/off, time, how many jobs, favourite
  places), sending by itself (Greenhouse, Workday, daily limit),
  Updates (Update now: newest version from GitHub; profile, answers,
  keys, resume and applications are kept), "Something not working?" (the
  user writes down each problem; "Report on GitHub" opens a new GitHub
  issue already filled in with them and the app version, the user
  presses Create (a free GitHub account is needed); "Save as a file"
  downloads the same text), and "What this
  app does and doesn't do" (what the AI sees, nothing sent without OK,
  sites may not allow automated applications).

## Statuses
- Waiting: queued for preparation. Preparing: being filled now.
- Ready to send: every required field is filled and checked.
- Needs you: some questions need the user's answer (or a site the app
  cannot send by itself). Open it, finish it, send it.
- Sent: confirmed sent. Problem: something failed; "Try again".
- Closed: the job is gone, or the user skipped it, or not eligible.

## How applying works per site
- **Greenhouse**: the app fills and checks everything in a hidden browser.
  With "send by itself" on, fully checked ones are sent automatically (up
  to the daily limit); otherwise press Send in Applications. A cover
  letter is written when the form has a cover letter field.
- **Lever**: the app prepares the answers; the Chrome extension fills the
  page in the user's own Chrome; the user presses Submit.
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
Plain rules, no AI: kind of role (backend highest), entry level, the
user's favourite places, posted since yesterday, and how many of the
job's required skills are on the resume. "Not on your resume" lists the
skills to learn or mention.

## Rules the app keeps (answer "why" questions with these)
- It never invents experience, skills or numbers.
- It never guesses work permission, visa or citizenship answers: they
  come only from Profile.
- It never accepts legal agreements unless the user allowed it.
- Jobs that need a security clearance or U.S. citizenship are skipped.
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
- Modes (Settings, top; also shown on Today): 🚀 Autopilot picks jobs,
  fills them and sends the Greenhouse ones filled completely (up to the
  daily limit). It never presses Submit on Workday unless the user turns
  on "Press Submit on Workday for me" (Settings → Sending by myself). 🎮 Manual: the app suggests jobs; the user presses Read more,
  then Apply: that job is filled and sent (Greenhouse by the app,
  Workday by the extension; Lever and company sites: the user presses
  Submit). "Custom" means switches were changed by hand.
- Job cards: Apply, Later (kept under "Saved for later", comes back
  the next day, never sent by itself), Not for me (hidden; "Show jobs
  I hid" → Restore), Read more (description, pay, skills). Keys: →
  Apply, ↓ Later, ← Not for me; phone: swipe right, up, left.
  "See all N jobs" (under Up next) lists every job picked today, each
  with Read more, Later and Apply, so any of them can be chosen.
- "You choose \"word\" jobs" under Settings → What I learned: jobs with
  that word in the title got +5 because the user applied to several and
  skipped none. Forget removes a lesson that is wrong.
- Demo account (sidebar "Account": Me / Demo): a made-up person,
  Alex Rivera, in its own window, with the real job list. Use the app
  normally to show it (Apply, Read more, Fill this page); forms are
  filled but nothing is ever submitted, and your own data is never
  shown. Switch back with "Me". The Chrome extension follows the
  window you opened last.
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
  and Stats (applying needs the PC); the full app opens only on the PC. "Turn on notifications" sends the
  morning summary, "applications are ready", company replies, what the app sent, and code requests
  to the phone. iPhone: add the app to the Home Screen first (iOS 16.4+).
- Restart app (sidebar, under Account; also Settings → Bot): restarts the
  app; the page reloads by itself in about 15 seconds.
- Pause everything (sidebar): stops preparing, the morning run, sending
  and the extension's filling until Resume. Nothing is lost: waiting
  sends are held. Use it when: the user got an offer or has enough
  interviews; wants to check something before more goes out; a site
  looks filled wrong; is away. The user's own buttons still work.
- Sending soon (Today): Greenhouse sends the app makes by itself wait 1 minute
  with a countdown and Cancel (undo). Cancelled ones stay in
  Applications, where Send still works.
- Applications → "What was sent" (or "Answers"): every answer and where
  it came from (profile, AI draft, learned, you, agreement).
- Stats → "Technologies companies ask for" (PC only): frameworks,
  databases, cloud and tools (Spring Boot, Redis, AWS...) named most in
  recent job postings, by group; programming languages are left out.
  Counted from postings only, never your data.
- Test mode (Settings → Sending by myself): forms are filled, nothing
  is sent by the app. Stats → "How much I filled by myself" shows how
  much of each form the app filled, per platform and week.
- Answers typed by hand on Lever, Workday and company sites are
  learned when the user presses Submit or Next (not work permission,
  personal or legal ones).
- Learning: Apply and Skip on Today teach the app (e.g. skipping QA
  jobs three times shows them less). Settings → "What I learned from
  you" lists it; Forget removes a line. "Lowest match score" in
  Morning routine skips weaker jobs.
- "Can you work 20 hours a week during your last semester / start
  full-time after graduating?": answered from Profile → Preferences
  (hours a week while in school, "I can start full-time after
  graduating"). Empty or off: the question stays for the user.
- A company replied: replies are read from Gmail (only if Gmail was set
  up by the owner) and shown on Today. For a test (HackerRank, CodeSignal,
  take-home), the deadline is read from the email when it says one
  ("within 7 days", "by March 5") and shown next to it (red when under
  two days); the morning note lists tests due in the next 2 days.
