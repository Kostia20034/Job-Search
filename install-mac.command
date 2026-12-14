#!/bin/bash
# AI Job Hunter installer for Mac. Safe to run again.
# Installs what is missing (Homebrew, Node.js, PostgreSQL), makes
# backend/.env with a generated database password, then runs
# `npm run setup` (database, browser, website, app icon, start at login).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
BACKEND="$ROOT/backend"
ENV_FILE="$BACKEND/.env"
PG=postgresql@17

step() { printf "\n\033[36m== %s\033[0m\n" "$1"; }
ok()   { printf "   \033[32mOK\033[0m  %s\n" "$1"; }
fail() { printf "\n\033[31m%s\033[0m\n" "$1"; exit 1; }
trap 'fail "Setup stopped (see the message above). Fix it and run this again."' ERR

echo "AI Job Hunter installer"

# 1. Homebrew (the usual way to install developer tools on a Mac)
step "Homebrew"
load_brew() { for b in /opt/homebrew/bin/brew /usr/local/bin/brew; do [ -x "$b" ] && eval "$("$b" shellenv)" && return 0; done; return 1; }
if command -v brew >/dev/null || load_brew; then
  ok "already installed"
else
  echo "   Installing Homebrew. It asks for your Mac password (the one you log in with)."
  /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
  load_brew || fail "Homebrew did not install. Run this again."
  ok "installed"
fi

# 2. Node.js 22 or newer
step "Node.js"
major=$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)
if [ "$major" -ge 22 ]; then ok "already installed ($(node --version))"
else brew install node; ok "installed ($(node --version))"; fi

# 3. PostgreSQL, running in the background from now on
step "Database (PostgreSQL)"
brew list "$PG" >/dev/null 2>&1 || brew install "$PG"
PG_BIN="$(brew --prefix "$PG")/bin"
brew services start "$PG" >/dev/null 2>&1 || true
for _ in $(seq 1 30); do "$PG_BIN/pg_isready" -q -h localhost && break; sleep 1; done
"$PG_BIN/pg_isready" -q -h localhost || fail "PostgreSQL did not start. Try: brew services restart $PG"
ok "running"

# backend/.env: the app's own database user, with a generated password
# saved only there
[ -f "$ENV_FILE" ] || cp "$BACKEND/.env.example" "$ENV_FILE"
set_env() { # name value: replace the line, or add it
  if grep -q "^$1=" "$ENV_FILE"; then NAME="$1" VALUE="$2" perl -pi -e 's/^\Q$ENV{NAME}\E=.*/$ENV{NAME}=$ENV{VALUE}/' "$ENV_FILE"
  else printf '\n%s=%s\n' "$1" "$2" >> "$ENV_FILE"; fi
}
if grep -q '^DATABASE_URL=postgres' "$ENV_FILE" && ! grep -q 'your-postgres-password' "$ENV_FILE"; then
  ok "already set up in backend/.env"
else
  password=$(LC_ALL=C tr -dc 'A-Za-z0-9' < /dev/urandom | head -c 24)
  "$PG_BIN/psql" -h localhost -d postgres -v ON_ERROR_STOP=1 -q -c "DO \$\$ BEGIN
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'jobhunter') THEN ALTER ROLE jobhunter WITH LOGIN CREATEDB PASSWORD '$password';
    ELSE CREATE ROLE jobhunter WITH LOGIN CREATEDB PASSWORD '$password'; END IF; END \$\$;"
  set_env DATABASE_URL "postgres://jobhunter:$password@localhost:5432/jobhunter"
  ok "made the app's database user; its password is saved in backend/.env"
fi
set_env PG_DUMP "$PG_BIN/pg_dump"

# 4. The app itself
step "App (a few minutes)"
cd "$BACKEND"
npm install --no-audit --no-fund
npm run setup
chmod +x "$BACKEND/start-bot.sh" "$BACKEND/open-app.sh"

# 5. Start, and show where the Chrome extension is
step "Starting"
/bin/bash "$BACKEND/open-app.sh" &
open "$ROOT/extension"
printf "\n\033[32mDone! The app is opening.\033[0m Next time open \"AI Job Hunter\" from Launchpad or your Desktop.\n"
echo "Last step in Chrome: chrome://extensions -> turn on Developer mode -> Load unpacked -> pick the 'extension' folder (it's open in Finder now)."
