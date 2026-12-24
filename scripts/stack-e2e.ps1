# Stack end-to-end on Windows (BUILD.md M8), for Windows PowerShell 5.1 and PowerShell 7: the product installer's own
# mechanics in a clean profile. The flag holds · a checksum mismatch installs nothing · clean install · N-1 -> N keeps
# the person's things · a build that won't start is rolled back. A failed keeper must not report readiness.
# The full service setup runs in the Unix legs.
# Usage: powershell -File scripts/stack-e2e.ps1 -Bin target\release\openrappter.exe
param([string]$Bin = "target\release\openrappter.exe")
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$Out = Join-Path $Root "target\stack-e2e-win"
Remove-Item -Recurse -Force $Out -ErrorAction SilentlyContinue; New-Item -ItemType Directory -Force $Out | Out-Null
$Bin = (Resolve-Path $Bin).Path
$stub = Join-Path $Out "stub.exe"
$source = Join-Path $Out "stub.rs"
Set-Content -Encoding ASCII $source 'fn main() { if std::env::var_os("FAIL_SETUP").is_some() { std::process::exit(1); } }'
rustc $source -o $stub
if ($LASTEXITCODE -ne 0) { throw "Unable to build installer fixture" }
$script:pass = 0; $script:fail = 0
function Check($name, [scriptblock]$b) { if (& $b) { $script:pass++; "ok   $name" } else { $script:fail++; "FAIL $name" } }
function Bundle($dir, $exe) {
  New-Item -ItemType Directory -Force "$dir\a", "$dir\k" | Out-Null
  Copy-Item $exe "$dir\a\openrappter.exe"; Copy-Item $stub "$dir\k\rar-keeper.exe"
  Compress-Archive -Force "$dir\a\openrappter.exe" "$dir\openrappter-windows-x64.zip"
  Compress-Archive -Force "$dir\k\rar-keeper.exe" "$dir\rar-keeper-x86_64-pc-windows-msvc.zip"
  $o = (Get-FileHash -Algorithm SHA256 "$dir\openrappter-windows-x64.zip").Hash.ToLower()
  $k = (Get-FileHash -Algorithm SHA256 "$dir\rar-keeper-x86_64-pc-windows-msvc.zip").Hash.ToLower()
  (Get-Content (Join-Path $Root "bundle.lock")) | ForEach-Object {
    if ($_ -match '^openrappter\.windows-x86_64 ') { "openrappter.windows-x86_64 openrappter-windows-x64.zip $o" }
    elseif ($_ -match '^rar-keeper\.windows-x86_64 ') { "rar-keeper.windows-x86_64 rar-keeper-x86_64-pc-windows-msvc.zip $k" }
    else { $_ } } | Set-Content "$dir\bundle.lock"
}
function Install($base, $flag) {
  $ErrorActionPreference = "Continue"
  $env:OPENRAPPTER_BUNDLE_BASE = $base; $env:OPENRAPPTER_BUNDLE = $flag
  $o = & (Get-Process -Id $PID).Path -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Root "install.ps1") 2>&1 | Out-String
  return @{ code = $LASTEXITCODE; out = $o }
}
$env:USERPROFILE = Join-Path $Out "home"; $env:HOME = $env:USERPROFILE; $env:LOCALAPPDATA = Join-Path $Out "home\AppData\Local"
$env:OPENRAPPTER_BIN_DIR = Join-Path $Out "home\bin"; $env:OPENRAPPTER_NO_HATCH = "1"; $env:OPENRAPPTER_TEST = "1"
New-Item -ItemType Directory -Force $env:USERPROFILE | Out-Null
$exe = Join-Path $env:OPENRAPPTER_BIN_DIR "openrappter.exe"

Bundle "$Out\n" $Bin
$r = Install "$Out\n" ""
Check "flag: unreleased bundle refuses without OPENRAPPTER_BUNDLE=1" { $r.code -eq 2 -and -not (Test-Path $exe) }
Copy-Item -Recurse "$Out\n" "$Out\bad"; Add-Content "$Out\bad\openrappter-windows-x64.zip" "x"
$r = Install "$Out\bad" "1"
Check "a checksum mismatch installs nothing" { $r.code -ne 0 -and -not (Test-Path $exe) }
Copy-Item -Recurse "$Out\n" "$Out\badkeeper"; Add-Content "$Out\badkeeper\rar-keeper-x86_64-pc-windows-msvc.zip" "x"
$r = Install "$Out\badkeeper" "1"
Check "a keeper checksum mismatch installs nothing" { $r.code -ne 0 -and -not (Test-Path $exe) }
Bundle "$Out\previous" $stub
$r = Install "$Out\previous" "1"
Check "clean fixture install ends with the saying" { $r.code -eq 0 -and $r.out -match "Your AI lives on\." }
$env:FAIL_SETUP = "1"
$r = Install "$Out\n" "1"
Check "keeper setup failure is not reported as ready" { $r.code -eq 1 -and $r.out -match "keeper setup failed" -and $r.out -notmatch "rappter is ready" }
Remove-Item Env:FAIL_SETUP
Check "the app runs" { & $exe --version | Out-Null; $LASTEXITCODE -eq 0 }
New-Item -ItemType Directory -Force "$env:USERPROFILE\.openrappter" | Out-Null; Set-Content "$env:USERPROFILE\.openrappter\mine.json" '{"said":"keep me"}'
$r = Install "$Out\previous" "1"
Check "upgrade keeps the person's things and the old app" { $r.code -eq 0 -and (Get-Content "$env:USERPROFILE\.openrappter\mine.json") -match "keep me" -and @(Get-ChildItem "$env:USERPROFILE\.openrappter\backups" -Filter "openrappter-*.exe").Count -ge 1 }
$before = (Get-FileHash $exe).Hash
Set-Content -Encoding ASCII $source 'fn main() { std::process::exit(1); }'
$broken = Join-Path $Out "broken.exe"
rustc $source -o $broken
if ($LASTEXITCODE -ne 0) { throw "Unable to build rollback fixture" }
Bundle "$Out\broken" $broken
$r = Install "$Out\broken" "1"
Check "broken update restores exact previous program" { $r.code -eq 1 -and $r.out -match "previous one back" -and (Get-FileHash $exe).Hash -eq $before }
"$($script:pass) passed, $($script:fail) failed"
if ($script:fail -ne 0) { exit 1 }
