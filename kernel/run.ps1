# Windows: run the pinned grail kernel in its own home on its own port, as run-with-system-python.sh does on a Mac.
# Never patches the kernel and never touches any other Brainstem. Needs Python 3 and git on this computer.
# "Continue", not "Stop": git and pip write progress to their error stream, and when that stream goes to a log file
# Windows PowerShell 5.1 would stop the whole start on it (seen on a first start). Every step checks its own exit code.
$ErrorActionPreference = "Continue"
$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
$Pin = Get-Content (Join-Path $Here "kernel.json") -Raw | ConvertFrom-Json
$Sha = $Pin.sha; $Repo = $Pin.repo
$KHome = if ($env:OPENRAPPTER_KERNEL_HOME) { $env:OPENRAPPTER_KERNEL_HOME } else { Join-Path $env:USERPROFILE ".openrappter\kernel" }
$Port = if ($env:OPENRAPPTER_KERNEL_PORT) { $env:OPENRAPPTER_KERNEL_PORT } else { "18790" }
# The first Python that really runs. The py launcher fails (exit 109) when the profile folder is not the usual one,
# and the Microsoft Store stub only opens the Store, so each is tried, never trusted.
$Py = $null; $PyArgs = @()
foreach ($c in @(@("python", @()), @("py", @("-3")), @("python3", @()))) {
    $cmd = Get-Command $c[0] -ErrorAction SilentlyContinue
    if (-not $cmd -or $cmd.Source -like "*WindowsApps*") { continue }
    & $cmd.Source @($c[1]) -c "import sys; sys.exit(0 if sys.version_info >= (3, 8) else 1)" 2>$null
    if ($LASTEXITCODE -eq 0) { $Py = $cmd; $PyArgs = $c[1]; break }
}
$Git = Get-Command git -ErrorAction SilentlyContinue
if (-not $Py -or -not $Git) {
    Write-Error "I need Python 3 and git on this computer. Install them, then open OpenRappter again."
    Start-Sleep -Seconds 60; exit 78
}
New-Item -ItemType Directory -Force $KHome | Out-Null
$env:PIP_CACHE_DIR = Join-Path $KHome "pip-cache"
$Src = Join-Path $KHome "src"
if (-not (Test-Path (Join-Path $Src ".git"))) { & git clone -q $Repo $Src; if ($LASTEXITCODE) { exit 2 } }
& git -C $Src cat-file -e "$Sha^{commit}" 2>$null
if ($LASTEXITCODE) { & git -C $Src fetch -q origin }
& git -C $Src checkout -q --detach $Sha
if ((& git -C $Src rev-parse HEAD).Trim() -ne $Sha) { Write-Error "kernel pin mismatch"; exit 2 }
$App = Join-Path $Src "rapp_brainstem"
$Venv = Join-Path $KHome "env-$Sha"
$VPy = Join-Path $Venv "Scripts\python.exe"
if (-not (Test-Path (Join-Path $Venv ".ready")) -or -not (Test-Path $VPy)) {
    # Build beside, then move into place: a half-built environment is never used.
    $Build = Join-Path $KHome ("environments\build." + [guid]::NewGuid().ToString("N").Substring(0, 6))
    New-Item -ItemType Directory -Force (Split-Path $Build) | Out-Null
    & $Py.Source @PyArgs -m venv $Build; if ($LASTEXITCODE) { exit 3 }
    & (Join-Path $Build "Scripts\python.exe") -m pip install -q -r (Join-Path $App "requirements.txt"); if ($LASTEXITCODE) { exit 3 }
    New-Item -ItemType File (Join-Path $Build ".ready") | Out-Null
    if ((Test-Path (Join-Path $Venv ".ready")) -and (Test-Path $VPy)) {
        # Another start finished first: use its environment and let ours go.
        Remove-Item -Recurse -Force $Build -ErrorAction SilentlyContinue
    } else {
        if (Test-Path $Venv) { Rename-Item $Venv ("env-$Sha-incomplete-" + $PID) }
        Move-Item $Build $Venv
    }
}
# Leftovers from earlier starts: set-aside environments, and builds over an hour old (one still going is younger).
Get-ChildItem $KHome -Directory -Filter "env-*-incomplete-*" -ErrorAction SilentlyContinue | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
Get-ChildItem (Join-Path $KHome "environments") -Directory -Filter "build.*" -ErrorAction SilentlyContinue |
    Where-Object { $_.LastWriteTime -lt (Get-Date).AddHours(-1) } | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
$EnvFile = Join-Path $App ".env"
# Keep .env current: PORT always matches, keys new in .env.example are added, the person's own values stay.
$Lines = @(if (Test-Path $EnvFile) { Get-Content $EnvFile | ForEach-Object { $_ -replace '^PORT=.*', "PORT=$Port" } })
$Have = @{}; foreach ($L in $Lines) { if ($L -match '^([A-Za-z_][A-Za-z0-9_]*)=') { $Have[$Matches[1]] = 1 } }
foreach ($L in @(if (Test-Path (Join-Path $App ".env.example")) { Get-Content (Join-Path $App ".env.example") })) {
    if ($L -match '^([A-Za-z_][A-Za-z0-9_]*)=' -and -not $Have[$Matches[1]]) { $Have[$Matches[1]] = 1; $Lines += ($L -replace '^PORT=.*', "PORT=$Port") }
}
$Lines | Set-Content $EnvFile
Set-Location $App
Write-Output "[openrappter] kernel $Sha on 127.0.0.1:$Port home $KHome"
$env:PORT = $Port
$Layered = Join-Path $Here "layered.py"
if (Test-Path $Layered) { & $VPy $Layered } else { & $VPy brainstem.py }
exit $LASTEXITCODE
