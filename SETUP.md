# Setting up CS Basher

CS Basher finds internships and new-grad software jobs and fills in
the applications for you. You check each one and press Submit: the app
never sends anything. It runs on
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
sets everything up, puts a **CS Basher** icon on your desktop,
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
database), sets everything up, adds a **CS Basher** app (Launchpad,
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
Workday sign-up links and company replies by itself (read-only; it never
sends or deletes email). Without it, open those emails yourself and mark
replies in Applications.

## 3. Add the Chrome extension

It fills Workday and company career sites in your own Chrome.

1. In Chrome open `chrome://extensions` and turn on **Developer mode**
   (top right).
2. Press **Load unpacked** and choose the **extension** folder inside the
   app folder.

It connects to the app by itself the next time you open the app.

## Every day

- Every 2 hours the app looks for new jobs and checks your email.
- **Today** shows the jobs for you: **Apply** (opens it; the extension
  fills it and you press Submit), **Later** or **Not for me**.
- **Applications** shows everything you applied to and the replies.
- **More → Settings**: updates, AI keys, light or dark look, which jobs
  to look for, email and your phone. The app never sends anything by itself.

## Updating

More → Settings → **Updates** → **Update now**. The newest version is
downloaded and installed over the app's code; your profile, answers,
keys, resume, backups and database are never changed. The app restarts
by itself. (A copy made with git is updated with git pull.)

## Something wrong?

- Press **Ask** in the app.
- More → Settings → "Something not working?": write what happened and
  press **Send** (or **Copy**, and send it to whoever shared the app).
- "Can't reach the app": double-click the desktop icon; it starts it.
- The app's log: `backend\logs\bot.log`.
- Gmail: the app is not verified by Google yet, so Google shows "hasn't
  verified this app" and at most 100 people can connect it. That is
  fine for a small group; a public release needs Google's verification
  of the Gmail permission. Gmail stays optional: "Got a
  reply" works without it.
