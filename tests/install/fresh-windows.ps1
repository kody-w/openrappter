# Install OpenRappter for real on a Windows machine that never had it, the way the website says, and use it from a new window.
#   powershell -File tests/install/fresh-windows.ps1 [-WithoutNode]
# Only on a machine that can be thrown away (GitHub's): it writes to the account's PATH and to its Startup folder.
param([switch]$WithoutNode)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true') { throw 'Only on a machine that can be thrown away.' }
$root = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$mine = Join-Path $env:USERPROFILE '.openrappter'
function Check([bool]$ok, [string]$what) { if (-not $ok) { throw "FAIL: $what" }; Write-Host "ok: $what" }
Check (-not (Test-Path $mine)) 'this account never had OpenRappter'

if ($WithoutNode) {
    # Without Node.js, winget and Chocolatey: what somebody has who never wrote a program.
    $hidden = 'node.exe', 'winget.exe', 'choco.exe'
    $env:Path = (($env:Path -split ';') | Where-Object { $d = $_; $d -and -not ($hidden | Where-Object { Test-Path (Join-Path $d $_) }) }) -join ';'
    foreach ($name in 'node', 'winget', 'choco') { Check (-not (Get-Command $name -ErrorAction SilentlyContinue)) "$name is not there" }
}

# A person's computer does not say that it is a build machine. With that the build leaves the page out (typescript/scripts/build-page.mjs).
Remove-Item Env:CI -ErrorAction SilentlyContinue

# In a window of its own, as `irm ... | iex` runs it: no parameters, and Windows' own PowerShell.
$env:OPENRAPPTER_NO_PROMPT = 'true'
powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-Content -Raw -Encoding UTF8 '$root\install.ps1' | iex"
Check ($LASTEXITCODE -eq 0) 'the installer ends well'
Remove-Item Env:OPENRAPPTER_NO_PROMPT

# A new window has only the PATH that is saved.
$env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
if ($WithoutNode) {
    $env:Path = (($env:Path -split ';') | Where-Object { $_ -and ($_ -like "$env:LOCALAPPDATA\*" -or -not (Test-Path (Join-Path $_ 'node.exe'))) }) -join ';'
    Check ((Get-Command node).Source -like "$env:LOCALAPPDATA\OpenRappter\*") 'a new window finds the Node.js that the installer brought'
}
$ErrorActionPreference = 'Continue' # From here on a program may write to stderr; its exit code counts.
$version = "$(cmd /c 'openrappter --version 2>nul')"
Check ($version -match '\d+\.\d+\.\d+') "a new window knows openrappter: $version"
cmd /c 'openrappter gateway start 2>&1' | Out-Host
$said = $null
for ($i = 0; $i -lt 60 -and $said -notmatch 'OpenRappter runs: '; $i++) { Start-Sleep -Seconds 1; $said = (cmd /c 'openrappter gateway status 2>&1') -join "`n" }
Write-Host $said
Check ($said -match 'OpenRappter runs: ') 'it runs'
Check ($said -match 'Starts with the computer: yes') 'it starts with the computer'
cmd /c 'openrappter status 2>&1' | Out-Host
Check ($LASTEXITCODE -eq 0) 'openrappter status ends well'
$page = Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:18790/' -TimeoutSec 20
Check ($page.StatusCode -eq 200 -and $page.Content -match '<html') 'the page opens'
cmd /c 'openrappter tools list --json 2>nul' | Out-File (Join-Path $env:RUNNER_TEMP 'tools.json') -Encoding UTF8
$list = Get-Content -Raw (Join-Path $env:RUNNER_TEMP 'tools.json')
$tools = $list | ConvertFrom-Json # Kept first: Windows' own PowerShell hands a list on as one thing, so counted at once it is 1.
Check (@($tools).Count -gt 5) "its tools answer without a model: $(@($tools).Count) tools in $("$list".Length) letters"
cmd /c 'openrappter gateway stop 2>&1' | Out-Host
$said = (cmd /c 'openrappter gateway status 2>&1') -join "`n"
Check ($said -match 'does not run') 'it stops when told'
Write-Host 'PASS: installed on a fresh Windows machine and used from a new window'
exit 0 # Otherwise the last program's code counts: status says with its own that nothing runs.
