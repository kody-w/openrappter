param([Parameter(Mandatory)][string]$ProfileDir)
$ErrorActionPreference = 'Stop'
$env:USERPROFILE = $ProfileDir
$env:OPENRAPPTER_HOME = $null
$env:OPENRAPPTER_INSTALL_METHOD = $null
$installer = Join-Path $PSScriptRoot '../../install.ps1'

. $installer -DryRun -NoCopilot -NoOnboard
if ($Method -ne 'git' -or (Test-Path $HOME_DIR)) { throw 'Dry run must default to git and create nothing' }

function npm {}
function openrappter { 'test' }
function Invoke-Npm {
    $calls.Add("$args")
    $global:LASTEXITCODE = 0
    if ("$args" -eq '--version') { '10' }
    if ("$args" -eq 'ls -g openrappter' -and -not $installed) { $global:LASTEXITCODE = 1 }
}
function Install-ViaGit { $calls.Add('git') }
function Install-ViaNpm { $calls.Add('npm') }
function Check-Plan([bool]$installed, [string]$expected) {
    $calls = [Collections.Generic.List[string]]::new()
    Main
    if (($calls -join ',') -ne $expected) { throw "Unexpected install commands: $calls" }
}
Check-Plan $true ''
$DryRun = $false
Check-Plan $true '--version,ls -g openrappter,uninstall -g openrappter,git'
Check-Plan $false '--version,ls -g openrappter,git'
$Method = 'npm'
Check-Plan $true '--version,ls -g openrappter,npm'
. $installer -DryRun -Method npm
if ($Method -ne 'npm') { throw '-Method npm ignored' }
$env:OPENRAPPTER_INSTALL_METHOD = 'npm'
. $installer -DryRun
if ($Method -ne 'npm') { throw 'Environment override ignored' }

$plan = @(
    'Install OpenRappter (git)'
    'raptr lan on --remote'
    'raptr gateway autostart on'
    'raptr gateway start'
    'raptr join'
    'Install Brainstem'
    'raptr login --remote --if-needed --share-brainstem'
) -join "`n"
$script = [scriptblock]::Create((Get-Content -Raw $installer))
if (((& $script -DryRun -Join) -join "`n") -ne $plan) { throw 'Incorrect discovery join steps' }
$explicit = $plan.Replace('raptr join', 'raptr join 192.168.1.20:19000')
if (((& $script -Join -JoinHost 192.168.1.20:19000 -DryRun) -join "`n") -ne $explicit) {
    throw 'Incorrect explicit host join steps'
}

function Setup-CopilotSdk { throw 'Interactive setup during -Join' }
function Invoke-CopilotDeviceLogin { throw 'Interactive device login during -Join' }
function Install-JoinBrainstem { $calls.Add('brainstem') }
function Get-NodeVersion { 22 }
function Get-ExistingInstall { 'none' }
function Install-ViaGit {}
function node { $calls.Add("$($args[1..($args.Length - 1)])"); $global:LASTEXITCODE = 0 }
$calls = [Collections.Generic.List[string]]::new()
$DryRun = $false
$Join = $true
Main
if (($calls -join ',') -ne 'lan on --remote,gateway autostart on,gateway start,join,brainstem,login --remote --if-needed --share-brainstem') {
    throw "Unexpected join commands: $calls"
}

$names = Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid())
$null = New-Item -ItemType Directory $names
'theirs' | Set-Content (Join-Path $names 'airaptr.cmd')
Add-OtherNames $names; Add-OtherNames $names
$made = @('raptr', 'airaptr') | ForEach-Object { (Get-Content (Join-Path $names "$_.cmd")) -join '|' }
Remove-Item -Recurse $names
if (($made -join ',') -ne '@"%~dp0openrappter.cmd" %*,theirs') { throw "Unexpected names: $made" }
