#!/bin/bash
# Mac: opens the app in its own Chrome window (the "AI Job Hunter" app
# icon). Starts the bot first when it is not running. Same as open-app.vbs.
DIR="$(cd "$(dirname "$0")" && pwd)"
URL="http://127.0.0.1:4317"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

up() { [ "$(curl -s -o /dev/null -m 1 -w '%{http_code}' "$URL/")" = "200" ]; }

if ! pgrep -f "src/telegram/testBot.ts" >/dev/null; then
  nohup /bin/bash "$DIR/start-bot.sh" >/dev/null 2>&1 &
  disown
fi

for _ in $(seq 1 45); do up && break; sleep 1; done
if ! up; then
  osascript -e 'display alert "AI Job Hunter" message "The app did not start. See backend/logs/bot.log."' >/dev/null
  exit 1
fi

# The app key, passed once in the link's #part (never sent over the
# network): the page saves it and gives it to the extension
KEY=$(grep '^EXTENSION_TOKEN=' "$DIR/.env" 2>/dev/null | head -1 | cut -d= -f2- | tr -d '"\r')
LINK="$URL/"
[ -n "$KEY" ] && LINK="$URL/#key=$KEY"

if open -Ra "Google Chrome" 2>/dev/null; then
  open -na "Google Chrome" --args --app="$LINK" --window-size=1280,860
else
  open "$LINK"
fi
