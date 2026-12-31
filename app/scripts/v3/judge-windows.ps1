# Judge v3, Windows: the real install on a clean machine. Unpacks the release zip the way a person does and runs the
# first five minutes against that program. Every step is PASS, FAIL or SKIP (needs a person); SKIP never counts as
# a pass. Writes v3-windows.json; exits 1 on any FAIL. Run it only on a machine you can spare (CI).
#   powershell -File scripts/v3/judge-windows.ps1 -Zip openrappter-windows-x64.zip
param([Parameter(Mandatory = $true)][string]$Zip)
$ErrorActionPreference = "Continue"
$Port = 18790
$script:rows = @(); $script:pass = 0; $script:fail = 0; $script:skip = 0
function Step($name, $result, $detail = "") {
    switch ($result) { "PASS" { $script:pass++ } "FAIL" { $script:fail++ } "SKIP" { $script:skip++ } }
    Write-Output "$result $name$(if ($detail) { " :: $detail" })"
    $script:rows += [pscustomobject]@{ step = $name; result = $result; detail = "$detail" }
}
function Health { try { (Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 "http://127.0.0.1:$Port/health").Content } catch { $null } }
function WaitHealth($seconds) { $end = (Get-Date).AddSeconds($seconds); while ((Get-Date) -lt $end) { $h = Health; if ($h) { return $h }; Start-Sleep 5 }; return $null }
function Run($argsList) { & $Exe @argsList 2>&1 | Out-String }

$Home2 = $env:USERPROFILE
if (Test-Path (Join-Path $Home2 ".openrappter")) { Step "fresh account" "FAIL" "~/.openrappter is already here" } else { Step "fresh account" "PASS" }

# 1. Unpack the release zip.
$Dir = Join-Path $env:LOCALAPPDATA "OpenRappter"
New-Item -ItemType Directory -Force $Dir | Out-Null
try { Expand-Archive -Force $Zip $Dir; Step "unpacks from the zip" "PASS" } catch { Step "unpacks from the zip" "FAIL" "$_" }
$Exe = Join-Path $Dir "openrappter.exe"
$v = Run @("--version"); if ($v -like "openrappter*") { Step "the unpacked program runs" "PASS" $v.Trim() } else { Step "the unpacked program runs" "FAIL" $v }

# 2. First launch with no Brainstem: it starts its own, from the launcher beside it.
Start-Process $Exe
$h = WaitHealth 1500
if ($h) { Step "first launch starts its own Brainstem" "PASS" $h.Substring(0, [Math]::Min(120, $h.Length)) } else { Step "first launch starts its own Brainstem" "FAIL" "nothing answered on :$Port within 25 minutes" }

# 3. Sign-in: a real GitHub device code.
try {
    $c = Invoke-RestMethod -Method Post -TimeoutSec 30 -ContentType "application/json" -Body "{}" "http://127.0.0.1:$Port/login"
    if ($c.user_code -match "-" -and $c.verification_uri -eq "https://github.com/login/device") { Step "sign-in gives a real GitHub code" "PASS" "$($c.user_code)" } else { Step "sign-in gives a real GitHub code" "FAIL" ($c | ConvertTo-Json -Compress) }
} catch { Step "sign-in gives a real GitHub code" "FAIL" "$_" }
Step "sign-in approved on GitHub" "SKIP" "needs a person to approve the code"

# 4. The estate on a clean machine.
$e = Run @("--estate"); if ($e -like "*No other Brainstem*") { Step "estate: none found, said plainly" "PASS" } else { Step "estate: none found, said plainly" "FAIL" $e }

# 5. Feed me, and its first-win ability.
Run @("--say", "feed me") | Out-Null
if (Get-ChildItem (Join-Path $Home2 ".openrappter\needs") -Filter "feed-me*" -ErrorAction SilentlyContinue) { Step "Feed me card" "PASS" } else { Step "Feed me card" "FAIL" "no card" }
$t = Run @("--say", "what fills my disk"); if ($t.Trim() -and $t -notlike "*I don't know*") { Step "Try one now gives a real answer" "PASS" $t.Substring(0, [Math]::Min(120, $t.Length)) } else { Step "Try one now gives a real answer" "FAIL" $t }

# 6. --add reaches its own Brainstem; --skills lists each once.
$A = Join-Path $env:TEMP "clock_agent.py"
Set-Content -Encoding UTF8 $A @"
from agents.basic_agent import BasicAgent

class ClockAgent(BasicAgent):
    def __init__(self):
        self.name = "Clock"
        self.metadata = {"name": "Clock", "description": "The time.", "parameters": {"type": "object", "properties": {}}}
        super().__init__(name=self.name, metadata=self.metadata)

    def perform(self, **kwargs):
        return "noon"
"@
$a = Run @("--add", $A); $K = Join-Path $Home2 ".openrappter\kernel\src\rapp_brainstem\agents"
if ($a -like "*ask me for it in chat*" -and (Test-Path (Join-Path $K "Skills I learned\clock_agent.py"))) { Step "--add reaches its Brainstem" "PASS" } else { Step "--add reaches its Brainstem" "FAIL" $a }
$l = Run @("--skills"); $names = ($l -split "`n" | Select-Object -Skip 1 | ForEach-Object { ($_.Trim() -split "\s+")[0] } | Where-Object { $_ })
if ($l -like "*abilit*" -and (($names | Group-Object | Where-Object Count -gt 1).Count -eq 0)) { Step "--skills lists each ability once" "PASS" } else { Step "--skills lists each ability once" "FAIL" $l }

# 7. Another AI tool's skills come in.
$S = Join-Path $Home2 ".claude\skills\tidy-notes"; New-Item -ItemType Directory -Force $S | Out-Null
Set-Content -Encoding UTF8 (Join-Path $S "SKILL.md") "---`nname: tidy-notes`ndescription: Tidy my notes.`n---`n`nSort by date.`n"
$ti = Run @("--take-in"); if ($ti -like "*Took in tidy-notes*") { Step "--take-in" "PASS" } else { Step "--take-in" "FAIL" $ti }

# 8. Something's wrong: nothing private in the report.
Run @("--report") | Out-Null
$rf = Get-ChildItem (Join-Path $Home2 ".openrappter\reports") -Filter "*.md" -ErrorAction SilentlyContinue | Select-Object -First 1
if ($rf -and -not (Select-String -Quiet -SimpleMatch -Path $rf.FullName -Pattern $env:USERNAME)) { Step "report has nothing private" "PASS" } else { Step "report has nothing private" "FAIL" "$rf" }

# 9. From a terminal: on Windows it says to use the full name.
$cl = Run @("--cli"); if ($cl -like "*full name*") { Step "--cli says how on Windows" "PASS" } else { Step "--cli says how on Windows" "FAIL" $cl }

# 10. A kernel restart cleans a leftover setup.
$KH = Join-Path $Home2 ".openrappter\kernel"
$Sha = (Get-Content (Join-Path $Dir "kernel\kernel.json") -Raw | ConvertFrom-Json).sha
$Left = Join-Path $KH "env-$Sha-incomplete-99999"; New-Item -ItemType Directory -Force $Left | Out-Null
$Old = Join-Path $KH "environments\build.LEFTOVER"; New-Item -ItemType Directory -Force $Old | Out-Null
(Get-Item $Old).LastWriteTime = (Get-Date).AddDays(-2)
$owner = (Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue | Select-Object -First 1).OwningProcess
if ($owner) { Stop-Process -Id $owner -Force }
Start-Sleep 5
if (WaitHealth 1200) { Step "the kernel comes back after a restart" "PASS" } else { Step "the kernel comes back after a restart" "FAIL" "nothing answered within 20 minutes" }
if (-not (Test-Path $Left) -and -not (Test-Path $Old)) { Step "a restart cleans setup leftovers" "PASS" } else { Step "a restart cleans setup leftovers" "FAIL" "still there" }

Get-Process openrappter -ErrorAction SilentlyContinue | Stop-Process -Force
$total = $script:pass + $script:fail
# When the mind never came up, show why: the end of its own log (nothing private is written there).
$KLog = Join-Path $env:USERPROFILE ".openrappter\kernel\logs\kernel.log"
if ($script:fail -gt 0 -and (Test-Path $KLog)) { Write-Output "--- end of kernel.log"; Get-Content $KLog -Tail 40 | ForEach-Object { Write-Output "  $_" } }
elseif ($script:fail -gt 0) { Write-Output "--- no kernel.log: the kernel was never started" }
Write-Output "SCORE $($script:pass)/$total ($($script:skip) skipped: need a person)"
@{ judge = "v3"; system = "windows"; steps = $script:rows } | ConvertTo-Json -Depth 4 | Set-Content -Encoding UTF8 "v3-windows.json"
if ($script:fail -gt 0) { exit 1 }
