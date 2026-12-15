# Setting up CS Basher

CS Basher finds internships and new-grad software jobs, fills in
the applications for you, and sends the ones you allow. It runs on
your own computer (Windows or Mac): your data stays there, except the questions sent
to the free AI services to draft answers.

About 10 minutes, once. Stuck anywhere? Press **Ask** in the app: the
assistant knows every step.

## 1. Install

### Windows

1. On the GitHub page press **Code → Download ZIP**, unzip it, and put
   the folder anywhere, for example in your Documents.
2. Double-click **install.cmd** in that folder. Say **Yes** when
   Windows asks for permission.

It installs what is missing (Node.js and the PostgreSQL database),
sets everything up, puts an **CS Basher** icon on your desktop,
and opens the app. If PostgreSQL is already on your PC, it asks for
the password you chose back then.

The app starts by itself when Windows starts.

### Mac

1. On the GitHub page press **Code → Download ZIP**. Open your
   Downloads and double-click the zip to unzip it.
2. Open **Terminal** (press ⌘ Space, type Terminal, press Enter) and
   paste this line, then press Enter:

   ```
   bash ~/Downloads/Job-Search-main/install-mac.command
   ```

   (If you moved or renamed the folder, type `bash ` and drag
   **install-mac.command** from Finder into the Terminal window instead.)
3. If it asks for your password, type your Mac login password (nothing
   shows while you type) and press Enter.

It installs what is missing (Homebrew, Node.js and the PostgreSQL
database), sets everything up, adds an **CS Basher** app (Launchpad,
Spotlight and your Desktop), and opens the app. The first run takes
10–20 minutes. Chrome is recommended (the extension needs it).

The app starts by itself when you log in to your Mac.

## 2. Finish in the app

The app opens a **Set up** screen:

1. **AI key (free):** press "Get a Groq key", sign in with Google,
   press **Create API key**, copy it, paste it, press **Test and save**.
   (A Gemini key works too; having both is a good backup.)
2. **Resume:** choose your resume PDF.
3. **About you, school, work permission:** write them exactly as on a
   form. Work permission is never guessed: you set it here.

Press **Done**.

**Email (optional, any time later):** More → Settings → **Connect Gmail**.
Pick your Gmail and press **Allow**. If Google says the app isn't
verified, press **Advanced → Go to CS Basher**. The app then reads
verification codes and company replies by itself (read-only; it never
sends or deletes email). Without it, paste codes in the box the app
shows, and mark replies in Applications.

## 3. Add the Chrome extension

It fills Workday and company career sites in your own Chrome.

1. In Chrome open `chrome://extensions` and turn on **Developer mode**
   (top right).
2. Press **Load unpacked** and choose the **extension** folder inside the
   app folder.

It connects to the app by itself the next time you open the app.

## Every day

- In the morning the app finds new jobs and prepares applications.
- **Today** shows the next step and the jobs picked for you: **Apply** or
  **Skip**.
- **Applications** shows what needs you.
- **More → Settings**: the morning time, how many jobs, whether the app
  may send by itself, light or dark look, and your phone.

## Showing the app to someone (Demo account)

In the sidebar, **Account → Demo** opens a second window for a made-up
person, Alex Rivera, with the real job list. Use the app as usual:
Apply, Read more, "Fill this page" in Chrome. Forms are filled but
nothing is ever submitted (Submit is blocked and an orange bar says
so), and none of your own data is shown. **Account → Me** goes back.
The extension follows the window you opened last: open your own window
again before filling your real applications. After updating, reload the
extension once in chrome://extensions.

### Showing the app to someone (live demo)

Settings → **Live demo**: a browser window opens and fills three real
job forms (Greenhouse, Lever and a company site) with a made-up person,
"Alex Rivera". Nothing is ever submitted and nothing is saved. Close
the window when you're done.

## Updating

Get the new version of the folder (or `git pull`), then double-click
**install.cmd** again. It keeps your settings, profile and data.

## Updating

More → Settings → **Updates** → **Update now**. The newest version is
downloaded and installed over the app's code; your profile, answers,
keys, resume, backups and database are never changed. The app restarts
by itself. (A copy made with git is updated with git pull.)

## Something wrong?

- Press **Ask** in the app.
- More → Settings → "Something not working?": write down each problem,
  press **Save report**, then open an issue on GitHub and attach the file.
- "Can't reach the app": double-click the desktop icon; it starts it.
- The app's log: `backend\logs\bot.log`.
- Gmail: the app is not verified by Google yet, so Google shows "hasn't
  verified this app" and at most 100 people can connect it. That is
  fine for a small group; a public release needs Google's verification
  of the Gmail permission. Gmail stays optional: the code box and "Got a
  reply" work without it.
