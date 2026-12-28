<#
  One-time setup for the cafe system as a local server on Windows.

  Run once, from the project folder, in PowerShell:
      powershell -ExecutionPolicy Bypass -File scripts\local\setup-windows.ps1

  It checks the two things that must be installed first (Node.js 22 LTS and
  PostgreSQL 16), writes .env.local with fresh secrets, installs packages,
  builds the app, and optionally registers it to start at boot.
#>
[CmdletBinding()]
param(
  [switch]$Seed,
  [switch]$AutoStart,
  [string]$PgBin = "C:\Program Files\PostgreSQL\16\bin"
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
Set-Location $root

function Fail($message) {
  Write-Host "[FAIL] $message" -ForegroundColor Red
  exit 1
}
function Ok($message) { Write-Host "[ok]   $message" -ForegroundColor Green }

Write-Host "== 1/6 Checking prerequisites =="
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) { Fail "Node.js is not installed. Install Node.js 22 LTS from nodejs.org, then run this again." }
$nodeMajor = [int]((node -v).TrimStart("v").Split(".")[0])
if ($nodeMajor -lt 20) { Fail "Node.js $(node -v) is too old. Install Node.js 22 LTS." }
Ok "Node.js $(node -v)"

if (-not (Test-Path (Join-Path $PgBin "pg_dump.exe"))) {
  Fail "PostgreSQL 16 not found at $PgBin. Install it from enterprisedb.com, or pass -PgBin <path>."
}
Ok "PostgreSQL tools at $PgBin"

Write-Host "== 2/6 Database connection =="
$dbHost = Read-Host "PostgreSQL host (press Enter for 127.0.0.1)"
if ([string]::IsNullOrWhiteSpace($dbHost)) { $dbHost = "127.0.0.1" }
$dbPort = Read-Host "PostgreSQL port (press Enter for 5432)"
if ([string]::IsNullOrWhiteSpace($dbPort)) { $dbPort = "5432" }
$dbName = Read-Host "Database name (press Enter for cafe_management)"
if ([string]::IsNullOrWhiteSpace($dbName)) { $dbName = "cafe_management" }
$dbUser = Read-Host "PostgreSQL user (press Enter for postgres)"
if ([string]::IsNullOrWhiteSpace($dbUser)) { $dbUser = "postgres" }
$secure = Read-Host "PostgreSQL password" -AsSecureString
$plain = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
$encoded = [uri]::EscapeDataString($plain)

Write-Host "== 3/6 Writing .env.local =="
if (Test-Path ".env.local") {
  Copy-Item ".env.local" ".env.local.backup-$(Get-Date -Format yyyyMMddHHmmss)"
  Ok "existing .env.local backed up"
}
$sessionSecret = node -e "console.log(require('crypto').randomBytes(48).toString('base64'))"
$jobSecret = node -e "console.log(require('crypto').randomBytes(48).toString('base64'))"
@"
DATABASE_URL="postgresql://${dbUser}:${encoded}@${dbHost}:${dbPort}/${dbName}"
SESSION_SECRET="$sessionSecret"
INTERNAL_JOB_SECRET="$jobSecret"
SESSION_TTL_MINUTES="720"
NODE_ENV="production"
HOST="127.0.0.1"
PORT="3000"
PG_DUMP="$PgBin\pg_dump.exe"
PG_RESTORE="$PgBin\pg_restore.exe"
BACKUP_DIR="backups"
BACKUP_KEEP="14"
SEED_ALLOW_PRODUCTION="false"
"@ | Set-Content -Encoding UTF8 ".env.local"
Ok ".env.local written with fresh secrets"

Write-Host "== 4/6 Installing packages and building =="
npm ci
if ($LASTEXITCODE -ne 0) { Fail "npm ci failed" }
npm run build
if ($LASTEXITCODE -ne 0) { Fail "npm run build failed" }
Ok "build complete"

Write-Host "== 5/6 Applying migrations =="
node scripts/local/migrate.mjs
if ($LASTEXITCODE -ne 0) { Fail "migrations failed" }
Ok "database schema up to date"

if ($Seed) {
  Write-Host "== Seeding demo data =="
  $env:SEED_ALLOW_PRODUCTION = "true"
  npm run db:seed
  if ($LASTEXITCODE -ne 0) { Fail "seed failed" }
  Ok "demo data seeded (password and manager PIN are in SEED_PASSWORD / SEED_MANAGER_PIN)"
}

if ($AutoStart) {
  Write-Host "== 6/6 Registering start-at-boot =="
  $taskName = "CafeSystem"
  $action = New-ScheduledTaskAction -Execute (Get-Command node).Source -Argument "scripts\local\start.mjs" -WorkingDirectory $root
  $trigger = New-ScheduledTaskTrigger -AtStartup
  $principal = New-ScheduledTaskPrincipal -UserId "SYSTEM" -LogonType ServiceAccount -RunLevel Highest
  $settings = New-ScheduledTaskSettingsSet -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit (New-TimeSpan -Days 0)
  Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
  Ok "task '$taskName' registered (runs at boot, restarts on failure)"
} else {
  Write-Host "== 6/6 Skipping start-at-boot (re-run with -AutoStart to register it) =="
}

Write-Host ""
Write-Host "Setup finished. Start the server with:" -ForegroundColor Cyan
Write-Host "    node scripts\local\start.mjs" -ForegroundColor Cyan
Write-Host "Then open http://127.0.0.1:3000" -ForegroundColor Cyan
