# AI Job Hunter installer for Windows. Safe to run again.
# Installs what is missing (Node.js, PostgreSQL) with winget, makes
# backend\.env with a generated database password, then runs
# `npm run setup` (database, browser, website, desktop icon).
$ErrorActionPreference = "Stop"
$root = $PSScriptRoot
$backend = Join-Path $root "backend"
$envFile = Join-Path $backend ".env"

function Step($text) { Write-Host "`n== $text" -ForegroundColor Cyan }
function Done($text) { Write-Host "   OK  $text" -ForegroundColor Green }

function Winget($id, [string[]]$extra = @()) {
  if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
    throw "winget is missing. Install 'App Installer' from the Microsoft Store, then run this again."
  }
  winget install -e --id $id --accept-source-agreements --accept-package-agreements @extra
  if ($LASTEXITCODE -ne 0 -and $LASTEXITCODE -ne -1978335189) { throw "Installing $id failed (code $LASTEXITCODE)." }
}

# New installs are not on this window's PATH yet
function Refresh-Path {
  $env:Path = [Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [Environment]::GetEnvironmentVariable("Path", "User")
}

Write-Host "AI Job Hunter installer" -ForegroundColor White

# 1. Node.js
Step "Node.js"
if (Get-Command node -ErrorAction SilentlyContinue) { Done "already installed ($(node --version))" }
else { Winget "OpenJS.NodeJS.LTS"; Refresh-Path; Done "installed" }

# 2. PostgreSQL, with a generated password (saved only in backend\.env)
Step "Database (PostgreSQL)"
$pgInstalled = (Get-Service -Name "postgresql*" -ErrorAction SilentlyContinue) -or (Test-Path "$env:ProgramFiles\PostgreSQL")
if (-not (Test-Path $envFile)) { Copy-Item (Join-Path $backend ".env.example") $envFile }
$envText = Get-Content $envFile -Raw
$hasUrl = $envText -match "(?m)^DATABASE_URL=postgres" -and $envText -notmatch "your-postgres-password"

if ($hasUrl) { Done "already set up in backend\.env" }
elseif (-not $pgInstalled) {
  $password = -join ((48..57) + (65..90) + (97..122) | Get-Random -Count 24 | ForEach-Object { [char]$_ })
  Winget "PostgreSQL.PostgreSQL.17" @("--override", "--mode unattended --unattendedmodeui none --superpassword $password --serverport 5432")
  $envText = $envText -replace "(?m)^DATABASE_URL=.*$", "DATABASE_URL=postgres://postgres:$password@localhost:5432/jobhunter"
  [IO.File]::WriteAllText($envFile, $envText)
  Done "installed; its password is saved in backend\.env"
}
else {
  Write-Host "   PostgreSQL is already on this PC. Type the password you chose when you installed it."
  $secure = Read-Host "   PostgreSQL password" -AsSecureString
  $plain = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
  $encoded = [Uri]::EscapeDataString($plain)
  $envText = $envText -replace "(?m)^DATABASE_URL=.*$", "DATABASE_URL=postgres://postgres:$encoded@localhost:5432/jobhunter"
  [IO.File]::WriteAllText($envFile, $envText)
  Done "saved in backend\.env"
}

# 3. The app itself
Step "App (a few minutes)"
Push-Location $backend
try {
  npm install --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { throw "npm install failed." }
  npm run setup
  if ($LASTEXITCODE -ne 0) { throw "Setup stopped; see the message above." }
} finally { Pop-Location }

# 4. Start
Step "Starting"
Start-Process "wscript.exe" -ArgumentList "`"$(Join-Path $backend 'open-app.vbs')`""
Write-Host "`nDone! The app is opening. Next time use the 'AI Job Hunter' icon on your desktop." -ForegroundColor Green
Write-Host "Last step in Chrome: chrome://extensions -> Developer mode -> Load unpacked -> the 'extension' folder."
