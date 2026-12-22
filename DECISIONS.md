# Main decisions

The choices that shaped CS Basher, and why.

## Runs on your own computer, no server

Each person installs their own copy, with their own database, profile,
documents and API keys. There are no user accounts.

**Why:** applications hold sensitive data (resume, work permission,
voluntary self-identification). Keeping it on the user's machine avoids
storing strangers' data, needs no login system, and costs nothing to run.
The design stays movable to a server later.

## The user's own browser fills every site

Every site, Greenhouse included, is filled by the Chrome extension in the
user's own browser, and the user presses Submit (and Next on Workday).
It stops at any CAPTCHA or human check and hands it to the user.

**Why:** many sites block automated browsers. Disguising a bot to get
past their checks would be dishonest and fragile, so the work happens in
a real browser with a real person in control.

## Truthful answers over more answers

The AI never invents experience, education or personal facts, never
guesses work authorization, and never accepts legal agreements unless the
user opted in (then by fixed code, not AI). Uncertain questions are left
for the user. On company sites, where the user reads every field, the AI drafts
more (see "AI drafts on every site, shown in yellow").

**Why:** a wrong answer on an application is worse than an empty one.

## Rules first, AI last, in one batch

Answers come from profile rules, then from answers the user confirmed
before, and only the rest go to the AI, all questions of a form in one
request, each answer checked against the field's real options.

**Why:** fewer AI calls (they are free but rate-limited), faster runs and
fewer wrong answers. In the form reports of December 19-21, 2026 the
extension filled about 70% of the required fields that were still empty
(325 of 461, AI drafts included).

## Free AI models with fallback

Groq and Google Gemini free models, tried in order; one that runs out of
quota or fails is skipped for the rest of the run.

**Why:** anyone can use the app without paying; no single provider's
limits stop a run.

## The morning routine only finds and scores jobs

(Replaced on 2026-12-21 by "New jobs every 2 hours, with nothing to set"
and "No match score". Still true: the app queues and prepares nothing,
and the user picks every job.)

The morning routine finds new jobs, reads their descriptions for the
match score and checks email for replies. It queues and prepares
nothing. Today lists jobs on every site (Greenhouse and Lever too): new
ones first, then the best older ones up to "Older jobs to show on
Today". The user chooses which and how many; Apply opens the job and the
extension fills it ("Fill this page"). Jobs below the lowest match score
are hidden; jobs whose skills are unknown stay, after the scored ones.
"Try again" is replaced by "Open & fill".

**Why:** the user wants to pick every job they apply to. Preparing in a
hidden browser was slow, fragile and hard to test, and its answers were
only drafts the user had to check anyway. Unknown scores stay because
most company sites have no description the app can read, and hiding them
would empty Today. Replaces "Preparation never waits for the user".

## The app never sends; the user presses Submit

The app and the extension never press Submit, and never Next on Workday.
The extension fills as many fields as it can in the user's own Chrome and
outlines what is still empty; the user checks the form and sends it. The
app records it as sent from the thank-you page, "I submitted this" or "I
sent it". The sending switch ("Send finished applications for me"), the
Send and Review buttons, the 1-minute Undo send, the daily caps and
Workday's automatic Next and Submit are gone. An older copy's saved
switch is ignored.

**Why:** the user wants to choose which jobs and how many, and to read
every application before it goes out. That is fairer to recruiters, and
much simpler to build and test: the riskiest code (sending in a hidden
browser, security codes, caps and locks) is no longer needed. Replaces
"Nothing is sent without approval", "One switch for sending", "Sends run
side by side", "Each automatic send is checked again right before it goes
out", "Workday saves its daily slot before clicking Submit", "Greenhouse
sends go one at a time again" and "Undo send waits 1 minute, not 10".

## No hidden browser, no preparation code

The Playwright pipeline (one process and one hidden browser per
application, claimed with `FOR UPDATE SKIP LOCKED`), the review and send
windows, the send queue, the verification code box and `MAX_PARALLEL` are
deleted. Playwright stays only to make cover letter PDFs and to test the
extension's form filler.

**Why:** after the app stopped preparing and sending, this code had no
use, and keeping it would mislead and slow every change. Replaces "One
process and one browser per application".

## PostgreSQL with JSONB

Jobs and applications are tables; each application's questions, options,
answers, sources and verification live in one JSONB column. Sent
applications are copied by a trigger into a permanent history table.

**Why:** one flexible record per application without a table per form
shape, and a history that cleanup can never delete.

## Apply and Not for me don't change the scores

(The score itself is gone since 2026-12-21, see "No match score". Still
true: the app learns no job preferences from the user's choices.)

A job's match score comes only from the job, the resume and the settings.
The app no longer learns title words or companies from the user's choices
or from replies. Answers the user types are still remembered, behind a
button on Profile.

**Why:** the lessons were hard to follow and picked up words from page
titles ("apply"). The filters in Settings already say which jobs the user
wants, in plain sight.

## A simple filter bar on Today, newest jobs first

(Replaces "The user decides which jobs count", 2026-12-21.) Today has one
filter bar, like a job site's: a keyword for the title, a city or state
(a state also finds its cities: "Illinois" finds "Chicago, IL"), Remote,
date posted (past 24 hours, 3 days, week, month, any time; a week at
first) and Internships / New grad. Each change is saved and applied at
once, in the database, as before. With no keyword the usual software
titles are shown. Field, title words to have or skip, degree and
sponsorship are gone, and so is the Settings card. U.S. only and hiding
clearance / citizenship jobs stay on, with no switch. Jobs are listed
newest first, with the posting age on the card. (The match score and
missing skills first stayed on the card and were removed later the same
day, see "No match score".)

**Why:** the user found the old filters too complicated and the score not
useful as a ranking. People know this kind of bar from LinkedIn and other
job sites. New postings get the most answers, so newest first is the order
that matters. The owner wants to keep this simple and spend the effort on filling forms.

## Search filters every card, and says what it found

(2026-12-22) Jobs saved with "Later" come back on top of the cards only
when they fit the filter bar; the "Saved for later" list keeps them all.
A keyword's words may be anywhere in the title. Places match as the job
lists write them: "New York" also finds "NYC", "California" also "SF" and
"LA", and those short names and a state alone count as in the U.S. A line
under the bar says how many jobs match, that none do, or that the search
failed; after a failure the old jobs are hidden.

**Why:** 14 saved jobs stayed on top of every search, so Search seemed to
do nothing. Jobs whose only place was "NYC", "SF" or "LA" were taken for
foreign ones and never shown.

## The phone is for notifications

On a phone the app shows only notifications (a morning note, company
replies, a failed backup), with real phone notifications.

**Why:** applying needs the PC anyway (the Chrome extension fills
Lever, Workday and company sites, and the user presses Submit), so the
phone only needs to tell the user what happened.

## Gmail is optional and read-only

Connecting Gmail lets the app read Workday sign-up links and company
replies. It never sends, changes or deletes email, and stores no email
content. Without Gmail, the user opens those links and marks replies by
hand.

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

(Replaced on 2026-12-21 by "No match score".)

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

## Cover letters are filled by themselves

When a form has a cover letter field ("Fill this page": an upload or a
text box), the extension asks the app for a letter and fills it, outlined
in yellow. The AI writes it once per job from the resume and the job
description; code rejects one that names a skill or number not in the
resume, profile or job, has placeholders or misses the company. It is
kept on the application (Applications, "Letter") and as a PDF outside the
repository. No separate button. Workday is not covered yet.

**Why:** the user asked why a separate button was needed. A cover letter
field is just another field the user reads before Submit, like the other
AI drafts.

## AI drafts on every site, shown in yellow

On every site (company sites, Greenhouse, Lever and Workday) the AI drafts
what the profile and learned answers don't cover:
written answers, skill self-ratings based only on the resume, a real
resume project, the closest "how did you hear" choice. Every field it
drafted is outlined in yellow until the user changes it. Work permission,
citizenship, sponsorship, legal terms and facts not in the profile or
resume still stay for the user.

**Why:** about a third of company-site fields were left empty. The user
reviews every field there before pressing the site's Submit, so a
grounded draft saves typing, and the yellow outline shows exactly what to
read. Since the app no longer sends anything by itself (2026-12-21), every
site is reviewed like this, so Workday, Greenhouse and Lever draft too.

## The extension fills Greenhouse too

Greenhouse jobs open in the user's own Chrome and the extension fills
them ("Fill this page", also when the company shows Greenhouse's form on
its own site); the user presses Submit. Applications the app prepared
before the redesign are still filled from what was saved.

**Why:** fixing a few fields is quickest in the real page, right away,
and some companies (Relay) hide the form behind their own site.

## New jobs every 2 hours, with nothing to set

(Replaces "One morning routine a day, with a minute to cancel", 2026-12-21.)
The app looks for new jobs every 2 hours while it runs, like the email
check, and right after it starts when the last look is older. Only one
check runs at a time; "Check for new jobs" on Today starts one now. The
morning routine, its settings (on/off, time, how many older jobs, lowest
match score, oldest job) and the countdown are gone. The phone still gets
one short note a day at 8:00: new jobs and tests due soon.

**Why:** the routine only fetches and scores now, so a time, a countdown
and a cancel button had nothing to protect, and the settings were not
used. New postings go fast; looking every 2 hours shows them the same
day.

## "I submitted this" remembers the tab

The extension remembers the job it opened or filled in each tab (until
the tab closes), so "I submitted this" works after Submit moved the page
to a thanks page or another address.

**Why:** many sites change the page right after Submit, and the user
could not record the application any more.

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
submits. Closed form sections are opened first ("Expand all sections",
else each section heading whose closed part holds fields); opening a
section only shows fields, it sends nothing.

**Why:** a question can contain the same words as a profile field
(university, phone). Some sites (SuccessFactors) hide fields until a
button is pressed, so the first look at the page missed them. Corning's
SuccessFactors form starts with six of seven sections closed, and its
resume "+" is named only for screen readers (aria-labelledby).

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

LinkedIn works the same way (since 2026-12-21): after the user allows
www.linkedin.com in the popup, LinkedIn's "Your application was sent"
after the user's own Submit (Easy Apply) records the job. LinkedIn jobs
are saved as linkedin.com/jobs/view/<id>, also when picked from a list
(?currentJobId=). The Company / Job title boxes show on every company
page, empty when the page can't be read, so the user can type them.

**Why:** a job recorded from its link alone had no real company (a
Handshake link gave "Jobs"), so company emails never matched it. Reading
the page needs no Handshake login or automation, and Handshake is only
read after the user allows it. LinkedIn is only read, never clicked or
filled (its rules forbid automation), and only on the user's
permission; jobs picked from one list share the address /jobs/search, so
without the job's id they would be recorded as one.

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

(Now the filter bar's "Date posted", 2026-12-21.) Today's list showed only
jobs posted in the last 14 days. On a day with few new jobs the list was
shorter.

**Why:** it can prepare only Greenhouse and Lever jobs, few of those are
new, and it filled the rest of the day's number with postings that were
months old. New jobs are mostly on company sites, where the user applies
with the extension.

## Restart works like reloading a page

"Restart app" asks nothing: the app exits with its own code (75), the start
loop starts it again at once, and the page reloads as soon as the new app
answers. After a crash the loop still waits 10 seconds.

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
which choices belong together. A form with a miss keeps how it is built in
backend/logs/forms on the user's computer: tags and the page's own text,
with the user's name, email, phone, address and links blanked, and never
what was typed or chosen.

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
form is built, read before filling. Nothing of it is shown in the app (the
Form filling screen and the "A field was missed? Save this form" button
were removed on 2026-12-21); `npm run fills` gives it to the developer.

**Why:** filling forms is the app's main strength, and fixes should start with
what is missed most. The user only wants to fill forms, not look at
reports: missed fields are recorded quietly and the AI drafts what it can
in yellow. No screenshots: they would hold personal answers, and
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

Both were built in. They became switches under "Which jobs I look for", on
until the user turns them off (since 2026-12-21 they are always on, with no
switch: the filter bar on Today keeps only the simple filters). The fetch keeps every open job of the lists,
and the filters decide at reading time. Still fixed: closed jobs, jobs already
applied to and the same job posted twice are not shown.

**Why:** the user decides which jobs they want, and friends may look in other
countries or hold a clearance. On by default, so nobody's list changes by
itself.

## Job descriptions from more sites, asked for politely

(Since "No match score" the descriptions serve cover letters and "Read
more" only.) Descriptions now also come from
SmartRecruiters' public postings API and, on any other company site, from
the posting block in the page that search engines read (JSON-LD
JobPosting). Every request names the app ("CS-Basher/1.0") and a language,
and Workday is asked at most once every 2 seconds per server. No browser
and no disguise: a page that builds itself with scripts stays without a
description.

**Why:** with jobs newest first, only 2 of 51 jobs on Today had a score (there was one then).
Company sites were never read, and Workday answered every request without
a name with "429 Too Many Requests". In a test, the same Workday requests
with the app's name were answered.

## No match score

Today shows no match score and no missing skills, on the cards, in "Up
next", the lists or "Read more" (matchScore.ts and ranking.ts deleted).
The hidden browser that read company job pages for skills is removed too.
Descriptions are still read from the job-board APIs and the page's
posting block, for cover letters and "Read more". Jobs stay newest first.

**Why:** the score worked poorly (skills from a fixed word list, unknown
for most company-site jobs even with the browser), and the owner wants the
app to do one thing well: fill applications. Replaces "The match score is
only the skills" and "A hidden browser reads job pages for skills".


## Applications by day

Sorted by Date (the default), Applications shows one section per day
("Today", "Yesterday", "Mon, Dec 15") with how many companies. The date is
the day the application was sent, else its last change. The "Want to change
an answer before it's sent?" tip is gone.

**Why:** the owner wants to see which companies they applied to on which
day. A later reply changed the old "Updated" date and moved an application
to another day. The tip described the old preparation flow (Greenhouse
prepared by the app) and was clutter.
