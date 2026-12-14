#!/bin/bash
# Mac (and Linux): starts the AI Job Hunter bot and restarts it after 10
# seconds if it ever stops. Output: logs/bot.log. Same as start-bot.cmd.
cd "$(dirname "$0")" || exit 1
mkdir -p logs
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

# Only one bot at a time
if pgrep -f "src/telegram/testBot.ts" >/dev/null; then
  echo "Bot already running, not starting a second one."
  exit 0
fi

# Lets the bot restart itself from the app (Restart app)
export JH_LOOP=1
while true; do
  echo "[$(date)] Starting bot" >> logs/bot.log
  node --import tsx src/telegram/testBot.ts >> logs/bot.log 2>&1
  echo "[$(date)] Bot stopped (exit $?), restarting in 10 seconds" >> logs/bot.log
  sleep 10
done
