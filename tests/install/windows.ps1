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
    'Install Brainstem'
    'openrappter login --remote --if-needed'
    'openrappter lan on --remote'
    'openrappter gateway autostart on'
    'openrappter gateway start'
    'openrappter join'
) -join "`n"
$script = [scriptblock]::Create((Get-Content -Raw $installer))
if (((& $script -DryRun -Join) -join "`n") -ne $plan) { throw 'Incorrect discovery join steps' }
if (((& $script -Join -JoinHost 192.168.1.20:19000 -DryRun) -join "`n") -ne "$plan 192.168.1.20:19000") {
    throw 'Incorrect explicit host join steps'
}
