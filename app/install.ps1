# Your AI lives on. OpenRappter: one raptor answers, a pack gets it done.
# The product installer for Windows (Windows PowerShell 5.1 or PowerShell 7). It installs the OpenRappter app, then the
# keeper (RarKeeper), whose `init` ensures the Brainstem; then your rappter hatches. Versions and checksums come from
# bundle.lock. Until the bundle has signed releases this is behind a flag: $env:OPENRAPPTER_BUNDLE = "1", with
# $env:OPENRAPPTER_BUNDLE_BASE naming a folder (or URL) that holds the assets and its own bundle.lock.
#
#   irm https://kody-w.github.io/openrappter/install.ps1 | iex
$ErrorActionPreference = "Stop"
Set-StrictMode -Version 2
function Say($m) { [Console]::Error.WriteLine($m) }
function Fail($m) { Say "OpenRappter couldn't be installed: $m"; exit 1 }

$Base = if ($env:OPENRAPPTER_BUNDLE_BASE) { $env:OPENRAPPTER_BUNDLE_BASE } else { "https://github.com/kody-w/openrappter/releases/latest/download" }
$Dir = if ($env:OPENRAPPTER_BIN_DIR) { $env:OPENRAPPTER_BIN_DIR } else { Join-Path $env:LOCALAPPDATA "OpenRappter" }
$Home2 = if ($env:USERPROFILE) { $env:USERPROFILE } else { $HOME }
$Work = Join-Path $Home2 ".openrappter\cache\install"
$Backups = Join-Path $Home2 ".openrappter\backups"
New-Item -ItemType Directory -Force -Path $Work, $Dir, $Backups | Out-Null
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

function Fetch($name, $to) {
  if ($Base -match '^https?://') { Invoke-WebRequest -UseBasicParsing -Uri "$Base/$name" -OutFile $to } else { Copy-Item (Join-Path $Base $name) $to }
}
function Lock($key, $field) {
  foreach ($l in Get-Content (Join-Path $Work "bundle.lock")) {
    $p = $l -split '\s+'
    if ($p.Length -ge $field -and $p[0] -eq $key) { return $p[$field - 1] }
  }
  return ""
}
function Get-Checked($component, $platform) {
  $file = Lock "$component.$platform" 2; $want = Lock "$component.$platform" 3
  if (-not $file -or -not $want -or $want -eq "-") { Fail "bundle.lock has no released checksum for $component ($platform)" }
  $to = Join-Path $Work $file
  try { Fetch $file $to } catch { Fail "couldn't download $file" }
  $got = (Get-FileHash -Algorithm SHA256 $to).Hash.ToLower()
  if ($got -ne $want.ToLower()) { Fail "$file doesn't match its checksum" }
  return $to
}

try { Fetch "bundle.lock" (Join-Path $Work "bundle.lock") } catch { Fail "couldn't read bundle.lock" }
if ((Lock "released" 2) -ne "true" -and $env:OPENRAPPTER_BUNDLE -ne "1") {
  Say "The one-line OpenRappter bundle isn't released yet. (Developers: OPENRAPPTER_BUNDLE=1 with a local bundle.)"
  exit 2
}

# 1. The app, with the previous one kept for rollback.
$zip = Get-Checked "openrappter" "windows-x86_64"
$kz = Get-Checked "rar-keeper" "windows-x86_64"
$unk = Join-Path $Work "rk"; Remove-Item -Recurse -Force $unk -ErrorAction SilentlyContinue
Expand-Archive -Path $kz -DestinationPath $unk -Force
if (-not (Test-Path (Join-Path $unk "rar-keeper.exe") -PathType Leaf)) { Fail "the keeper download is incomplete" }
$stamp = Get-Date -Format "yyyyMMdd-HHmmss-fffffff"
$exe = Join-Path $Dir "openrappter.exe"
$previous = Join-Path $Backups "openrappter-$stamp.exe"
if (Test-Path $exe) { Copy-Item $exe $previous }
$unz = Join-Path $Work "orp"; Remove-Item -Recurse -Force $unz -ErrorAction SilentlyContinue
Expand-Archive -Path $zip -DestinationPath $unz -Force
Copy-Item (Join-Path $unz "openrappter.exe") $exe -Force
try {
  if ($env:OS -ne "Windows_NT") { chmod +x $exe }
  & $exe --version *> $null
  if ($LASTEXITCODE -ne 0) { throw "version check failed" }
} catch {
  if (Test-Path $previous) {
    Copy-Item $previous $exe -Force
    Say "The new OpenRappter didn't start, so I put the previous one back."
  } else {
    Remove-Item $exe -Force
    Say "The new OpenRappter didn't start."
  }
  exit 1
}

# 2. The keeper, which ensures the Brainstem from the pinned distribution tag.
$rk = Join-Path $Dir "rar-keeper.exe"
Copy-Item (Join-Path $unk "rar-keeper.exe") $rk -Force
if ($env:OS -ne "Windows_NT") { chmod +x $rk }
& $rk init
$setup = $LASTEXITCODE
if ($setup -notin @(0, 3)) { Fail "keeper setup failed; retry setup before using the app" }

# 3. Agents from an older OpenRappter move into the Brainstem (undoable), and the rappter hatches.
$env:OPENRAPPTER_KEEPER_BIN = $rk
& $exe migrate --apply
if ($LASTEXITCODE -ne 0) { Fail "agent migration failed" }
if (-not $env:OPENRAPPTER_NO_HATCH) {
  & $exe rappter
  if ($LASTEXITCODE -ne 0) { Fail "couldn't prepare your RAR" }
}
& $exe stack
if ($LASTEXITCODE -ne 0) { exit 3 }
Remove-Item -Recurse -Force $Work -ErrorAction SilentlyContinue
if ($setup -eq 3) { Say "Your AI lives on. Sign in to finish setup."; exit 3 }
Write-Output "All set. Your AI lives on. Your rappter is ready."
