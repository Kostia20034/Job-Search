/*
 * The installer
 *
 * In plain words: prepares a new computer to run the app. It creates the database, the settings
 * file, the website and the desktop icon. Running it a second time is safe.
 */

import { execSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { chmod, copyFile, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import dotenv from "dotenv";
import pg from "pg";

import { pgDump } from "./services/dbBackup.js";
import { sqlFiles } from "./database/sqlFiles.js";

// One-time setup of a new copy, safe to run again (npm run setup in
// backend/; --no-install skips the browser and UI build,
// --no-shortcuts the Windows shortcuts). Never overwrites .env values or profile.json, and never
// prints secrets. See SETUP.md.

// Messages for the person installing: something is done, or something is left for them to do
const ok = (text: string) => console.log(`✅ ${text}`);
const todo = (text: string) => console.log(`👉 ${text}`);

// Runs a command and shows its output on the screen
function run(command: string, cwd = ".") {
  execSync(command, { cwd, stdio: "inherit" });
}

// 1. Node and PostgreSQL tools
function checkTools() {
  const major = Number(process.versions.node.split(".")[0]);
  if (major < 22) throw new Error(`Node ${process.versions.node} is too old: install Node 22 or newer.`);
  ok(`Node ${process.versions.node}`);

  const dump = pgDump();
  if (dump !== "pg_dump" && !existsSync(dump)) throw new Error(`pg_dump not found at ${dump}`);
  ok("PostgreSQL tools found");
}

// 2. .env from .env.example, with random tokens where empty
async function prepareEnv(): Promise<void> {
  if (!existsSync(".env")) {
    await copyFile(".env.example", ".env");
    ok("Made .env from .env.example");
  }

  let text = await readFile(".env", "utf8");
  const fill: Record<string, string> = {
    EXTENSION_TOKEN: randomBytes(24).toString("hex"),
    CREDENTIALS_KEY: randomBytes(32).toString("hex")
  };

  for (const [name, value] of Object.entries(fill)) {
    const line = new RegExp(`^${name}=\\s*$`, "m");
    if (line.test(text)) {
      text = text.replace(line, `${name}=${value}`);
      ok(`Generated ${name}`);
    } else if (!new RegExp(`^${name}=`, "m").test(text)) {
      text += `\n${name}=${value}\n`;
      ok(`Generated ${name}`);
    }
  }

  await writeFile(".env", text);
  dotenv.config();
}

// 3. The database, created when missing
async function prepareDatabase(): Promise<pg.Client> {
  const url = process.env.DATABASE_URL ?? "";
  if (!url || url.includes("your-postgres-password")) {
    throw new Error(
      "Put your PostgreSQL password in DATABASE_URL in backend/.env, then run npm run setup again."
    );
  }

  const target = new URL(url);
  const name = decodeURIComponent(target.pathname.slice(1));
  const admin = new URL(url);
  admin.pathname = "/postgres";

  const server = new pg.Client({ connectionString: admin.toString() });
  await server.connect();
  try {
    const exists = await server.query("SELECT 1 FROM pg_database WHERE datname = $1", [name]);
    if (exists.rowCount) {
      ok(`Database ${name} exists`);
    } else {
      await server.query(`CREATE DATABASE ${server.escapeIdentifier(name)}`);
      ok(`Created database ${name}`);
    }
  } finally {
    await server.end();
  }

  const client = new pg.Client({ connectionString: url });
  await client.connect();
  return client;
}

// 4. Tables, in the order sqlFiles gives
async function createTables(client: pg.Client) {
  const files = await sqlFiles();
  for (const file of files) {
    await client.query(await readFile(path.join("sql", file), "utf8"));
  }
  ok(`Tables ready (${files.length} files)`);
}

// 5. profile.json from the example, only when missing
async function prepareProfile() {
  if (existsSync("profile.json")) {
    ok("profile.json exists (not changed)");
    return;
  }
  await copyFile("profile.example.json", "profile.json");
  ok("Made profile.json: fill it in on the Set up screen of the website");
}

// 6. Browser for cover letter PDFs, and the web UI
function installParts() {
  run("npx playwright install chromium");
  ok("Browser for cover letter PDFs installed");
  run("npm install", "../ui");
  run("npm run build", "../ui");
  ok("Website built");
}

// 7. Windows shortcuts: bot at login, app on the desktop. The folder
// is found inside PowerShell: its name may not be plain ASCII.
// Returns "made" or "exists".
function shortcut(
  folder: "Startup" | "Desktop",
  name: string,
  script: string,
  icon: string,
  keep: boolean
): string {
  const ps = [
    "$ErrorActionPreference = 'Stop'",
    "$f = Join-Path ([Environment]::GetFolderPath($env:FOLDER)) $env:NAME",
    "if ($env:KEEP -eq '1' -and (Test-Path -LiteralPath $f)) { 'exists'; exit }",
    // WScript.Shell cannot save into a folder with non-ASCII letters
    // ("Рабочий стол"): saved in TEMP first, then moved
    "$tmp = Join-Path $env:TEMP ('jh-' + [guid]::NewGuid() + '.lnk')",
    "$s = (New-Object -ComObject WScript.Shell).CreateShortcut($tmp)",
    "$s.TargetPath = $env:TARGET",
    "$s.Arguments = $env:ARGS",
    "$s.WorkingDirectory = $env:DIR",
    "if ($env:ICON) { $s.IconLocation = $env:ICON }",
    "$s.Save()",
    "Move-Item -LiteralPath $tmp -Destination $f -Force",
    "'made'"
  ].join("; ");
  return execSync(`powershell -NoProfile -Command "${ps}"`, {
    encoding: "utf8",
    env: {
      ...process.env,
      FOLDER: folder,
      NAME: name,
      KEEP: keep ? "1" : "0",
      TARGET: path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "wscript.exe"),
      ARGS: `"${path.resolve(script)}"`,
      DIR: path.resolve("."),
      ICON: icon
    }
  }).trim();
}

// Mac: a "CS Basher" app (in ~/Applications, so it is in Launchpad
// and Spotlight, and on the Desktop) that runs open-app.sh, and a login
// item that starts the bot (start-bot.sh) when the user logs in
async function createMacApp() {
  const home = os.homedir();
  const app = path.join(home, "Applications", "CS Basher.app");
  await mkdir(path.join(app, "Contents", "MacOS"), { recursive: true });
  await mkdir(path.join(app, "Contents", "Resources"), { recursive: true });
  await writeFile(
    path.join(app, "Contents", "Info.plist"),
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>CS Basher</string>
  <key>CFBundleIdentifier</key><string>local.ai-job-hunter</string>
  <key>CFBundleExecutable</key><string>CS Basher</string>
  <key>CFBundleIconFile</key><string>icon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>LSUIElement</key><true/>
</dict></plist>
`
  );
  const launcher = path.join(app, "Contents", "MacOS", "CS Basher");
  await writeFile(launcher, `#!/bin/bash\nexec /bin/bash ${JSON.stringify(path.resolve("open-app.sh"))}\n`);
  await chmod(launcher, 0o755);
  try {
    execSync(
      `sips -s format icns ${JSON.stringify(path.resolve("..", "ui", "public", "icon-512.png"))} --out ${JSON.stringify(path.join(app, "Contents", "Resources", "icon.icns"))}`,
      { stdio: "ignore" }
    );
  } catch {
    /* the app works without its icon */
  }
  // The app's old name ("AI Job Hunter"): removed so there is one icon
  await rm(path.join(home, "Applications", "AI Job Hunter.app"), { recursive: true, force: true }).catch(
    () => {}
  );
  await rm(path.join(home, "Desktop", "AI Job Hunter.app"), { force: true }).catch(() => {});
  const desktop = path.join(home, "Desktop", "CS Basher.app");
  if (!existsSync(desktop)) await symlink(app, desktop).catch(() => {});
  ok('App "CS Basher" made (Launchpad, Spotlight and the Desktop)');

  const agents = path.join(home, "Library", "LaunchAgents");
  const plist = path.join(agents, "local.ai-job-hunter.bot.plist");
  await mkdir(agents, { recursive: true });
  await mkdir("logs", { recursive: true });
  await writeFile(
    plist,
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>local.ai-job-hunter.bot</string>
  <key>ProgramArguments</key><array><string>/bin/bash</string><string>${path.resolve("start-bot.sh")}</string></array>
  <key>WorkingDirectory</key><string>${path.resolve(".")}</string>
  <key>RunAtLoad</key><true/>
  <key>StandardOutPath</key><string>${path.resolve("logs", "login-start.log")}</string>
  <key>StandardErrorPath</key><string>${path.resolve("logs", "login-start.log")}</string>
</dict></plist>
`
  );
  ok("Bot now starts when you log in to this Mac");
}

// Kept from the app's old name: a second login shortcut would start the bot twice
const STARTUP_LINK = "AI Job Hunter Bot.lnk";

// Makes the app start at login and adds its desktop icon
async function createShortcuts() {
  if (process.platform === "darwin") return createMacApp();
  if (process.platform !== "win32") {
    todo("Linux: start the bot with `bash start-bot.sh` and open http://127.0.0.1:4317");
    return;
  }

  const startup = shortcut("Startup", STARTUP_LINK, "start-bot-hidden.vbs", "", true);
  ok(
    startup === "exists"
      ? "Bot starts at login (shortcut exists)"
      : "Bot now starts when you log in to Windows"
  );

  // The desktop icon's old name ("AI Job Hunter"): removed so there is one icon
  execSync(
    `powershell -NoProfile -Command "Remove-Item -LiteralPath (Join-Path ([Environment]::GetFolderPath('Desktop')) 'AI Job Hunter.lnk') -ErrorAction SilentlyContinue"`,
    { stdio: "ignore" }
  );
  shortcut(
    "Desktop",
    "CS Basher.lnk",
    "open-app.vbs",
    path.resolve("..", "ui", "public", "favicon.ico"),
    false
  );
  ok('Desktop icon "CS Basher" opens the app');
}

// All setup steps, in order
async function main() {
  checkTools();
  await prepareEnv();
  const client = await prepareDatabase();
  try {
    await createTables(client);
  } finally {
    await client.end();
  }
  await prepareProfile();
  if (!process.argv.includes("--no-install")) installParts();
  if (!process.argv.includes("--no-shortcuts")) await createShortcuts();

  console.log("");
  todo('Double-click "CS Basher" on the desktop. The app asks for a free AI key and your details.');
}

main().catch(error => {
  console.error(`❌ ${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
});
