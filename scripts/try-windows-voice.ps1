# try-windows-voice.ps1 <openrappter.exe> [folder for pictures]: on a Windows computer nobody sits at (GitHub's), in an empty
# home: Ctrl, Alt and Space are really held down, a recording of "What time is it?" stands in for the microphone, the answer
# has to come, and holding the keys again in the middle of a long answer has to stop it and be heard. No sound is made (OPENRAPPTER_NO_SIDE_EFFECTS).
param([Parameter(Mandatory)][string]$App, [string]$Shots = "")
$ErrorActionPreference = 'Stop'
$at = Join-Path ([IO.Path]::GetTempPath()) ("hear-" + [Guid]::NewGuid()); New-Item -ItemType Directory $at | Out-Null
Add-Type -AssemblyName System.Speech, System.Drawing, System.Windows.Forms
function Asks($words) { $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.SetOutputToWaveFile("$at\ask.wav"); $s.Speak($words); $s.Dispose() }
Asks 'What time is it?'
Add-Type -Name Keys -Namespace Try -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, uint f, UIntPtr e);'
function Hold([bool]$down) { foreach ($k in $(if ($down) { 0x11, 0x12, 0x20 } else { 0x20, 0x12, 0x11 })) { [Try.Keys]::keybd_event($k, 0, $(if ($down) { 0 } else { 2 }), [UIntPtr]::Zero) } }
function Shot($name) { if ($Shots) { New-Item -ItemType Directory -Force $Shots | Out-Null; $b = [Windows.Forms.Screen]::PrimaryScreen.Bounds; $p = New-Object Drawing.Bitmap $b.Width, $b.Height; $g = [Drawing.Graphics]::FromImage($p); $g.CopyFromScreen(0, 0, 0, 0, $p.Size); $p.Save("$Shots\$name.png"); $g.Dispose(); $p.Dispose() } }
function Said { if (Test-Path "$at\out.txt") { $f = [IO.File]::Open("$at\out.txt", 'Open', 'Read', 'ReadWrite'); $r = New-Object IO.StreamReader $f; $t = $r.ReadToEnd(); $r.Dispose(); $t } else { '' } }
# Waits until the card says something that fits, after the first $from letters.
function Until($fits, $secs, $from = 0) { $end = (Get-Date).AddSeconds($secs); while ((Get-Date) -lt $end) { $t = Said; if ($t.Length -gt $from -and $t.Substring($from) -match $fits) { return $true }; Start-Sleep -Milliseconds 60 }; return $false }
foreach ($e in @{ USERPROFILE = $at; HOME = $at; OPENRAPPTER_HEAR_FILE = "$at\ask.wav"; OPENRAPPTER_SAY_CARD = '1'; OPENRAPPTER_NO_SIDE_EFFECTS = '1'; OPENRAPPTER_LAN_ALONE = '1' }.GetEnumerator()) { Set-Item "env:$($e.Key)" $e.Value }
$p = Start-Process $App -PassThru -RedirectStandardOutput "$at\out.txt" -RedirectStandardError "$at\err.txt"
$bad = @()
try {
  Start-Sleep 25   # the helper that hears is ready, and the first look for a mind is over
  $from = (Said).Length; Hold $true
  if (-not (Until 'card: Listening' 10 $from)) { $bad += 'it does not listen while the keys are held' }
  Start-Sleep 3; Shot listening; Hold $false
  if (-not (Until "card: Speaking: It.s \d" 40 $from)) { $bad += 'no answer with the time' }
  Shot answer; Start-Sleep 5
  # Something with a long answer, and the keys again in the middle of it: it is quiet at once, and hears the next thing.
  Asks 'What can you do?'; $from = (Said).Length; Hold $true; [void](Until 'card: Listening' 10 $from); Start-Sleep 3; Hold $false
  if (Until 'card: Speaking' 40 $from) {
    Asks 'What time is it?'; Start-Sleep -Milliseconds 700; $from = (Said).Length; $since = Get-Date; Hold $true
    if (-not (Until 'card: Listening' 4 $from)) { $bad += 'it goes on speaking while the keys are held' }
    Write-Host ("cut off and listening again after {0:n1} s" -f ((Get-Date) - $since).TotalSeconds)
    if ((Said).Substring($from) -match 'card: Idle') { $bad += 'it had finished by itself, so nothing was cut off' }
    Start-Sleep 3; Hold $false
    if (-not (Until "card: Speaking: It.s \d" 40 $from)) { $bad += 'no answer after it was cut off' }
  } else { $bad += 'it did not speak' }
  Shot after
} finally {
  Hold $false; if (-not $p.HasExited) { Stop-Process -Id $p.Id -Force }; Start-Sleep 1
  Write-Host (Said); if (Test-Path "$at\err.txt") { Write-Host '--- err'; Get-Content "$at\err.txt" -Tail 20 }
}
if ($bad) { $bad | ForEach-Object { Write-Host "NO: $_" }; exit 1 }
Write-Host 'works: hold the keys, ask for the time, hear it, cut it off'
