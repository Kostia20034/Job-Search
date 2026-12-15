<p align="center"><img src="ui/public/icon-256.png" width="110" alt="CS Basher logo"></p>

<h1 align="center">CS Basher</h1>

<p align="center"><a href="https://github.com/Kostia20034/Job-Search/actions/workflows/ci.yml"><img src="https://github.com/Kostia20034/Job-Search/actions/workflows/ci.yml/badge.svg" alt="CI"></a> <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license"></a></p>

<p align="center">Finds internship and new-grad software jobs every morning, fills in the applications for you, and sends only the ones you allow.<br>Runs on your own computer. Free.</p>

<p align="center"><a href="https://kostia20034.github.io/demo/"><b>▶ Try the demo in your browser</b></a> · a 1-minute tutorial, nothing to install</p>

<p align="center">
  <img src="docs/today.png" width="49%" alt="Today: one job at a time with its match score and reasons">
  <img src="docs/extension.png" width="49%" alt="The Chrome extension fills a company's form and outlines the one required field it left for you">
</p>

## Tech highlights

| | |
|---|---|
| **Backend** | TypeScript on Node.js, about 13.5k lines in 96 modules: job sync, ranking, a shared answer pipeline, send queue, scheduler, local HTTP API |
| **Database** | PostgreSQL: JSONB for each application's questions, answers, sources and checks; a trigger keeps a permanent history of what was sent; `FOR UPDATE SKIP LOCKED` so parallel workers never take the same job |
| **Browser automation** | Playwright, one child process and one browser per application; one adapter per platform (Greenhouse, Lever) behind the same fill, verify and submit steps |
| **Chrome extension** | Manifest V3, plain JavaScript: fills Workday, Lever, Ashby and any company career site in the user's own browser, and learns the answers the user types |
| **AI** | Groq and Gemini free models tried in order with fallback; questions batched into one prompt, every answer checked against the real options and the user's facts; rate limits shared across processes with Postgres advisory locks |
| **Web UI** | React and Vite, light and dark themes, swipe cards; the same build runs the [online demo](https://kostia20034.github.io/demo/) with sample data |
| **Integrations** | Gmail API (OAuth, read-only) for codes and company replies; Web Push to the phone over the user's own Tailscale network |
| **Security** | Server listens on 127.0.0.1 only behind a token; site passwords encrypted with AES-256-GCM; job pages treated as untrusted input |
| **Tests** | Node's test runner, run by GitHub Actions on every push: answer rules, job picking, the database rules in a real PostgreSQL, and the extension's form filler in real Chromium |

How it fits together: [ARCHITECTURE.md](ARCHITECTURE.md) · Why it's built this way: [DECISIONS.md](DECISIONS.md)

---

## Install in 3 steps

### Step 1. Download

Press the green **Code** button at the top of this page → **Download ZIP**.

### Step 2. Install

<details open>
<summary><b>Windows</b></summary>

1. Open your **Downloads** folder.
2. Right-click **Job-Search-main.zip** → **Extract All** → **Extract**.
3. In the folder that opens, double-click **install.cmd**.
   - Blue window "Windows protected your PC"? Press **More info** → **Run anyway**.
   - Windows asks "Allow changes?" Press **Yes**.
4. Wait about 10 minutes. The app opens by itself. ✅

</details>

<details open>
<summary><b>Mac</b></summary>

1. Open your **Downloads** folder and double-click the zip (Safari may have done it already).
2. Open **Terminal**: press <kbd>⌘</kbd> + <kbd>Space</kbd>, type `Terminal`, press <kbd>Enter</kbd>.
3. Copy this line, paste it into Terminal, press <kbd>Enter</kbd>:

   ```
   bash ~/Downloads/Job-Search-main/install-mac.command
   ```

4. If it asks for a password, type your Mac login password (you won't see it while typing) and press <kbd>Enter</kbd>.
5. Wait 10–20 minutes. The app opens by itself. ✅

</details>

### Step 3. Add the Chrome helper

1. In Chrome, type `chrome://extensions` in the address bar and press <kbd>Enter</kbd>.
2. Turn on **Developer mode** (switch in the top-right corner).
3. Press **Load unpacked** and pick the **extension** folder inside the app folder.

Done! 🎉

---

## First time in the app

The app shows a **Set up** screen. Follow it:

1. **AI key (free):** press **Get a Groq key**, sign in with Google, press **Create API key**, copy it, paste it, press **Test and save**.
2. **Resume:** pick your resume PDF.
3. **About you:** your name, school and work permission, exactly as you'd write them on a form.

Optional, any time later in **More → Settings**:
- **Connect Gmail**: the app reads verification codes and company replies by itself (read-only). Google may say *"hasn't verified this app"*: press **Advanced → Go to CS Basher**.
- **Phone**: notifications (morning summary, replies, what was sent) and stats: Settings → Use it on your phone.

**Next time:** open **CS Basher** from your desktop (Mac: Launchpad or Desktop). It also starts by itself when you turn on your computer.

**Updates:** More → Settings → **Updates** → **Update now**. It downloads the newest version and keeps your profile, answers, keys, resume and applications. (Don't download a new ZIP into a new folder: the app would start empty there.)

---

## Something went wrong?

| What you see | What to do |
|---|---|
| The installer window stopped with a red message | Run the installer again: it continues where it stopped. Still stuck? Send the last lines of that window to whoever shared the app. |
| The app doesn't open | Double-click the **CS Basher** icon again and wait 30 seconds. |
| The extension says it can't reach the app | Open the app once (it connects the extension by itself). |
| Anything else | Press **Ask** (bottom-right in the app): the assistant knows every step. |
| Still broken | More → Settings → "Something not working?": write down the problems and press **Report on GitHub**: a [new issue](https://github.com/Kostia20034/Job-Search/issues/new?template=problem.yml) opens filled in; press Create. |

---

## What it does

- **Finds jobs** (Greenhouse, Lever, Ashby, Workday, company sites) with a match score and plain reasons.
- **Fills applications** from your own profile and resume. Never makes up experience, never guesses your work permission.
- **You stay in control:** *Manual* mode (you press Apply on each job) or *Autopilot*, plus **Pause everything**, **Undo send** (10 minutes) and **Test mode** (fills but never sends).
- **Your filters:** internships or new grad, fields, title words, places, degree, visa sponsorship.
- **Learns** from the jobs you pick or skip and the answers you type.
- **Demo account:** switch to a made-up person to show the app. Nothing is ever sent there.
- **Updates in the app:** Settings → Updates gets the newest version; your personal files are kept.
- **[Online demo](https://kostia20034.github.io/demo/):** the app's screens with a made-up student and a step-by-step tutorial, before you download anything.

Your data stays on your computer. [Privacy policy](https://kostia20034.github.io/privacy.html) · Full guide: [SETUP.md](SETUP.md) · How it works: [ARCHITECTURE.md](ARCHITECTURE.md) · Why it works this way: [DECISIONS.md](DECISIONS.md)

**Needs:** Windows 10/11 or a Mac (macOS 12+), and Google Chrome. Doesn't run on phones, but your phone can get its notifications and stats while your computer is on (Settings → Use it on your phone).

License: [MIT](LICENSE)
