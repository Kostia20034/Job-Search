@echo off
rem Developer tool: one round of improving the form filler (src/improveForms.ts)
cd /d "%~dp0"
call npm run improve
pause
