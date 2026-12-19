# Main decisions

The choices that shaped CS Basher, and why.

## Runs on your own computer, no server

Each person installs their own copy, with their own database, profile,
documents and API keys. There are no user accounts.

**Why:** applications hold sensitive data (resume, work permission,
voluntary self-identification). Keeping it on the user's machine avoids
storing strangers' data, needs no login system, and costs nothing to run.
The design stays movable to a server later.

## The user's own browser fills the hard sites

Greenhouse is filled and sent by the app's Playwright browser. Lever,
Workday, Ashby and company sites are filled by a Chrome extension in the
user's own browser. On Lever, Ashby and company sites the user always
presses Submit. On Workday the extension presses Submit itself only with
the user's approval (the switch "Send finished applications for me", at
most 10 a day plus jobs the user pressed Apply on), and only when no required
field is empty and Workday shows no error. It stops at any CAPTCHA or
human check and hands it to the user.

**Why:** those sites block automated browsers. Disguising the bot to get
past their checks would be dishonest and fragile, so the work moves to a
real browser with a real person in control. Workday's Submit button is
the one exception the user can switch on: the user is signed in in their
own browser, chose the job or the standing rule, and can turn it off;
the extension never hides what it is or gets past a human check.

## Truthful answers over more answers

The AI never invents experience, education or personal facts, never
guesses work authorization, and never accepts legal agreements unless the
user opted in (then by fixed code, not AI). Uncertain questions are left
for the user. On company sites, where the user reads every field, the AI drafts
more (see "Company sites: more AI drafts, shown in yellow").

**Why:** a wrong answer on an application is worse than an empty one.

## Rules first, AI last, in one batch

Answers come from profile rules, then from answers the user confirmed
before, and only the rest go to the AI, all questions of a form in one
request, each answer checked against the field's real options.

**Why:** fewer AI calls (they are free but rate-limited), faster runs and
fewer wrong answers. About 89% of form answers are filled without the user.

## Free AI models with fallback

Groq and Google Gemini free models, tried in order; one that runs out of
quota or fails is skipped for the rest of the run.

**Why:** anyone can use the app without paying; no single provider's
limits stop a run.

## Preparation never waits for the user

Preparation fills, verifies and saves, then closes the browser. It never
stops to ask a question. Anything missing is recorded for review.

**Why:** the user should only review, approve and send, at a time that
suits them, not answer questions one by one.

## Nothing is sent without approval

An application is sent only after an Apply press, a review, or a standing
setting the user turned on (fully verified Greenhouse forms, with a daily
cap). Every required field is checked again right before sending. Undo
send (1 minute) and the one sending switch are always available.

**Why:** the user's name is on every application.

## One process and one browser per application

Applications run in separate processes, claimed from PostgreSQL with
`FOR UPDATE SKIP LOCKED`.

**Why:** the browser is the heavy, crash-prone part; isolating it keeps
one bad page from stopping the rest, and the database guarantees no
application is taken twice.

**Why only one at a time by default (`MAX_PARALLEL=1`):** the free AI
quotas are the limit. All workers share one AI rate limiter, so on free
models extra workers only wait in line. With paid AI, setting
`MAX_PARALLEL` to 3-5 (about 300-500 MB of RAM each) and raising the
daily send cap prepares and sends several times more Greenhouse
applications, with no code change. Two limits stay on purpose: job
sites that answer 403/429 are skipped for the run, and Workday, Lever
and company sites wait for the user's Submit, because those sites block
bots and the app doesn't get around them.

## PostgreSQL with JSONB

Jobs and applications are tables; each application's questions, options,
answers, sources and verification live in one JSONB column. Sent
applications are copied by a trigger into a permanent history table.

**Why:** one flexible record per application without a table per form
shape, and a history that cleanup can never delete.

## One switch for sending

"Send finished applications for me" is the only sending setting. On, the
app sends fully checked Greenhouse applications and presses Submit on
Workday, at most 10 a day on each; jobs the user pressed Apply on don't
count against the 10. Off, it sends nothing by itself, also not after
Apply, and waiting sends are held. Autopilot / Manual, a switch per
platform, Test mode and Pause are gone. New installs start with it off; an
update turns it on only where Greenhouse and Workday sending were both on
and the copy was not in Manual, Test mode or Pause.

**Why:** five overlapping settings did nearly the same thing and were hard
to explain. One switch answers "can it send without me?". An update must
never allow more than the user had already allowed.

## Apply and Not for me don't change the scores

A job's match score comes only from the job, the resume and the settings.
The app no longer learns title words or companies from the user's choices
or from replies. Answers the user types are still remembered, behind a
button on Profile.

**Why:** the lessons were hard to follow and picked up words from page
titles ("apply"). The filters in Settings already say which jobs the user
wants, in plain sight.

## The user decides which jobs count

Job type, field, title words, places, degree and sponsorship are filters
the user sets in the app; they are applied in the database whenever jobs
are picked. Hidden jobs are never deleted.

**Why:** the first version had the owner's taste built in (backend,
software, QA), which hid three quarters of the jobs. Every user should
get the jobs they want, and the defaults keep the original behavior.

## The phone is for notifications

On a phone the app shows only notifications (morning summary, company
replies, what was sent, code requests), with real phone notifications.

**Why:** applying needs the PC anyway (the Chrome extension fills
Lever, Workday and company sites, and the user presses Submit), so the
phone only needs to tell the user what happened.

## Gmail is optional and read-only

Connecting Gmail lets the app read verification codes and company
replies. It never sends, changes or deletes email, and stores no email
content. Without Gmail, the user pastes codes into the app and marks
replies by hand.

**Why:** it saves a lot of manual work for those who want it, without
making anyone hand over their inbox.

## Email is checked every 2 hours

Besides the morning routine, while the app runs. Each new reply is a phone
notification. No setting for it.

**Why:** tests often have a deadline of 2 or 3 days, and a once-a-day check
could lose one of them.

## The email check waits for Google's limit and reports problems

Google allows a fixed amount of email reading per minute. At the limit the
app waits and goes on; if it must stop, it keeps what it read. A failed check
is shown on Today and in the morning note.

**Why:** three morning checks failed on this limit, saved nothing and said
nothing, so the list of replies just looked empty of news.

## No demo and no Stats screen

The Demo account, the online demo and the Stats screen were removed. Today
shows what was sent and the good replies; the history of sent applications
stays in the database.

**Why:** the demo was a second copy of every screen and safety rule to
keep working, and Stats didn't help anyone apply. Public numbers fit a
separate static website better than the app.

## One way to talk to the app: the web UI

The app is used through its own web UI, with phone notifications for
what happened. A Telegram bot and a "fix missed fields" button were
removed.

**Why:** two ways of doing the same things doubled the work and the
places things could go wrong; the web UI already does everything, and
missed fields are fixed by the developer from `npm run issues`.

## The match score is only the skills

The score is the share of the job's skills that are on the resume. Title,
level, place and date give no points any more, and "Places I like most" is
gone (the places filter stays). A job whose skills are not known has no score:
it is listed last, and the routine picks it only when the minimum is 0.

**Why:** the owner wants any job that asks for their skills, whatever it is
called. Points for backend titles were one person's taste built into the
app, and one plain number is easy to check. An unknown job is not guessed.

## One refusing server doesn't stop the other descriptions

When a job site answers "too many requests", only that server is left alone
until the next routine, not all of Workday.

**Why:** Workday's largest server refuses almost every day, and the app then
skipped every Workday job. We don't try to get past a refusal.

## Updates and problem reports stay simple

Settings → Updates installs the newest version and keeps personal files.
Settings → "Something not working?" is one text box and Send: the text, an
optional job link, the app version and Windows or Mac go from the page
through a form service (web3forms.com) to the owner's email. The form's key
is public by design; the owner's address is not in the code. The text is
cleared only when the service says it was sent. Without a key the card
offers Copy.

**Why:** friends aren't expected to use git or have a GitHub account, and a
report should never carry personal data the user didn't type. A mailbox is
where the owner already looks. A form service needs no server and keeps
the address out of a public repository.

## Simple to install

One double-click installer for Windows, one Terminal line for Mac; keys
are entered and tested in the app.

**Why:** any student looking for a job should be able to set it up in minutes, without installing developer tools by hand.

## Company sites: more AI drafts, shown in yellow

On company sites ("Fill this page") the AI drafts more than elsewhere:
written answers, skill self-ratings based only on the resume, a real
resume project, the closest "how did you hear" choice. Every field it
drafted is outlined in yellow until the user changes it. Work permission,
citizenship, sponsorship, legal terms and facts not in the profile or
resume still stay for the user. Greenhouse and Lever keep the careful
rules.

**Why:** about a third of company-site fields were left empty. The user
reviews every field there before pressing the site's Submit, so a
grounded draft saves typing, and the yellow outline shows exactly what to
read. Auto-sent applications must stay careful.

## The extension fills Greenhouse too

"Open & fill" opens a prepared Greenhouse job in the user's own Chrome
(also when the company shows Greenhouse's form on its own site) and the
extension fills what the app prepared; the user presses Submit. The app
still prepares from Greenhouse's own copy of the form when the job page
redirects to the company's site.

**Why:** fixing a few fields is quickest in the real page, right away,
and some companies (Relay) hide the form behind their own site.

## One morning routine a day, with a minute to cancel

A routine started by hand counts as today's run, and only one runs at a
time. The scheduled run first shows a one-minute countdown on Today with
Start now and Cancel today's run. While it runs, Today shows each step,
how many applications are ready and about when all will be.

**Why:** pressing the button early and then the schedule both ran, and
queued a second batch. The user should see what the app is doing and be
able to stop a run before it starts.

## Sends run side by side

Pressing Send on several Greenhouse applications sends up to three at
once, each in its own window. Each takes only a security code from an
email naming its company.

**Why:** sending one by one was slow; matching codes by company keeps two
sends from swapping codes.

## "I submitted this" remembers the tab

The extension remembers the job it opened or filled in each tab (until
the tab closes), so "I submitted this" works after Submit moved the page
to a thanks page or another address.

**Why:** many sites change the page right after Submit, and the user
could not record the application any more.

## Each automatic send is checked again right before it goes out

A Greenhouse application waiting to be sent keeps its send time and who
approved it (Apply or the morning routine) until the moment it is sent.
Then the app checks again: with the sending switch off it is held; the
daily limit applies only to jobs the routine picked, never to a job the
user pressed Apply on. If the limit is reached, the job stays ready for
the user to send. All sends go one at a time (see
"Greenhouse sends go one at a time again").

**Why:** the app used to forget who approved a send before reading it,
so jobs the user chose with Apply counted against the daily limit and
could be held back. Checking at the last moment also makes Cancel and a
changed setting work while other sends are still running.

## Workday saves its daily slot before clicking Submit

Before its 5-second countdown the extension asks whether it may submit.
Right before clicking it asks again, and the app saves that day's slot
for the job; only one tab at a time can take the last slot. A job the
user pressed Apply on never counts against the limit. An attempt counts
for the whole day, even if the thank-you page is never seen, and the app
does not try that job again by itself that day (the user still can).

**Why:** two tabs could both see "one slot left" and both submit. A
missing thank-you page does not prove the click failed, so giving the
slot back could go over the limit.

## Moving between tabs doesn't rank jobs

The "needs you" number on the Applications tab has its own small
request, so switching tabs no longer loads and ranks every job. Today's
job lists check the 300 most promising jobs first and look at all of
them only when fewer than 60 fit the user's filters.

**Why:** a number in the sidebar shouldn't cost a full ranking of
thousands of jobs on every tab switch, and most days the best jobs are
among the first few hundred.

## Company forms: questions are not profile fields

On company sites a Yes/No question ("Do you attend a university?") is
never filled with a profile value like the school name; plain fields
("What is your zip code?") still are. The filler opens an empty
Education section (when it has a single Add button) and a resume upload
window when the site hides them, but the user checks the upload and
submits.

**Why:** a question can contain the same words as a profile field
(university, phone). Some sites (SuccessFactors) hide fields until a
button is pressed, so the first look at the page missed them.

## A job stays on Today until it is confirmed sent

Pressing Apply moves a job to "Applied, not sent yet" on Today (Open
again, Not for me, I sent it) instead of making it disappear. It leaves
that list only when the site's thank-you page, the company's
confirmation email or the user's "I sent it" confirms it. Apply always
opens the job: through the extension when it answers, else in a plain
tab with a note.

**Why:** a job vanished when the extension couldn't open it, and an
application the user started but didn't finish was easy to forget.
Opening a link is not applying.

## Handshake and other sites: recorded with the company read from the page

Applying on Handshake (or any site the app doesn't know) stays manual:
the user applies, the extension reads the company and title from the
page (its JobPosting data, Handshake's heading and employer link, else
the page title) and "I submitted this" records them, editable in the
popup. With the user's one-time permission for joinhandshake.com, the
extension also records the job when Handshake says the application was
submitted, only after the user clicked Apply or Submit there. No new
list after the morning run: Today's cards already are the jobs the app
can't send itself.

**Why:** a job recorded from its link alone had no real company (a
Handshake link gave "Jobs"), so company emails never matched it. Reading
the page needs no Handshake login or automation, and Handshake is only
read after the user allows it.

## Greenhouse sends go one at a time again

Send presses and the automatic send queue share one line: one Greenhouse
application is sent at a time. With Gmail the app takes the newest
unused Greenhouse security code, as before. SEND_PARALLEL is gone.

**Why:** sending three at once needed each send to pick out its own
company's code email. That matching missed real emails (Greenhouse names
the company only in the subject), so codes landed in the code box and
sends failed. One at a time is slower but each code email belongs to the
one send that is waiting, which is what worked before.

## Undo send waits 1 minute, not 10

What the app sends by itself (the routine's, or a job the user pressed Apply
on) waits 1 minute on Today with Cancel, then goes out.

**Why:** the user found 10 minutes too slow: Apply should send soon.
One minute still leaves a Cancel for a mis-tap; the sending switch is
there for anything longer.

## "Fill this page" works inside frames

"Fill this page" runs in every frame of the tab. A frame shows the
CS Basher box only when it holds a form (2+ fields or a file box); the
page around it then hides its own box. When a large frame comes from
another site, the click asks Chrome for that one site (the extension
lists "https://*/*" as an optional permission, so nothing is granted
until the user allows a site). Greenhouse frames are left to
greenhouse-fill.js.

**Why:** many company sites show the application form in a frame
(Tesla, iCIMS, Jobvite), and the extension only looked at the top page,
so it said "No fields found". Asking per site keeps the extension away
from every other website.

## Workday fills Work Experience

The first "Work Experience" block on Workday is filled from the
profile's latest job (title, company, from, to, "I currently work
here"); later blocks are left to the user. Popup pickers skip lists that
were already open before they opened.

**Why:** these fields were left empty on every Workday site, and "How
did you hear" read the Country list left open by another field.

## The morning routine doesn't pick old jobs

The routine and Today's list show only jobs posted in the last 14 days (Settings →
Morning routine, "Oldest job I pick"; 0 = any age). On a day with few
new jobs it prepares fewer than the daily number.

**Why:** it can prepare only Greenhouse and Lever jobs, few of those are
new, and it filled the rest of the day's number with postings that were
months old. New jobs are mostly on company sites, where the user applies
with the extension.

## Restart works like reloading a page

"Restart app" asks nothing: the app exits with its own code (75), the start
loop starts it again at once, and the page reloads as soon as the new app
answers. After a crash the loop still waits 10 seconds. It is refused while
an application is being filled or sent.

**Why:** a question, a 10-second pause and a 5-second wait made a restart
feel like something was wrong. The wait only matters after a crash, so a
broken app doesn't restart in a tight loop.

## One way to choose in every dropdown on company sites

"Fill this page" opens a dropdown, searches it by typing when needed,
presses the matching option, leaves the field and checks the site kept the
choice. When no option means the answer, a fixed list stays empty; text in
a search box that offered nothing is outlined yellow. Fields are recognized
by their label, then by the browser's autofill name and the field's own
hidden name. Labels about someone else (a reference, a manager, an
emergency contact) or about citizenship, nationality or birth never get the
user's contact details or address. Only the first job and school block is
filled.

**Why:** dropdowns were half of the required ones left empty, and typing
without choosing looked filled while the site threw the text away. "Country
of citizenship" was filled with the address country, which is a guess about
legal status, and a reference's email with the user's own.

## Forms are read as they are drawn, and missed ones can be saved

On sites built from web components the extension follows the page in the
order it is drawn, through the components, to find a question's text and
which choices belong together. "A field was missed? Save this form" in the
extension's box saves how the form is built to backend/logs/forms on the
user's computer: tags and the page's own text, with the user's name, email,
phone, address and links blanked, and never what was typed or chosen.

**Why:** on SmartRecruiters every Yes/No is its own component with repeated
names, so questions were merged, mislabelled or lost. Sites like Tesla and
SmartRecruiters refuse automated browsers, and we don't disguise one, so
the user's own browser is the only honest place to see the real form.

## "Fill this page" works on any Greenhouse or Lever job

A Greenhouse or Lever form the app didn't prepare is filled on the user's "Fill this
page", like a company site: the user presses Submit, and the site's thanks
records it. Opening a job changes nothing by itself. A job waiting in the
app's queue is taken over by the user; what the app already prepared is not
changed; a job already sent shows a warning.

**Why:** many Handshake jobs lead to a form there the app doesn't know,
and the extension ignored them. The same job must never be sent twice, once
by the user and once by the app.

## Every filled form leaves a report, without answers or pictures

After "Fill this page", and again at Submit, the app saves each field's name,
type and result: filled, left empty, could not be put in, changed or filled by
the user, or not seen at all. When something was missed it also keeps how the
form is built, read before filling. More, Form filling shows it; `npm run
fills` gives it to the developer.

**Why:** filling forms is the app's main strength, and fixes should start with
what is missed most. No screenshots: they would hold personal answers, and
the form's structure says more about why a field was missed.

## The form filler is improved in rounds, and the owner decides

`npm run improve` (backend/improve-forms.cmd) lets Claude Code fix what the
form reports show, in a separate copy without personal data. The script, not
Claude, checks it: only the filler and its tests may change, the tests pass,
and every saved form is filled at least as well as before. The owner answers
yes or no; nothing is pushed. For the owner's copy only: no server.

**Why:** fixing each site by hand takes too long. A wrong fix puts wrong
answers into real applications, and the reports hold text from web pages, so
a person decides. A server for friends' reports comes after this works well.

## No fixed job rules: U.S. only and clearance are settings

Both were built in. They are now switches under "Which jobs I look for", on
until the user turns them off. The fetch keeps every open job of the lists,
and the filters decide at reading time. Still fixed: closed jobs, jobs already
applied to and the same job posted twice are not shown.

**Why:** the user decides which jobs they want, and friends may look in other
countries or hold a clearance. On by default, so nobody's list changes by
itself.
