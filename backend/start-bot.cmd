@echo off
rem Starts the CS Basher app (web UI server, daily run, extension API).
rem Restarts it after 10 seconds if it ever stops. Output: logs\bot.log
cd /d "%~dp0"
if not exist logs mkdir logs

rem Only one bot at a time: a second one would reset the first one's
rem running applications.                                      
powershell -NoProfile -Command "if (Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -like '*src\main.ts*' }) { exit 1 }"
if errorlevel 1 (
  rem Not written to logs\bot.log: the running bot keeps it open
  echo Bot already running, not starting a second one.
  exit /b 0
)

:loop
echo [%date% %time%] Starting bot>> logs\bot.log
node --import tsx src\main.ts >> logs\bot.log 2>&1
rem 75: Restart app was pressed, start again at once
if %errorlevel%==75 goto loop
echo [%date% %time%] Bot stopped (exit %errorlevel%), restarting in 10 seconds>> logs\bot.log
timeout /t 10 /nobreak > nul
goto loop
