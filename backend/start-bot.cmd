@echo off
rem Starts the AI Job Hunter bot (Telegram, daily run, extension API).
rem Restarts it after 10 seconds if it ever stops. Output: logs\bot.log
cd /d "%~dp0"
if not exist logs mkdir logs

rem Only one bot at a time: a second one would reset the first one's
rem running applications and fight over Telegram updates.
powershell -NoProfile -Command "if (Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -like '*testBot.ts*' }) { exit 1 }"
if errorlevel 1 (
  rem Not written to logs\bot.log: the running bot keeps it open
  echo Bot already running, not starting a second one.
  exit /b 0
)

:loop
echo [%date% %time%] Starting bot>> logs\bot.log
node --import tsx src\telegram\testBot.ts >> logs\bot.log 2>&1
echo [%date% %time%] Bot stopped (exit %errorlevel%), restarting in 10 seconds>> logs\bot.log
timeout /t 10 /nobreak > nul
goto loop
