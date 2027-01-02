#Requires -Version 5.1
<#
.SYNOPSIS
    OpenRappter One-Click Installer for Windows
.DESCRIPTION
    Installs OpenRappter (local-first AI agent framework) on Windows.
    Handles Node.js detection/install, npm global install, Copilot auth,
    gateway brainstem startup, and home directory setup.

    INSTALL (run directly in PowerShell — do NOT wrap in powershell -c):
      irm https://kody-w.github.io/openrappter/install.ps1 | iex

    If execution policy blocks it:
      Set-ExecutionPolicy Bypass -Scope Process -Force; irm https://kody-w.github.io/openrappter/install.ps1 | iex

    From Command Prompt (cmd.exe):
      powershell -ExecutionPolicy Bypass -NoProfile -Command "iex (irm 'https://kody-w.github.io/openrappter/install.ps1')"

.PARAMETER Method
    Install method: "git" (default) or "npm"
.PARAMETER NoPrompt
    Non-interactive mode for CI/automation
.PARAMETER NoCopilot
    Skip Copilot GitHub token setup
.PARAMETER NoOnboard
    Skip the onboard wizard after install
.PARAMETER DryRun
    Show what would happen without making changes
.PARAMETER Verbose
    Enable verbose output
.PARAMETER Version
    Pin a specific npm version (e.g., "1.9.3")
.EXAMPLE
    irm https://kody-w.github.io/openrappter/install.ps1 | iex
.EXAMPLE
    .\install.ps1 -Method npm -NoCopilot
.EXAMPLE
    .\install.ps1 -DryRun
#>
[CmdletBinding()]
param(
    [ValidateSet("npm", "git")]
    [string]$Method = "git",

    [string]$InstallDir = "",

    [switch]$NoPrompt,
    [switch]$NoCopilot,
    [switch]$NoOnboard,
    [switch]$Join,
    [switch]$Force,
    [string]$JoinHost = "",
    [switch]$DryRun,
    [switch]$VerboseOutput,

    [string]$Version = ""
)

# ── Strict mode ──────────────────────────────────────────────────────────────
$ErrorActionPreference = "Stop"

# Helper: run npm commands safely (npm.ps1 wrapper breaks under StrictMode)
function Invoke-Npm {
    param([Parameter(ValueFromRemainingArguments)][string[]]$Args_)
    $npmExe = Join-Path (Split-Path (Get-Command node).Source) "npm.cmd"
    if (-not (Test-Path $npmExe)) { $npmExe = "npm.cmd" }
    # Merge stderr and filter out ErrorRecords so warnings don't become exceptions
    $output = & $npmExe @Args_ 2>&1
    foreach ($line in $output) {
        if ($line -is [System.Management.Automation.ErrorRecord]) {
            # Emit as plain string (npm warnings are not fatal)
            $line.ToString()
        } else {
            $line
        }
    }
}

# ── Constants ────────────────────────────────────────────────────────────────
# Use ASCII raptor — safe on all Windows terminals (cmd, PowerShell, ConHost, WT)
# Emoji (U+1F996) corrupts on legacy consoles and piped installs (irm | iex)
$EMOJI = ">=>"
$NAME           = "openrappter"
$NPM_PACKAGE    = "openrappter"
$REPO_URL       = "https://github.com/kody-w/openrappter.git"
$MIN_NODE       = 20
$HOME_DIR       = Join-Path $env:USERPROFILE ".openrappter"
$GATEWAY_PID    = Join-Path $HOME_DIR "gateway.pid"
$CLIENT_ID      = "Iv1.b507a08c87ecfe98"
$COPILOT_SCOPE  = "read:user"
$INSTALL_STAGE  = 0
$INSTALL_TOTAL  = 4

# ── Environment variable overrides ──────────────────────────────────────────
if ($env:OPENRAPPTER_INSTALL_METHOD -and -not $PSBoundParameters.ContainsKey("Method")) {
    $Method = $env:OPENRAPPTER_INSTALL_METHOD
}
if ($env:OPENRAPPTER_VERSION)        { $Version = $env:OPENRAPPTER_VERSION }
if ($env:OPENRAPPTER_HOME)           { $InstallDir = $env:OPENRAPPTER_HOME }
if ($env:OPENRAPPTER_NO_PROMPT -eq "true") { $NoPrompt = $true }
if ($Join) { $Method = "git"; $NoPrompt = $true }
if (-not $InstallDir) { $InstallDir = $HOME_DIR }
# One folder has one name here: with a "\" at the end, or named from where one stands, it is the same home.
$InstallDir = [IO.Path]::GetFullPath($ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($InstallDir))
if ($InstallDir.Length -gt 3) { $InstallDir = $InstallDir.TrimEnd('\', '/') }
$RequestedHome = $InstallDir
$PackPort = $null
# Git cannot clone over an existing npm user's settings.
if ($Method -eq "git" -and $InstallDir -eq $HOME_DIR -and (Test-Path $HOME_DIR) -and
    -not (Test-Path (Join-Path $HOME_DIR ".git")) -and -not (Test-Path (Join-Path $HOME_DIR "typescript\package.json")) -and
    (Get-ChildItem $HOME_DIR -Force | Select-Object -First 1)) {
    $InstallDir = Join-Path $HOME_DIR "source"
}

# ── Colors ───────────────────────────────────────────────────────────────────
function Write-Accent   { param([string]$Text) Write-Host $Text -ForegroundColor Green }
function Write-Info     { param([string]$Text) if (-not $compact) { Write-Host "  $Text" -ForegroundColor DarkGray } }
function Write-Success  { param([string]$Text) Write-Host "  [OK] $Text" -ForegroundColor Cyan }
function Write-Warn     { param([string]$Text) Write-Host "  [!] $Text" -ForegroundColor Yellow }
function Write-Err      { param([string]$Text) Write-Host "  [X] $Text" -ForegroundColor Red }
function Write-Kv       { param([string]$Key, [string]$Val) Write-Host ("  {0,-18} {1}" -f $Key, $Val) -ForegroundColor DarkGray }

function Write-Stage {
    param([string]$Label)
    if ($compact) { return }
    $script:INSTALL_STAGE++
    Write-Host ""
    Write-Host "  [$script:INSTALL_STAGE/$INSTALL_TOTAL] $Label" -ForegroundColor Green
    Write-Host ("  " + ("-" * 50)) -ForegroundColor DarkGray
}

# ── Taglines ─────────────────────────────────────────────────────────────────
$TAGLINES = @(
    "Your terminal just evolved -- type something and let the raptor handle the busywork."
    "Welcome to the command line: where agents compile and confidence segfaults."
    "Gateway online -- please keep hands, feet, and appendages inside the shell at all times."
    "I speak fluent PowerShell, mild sarcasm, and aggressive tab-completion energy."
    "One CLI to rule them all, and one more restart because you changed the port."
    "Your .env is showing; don't worry, I'll pretend I didn't see it."
    "Type the command with confidence -- nature will provide the stack trace if needed."
    "Hot reload for config, cold sweat for deploys."
    "Automation with claws: minimal fuss, maximal pinch."
    "Your task has been queued; your dignity has been deprecated."
    "AI agents powered by your existing GitHub Copilot subscription."
    "No extra API keys. No new accounts. No additional monthly bills."
    "Your data stays local. Your agents stay loyal."
    "Dual runtime. Single file agents. Zero API keys."
    "Who needs API keys when you have GitHub Copilot?"
    "The raptor has entered the chat. Your workflow will never be the same."
    "Local-first AI that actually remembers things. Revolutionary, we know."
    "npm install -g openrappter -- because you deserve nice things."
    "One command to install, zero commands to regret."
    "Your PATH is about to get a lot more interesting."
    "Build tools? I'll handle those. You just sit there and look productive."
    "I auto-detect your install method. I'm basically psychic, but for shells."
    "Windows native, baby. No WSL required."
    "PowerShell goes brrrr. Your agents go further."
)

function Get-Tagline {
    if ($env:OPENRAPPTER_TAGLINE_INDEX) {
        $idx = [int]$env:OPENRAPPTER_TAGLINE_INDEX % $TAGLINES.Count
        return $TAGLINES[$idx]
    }
    return $TAGLINES[(Get-Random -Maximum $TAGLINES.Count)]
}

# ── Banner ───────────────────────────────────────────────────────────────────
function Show-Banner {
    $tagline = Get-Tagline
    $title = "$EMOJI  OpenRappter Installer for Windows"
    Write-Host ""
    Write-Host ""
    Write-Host "    $title" -ForegroundColor Green
    Write-Host ("    " + ("-" * 44)) -ForegroundColor DarkGray
    Write-Host ""
    Write-Info $tagline
    Write-Host ""
}

# ── Prerequisite checks ─────────────────────────────────────────────────────

function Test-Admin {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = New-Object Security.Principal.WindowsPrincipal($identity)
    return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Get-NodeVersion {
    try {
        $ver = & node --version 2>$null
        if ($ver -match 'v(\d+)') {
            return [int]$Matches[1]
        }
    } catch {}
    return 0
}

# The official zip, for this person only: no administrator, no winget.
function Install-NodeZip {
    $arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'x64' }
    $version = 'v22.14.0'
    $name = "node-$version-win-$arch"
    $tools = Join-Path $env:LOCALAPPDATA 'OpenRappter\tools'
    New-Item -ItemType Directory -Force -Path $tools | Out-Null
    $zip = Join-Path $tools "$name.zip"
    $url = "https://nodejs.org/dist/$version"
    Invoke-WebRequest -UseBasicParsing -Uri "$url/$name.zip" -OutFile $zip
    $sums = Invoke-RestMethod -Uri "$url/SHASUMS256.txt"
    $hash = (Get-FileHash $zip -Algorithm SHA256).Hash
    if ($sums -notmatch "(?m)^$hash  $([regex]::Escape($name))\.zip\r?$") { throw "Node.js checksum mismatch" }
    Expand-Archive $zip -DestinationPath $tools -Force
    Remove-Item $zip
    $bin = Join-Path $tools $name
    $env:Path = "$bin;$env:Path"
    $userPath = [Environment]::GetEnvironmentVariable("Path", "User")
    if ($userPath -notlike "*$bin*") { [Environment]::SetEnvironmentVariable("Path", "$bin;$userPath", "User") }
    if ((Get-NodeVersion) -lt $MIN_NODE) { throw "Install Node.js 20 or newer" }
}

function Install-NodeJs {
    Write-Info "Node.js >= $MIN_NODE required but not found."

    # The machine-wide MSI can stop on UAC, and nobody may sit there.
    if ($Join -or $NoPrompt) { Install-NodeZip; return }

    # Try winget first (built into Windows 11 and recent Windows 10)
    $hasWinget = $null -ne (Get-Command winget -ErrorAction SilentlyContinue)
    if ($hasWinget) {
        Write-Info "Installing Node.js via winget..."
        if (-not $DryRun) {
            & winget install --id OpenJS.NodeJS.LTS --accept-source-agreements --accept-package-agreements --silent 2>$null
            # Refresh PATH so node is available in this session
            $machinePath = [Environment]::GetEnvironmentVariable("Path", "Machine")
            $userPath    = [Environment]::GetEnvironmentVariable("Path", "User")
            $env:Path    = "$machinePath;$userPath"
        }
        $nodeVer = Get-NodeVersion
        if ($nodeVer -ge $MIN_NODE) {
            Write-Success "Node.js v$nodeVer installed via winget"
            return
        }
    }

    # Try chocolatey
    $hasChoco = $null -ne (Get-Command choco -ErrorAction SilentlyContinue)
    if ($hasChoco) {
        Write-Info "Installing Node.js via Chocolatey..."
        if (-not $DryRun) {
            & choco install nodejs-lts -y 2>$null
            $machinePath = [Environment]::GetEnvironmentVariable("Path", "Machine")
            $userPath    = [Environment]::GetEnvironmentVariable("Path", "User")
            $env:Path    = "$machinePath;$userPath"
        }
        $nodeVer = Get-NodeVersion
        if ($nodeVer -ge $MIN_NODE) {
            Write-Success "Node.js v$nodeVer installed via Chocolatey"
            return
        }
    }

    if ($DryRun) { Write-Info "[dry-run] Would download Node.js from nodejs.org"; return }
    try {
        Write-Info "Downloading Node.js from nodejs.org..."
        Install-NodeZip
        Write-Success "Node.js v$(Get-NodeVersion) installed for you only"
        return
    } catch { Write-Warn "$_" }
    Write-Err "Could not install Node.js automatically."
    Write-Err "Please install Node.js >= $MIN_NODE from https://nodejs.org and re-run this script."
    throw "Node.js not found"
}

function Test-GitAvailable {
    return $null -ne (Get-Command git -ErrorAction SilentlyContinue)
}

function Install-Git {
    if ($Join) {
        & winget install --id Git.Git --scope user --accept-source-agreements --accept-package-agreements --silent
        $env:Path += ";" + [Environment]::GetEnvironmentVariable("Path", "User")
        if (-not (Test-GitAvailable)) { throw "Install Git for the current user" }
        return
    }
    $hasWinget = $null -ne (Get-Command winget -ErrorAction SilentlyContinue)
    if ($hasWinget) {
        Write-Info "Installing Git via winget..."
        if (-not $DryRun) {
            & winget install --id Git.Git --accept-source-agreements --accept-package-agreements --silent 2>$null
            $machinePath = [Environment]::GetEnvironmentVariable("Path", "Machine")
            $userPath    = [Environment]::GetEnvironmentVariable("Path", "User")
            $env:Path    = "$machinePath;$userPath"
        }
        if (Test-GitAvailable) {
            Write-Success "Git installed via winget"
            return
        }
    }

    $hasChoco = $null -ne (Get-Command choco -ErrorAction SilentlyContinue)
    if ($hasChoco) {
        Write-Info "Installing Git via Chocolatey..."
        if (-not $DryRun) {
            & choco install git -y 2>$null
            $machinePath = [Environment]::GetEnvironmentVariable("Path", "Machine")
            $userPath    = [Environment]::GetEnvironmentVariable("Path", "User")
            $env:Path    = "$machinePath;$userPath"
        }
        if (Test-GitAvailable) {
            Write-Success "Git installed via Chocolatey"
            return
        }
    }

    Write-Err "Could not install Git automatically."
    Write-Err "Please install Git from https://git-scm.com and re-run this script."
    throw "Git not found"
}

# ── Existing install detection ───────────────────────────────────────────────

function Get-ExistingInstall {
    # Check npm global
    Invoke-Npm ls -g openrappter | Out-Null
    if ($LASTEXITCODE -eq 0) { return "npm" }

    # Check git clone
    $gitDir = Join-Path $InstallDir ".git"
    if (Test-Path $gitDir) { return "git" }

    return "none"
}

# ── npm install ──────────────────────────────────────────────────────────────

function Install-ViaNpm {
    $pkg = $NPM_PACKAGE
    if ($Version) {
        $pkg = "${NPM_PACKAGE}@${Version}"
    } elseif ($env:OPENRAPPTER_BETA -eq "1") {
        $pkg = "${NPM_PACKAGE}@beta"
    }

    # The app only brings what is missing. One that npm put here already stays as it is, whatever its version.
    if ($env:OPENRAPPTER_ONLY_IF_MISSING -eq "1") {
        $there = Join-Path "$(Invoke-Npm config get prefix)".Trim() "openrappter.cmd"
        if (Test-Path $there) {
            Write-Success "openrappter binary found at $there"
            return
        }
    }

    Write-Info "Running: npm install -g $pkg"
    if ($DryRun) {
        Write-Info "[dry-run] Would run: npm install -g $pkg"
        return
    }

    # Set SHARP_IGNORE_GLOBAL_LIBVIPS to prevent native module download issues
    $env:SHARP_IGNORE_GLOBAL_LIBVIPS = "1"

    $prevEAP = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        Invoke-Npm install -g $pkg | ForEach-Object { Write-Info "$_" }
        if ($LASTEXITCODE -ne 0) { throw "npm install failed with exit code $LASTEXITCODE" }
    } catch {
        Write-Warn "npm install failed. Retrying..."
        Invoke-Npm install -g $pkg --omit=optional | ForEach-Object { Write-Info "$_" }
        if ($LASTEXITCODE -ne 0) {
            throw "npm install failed after retry"
        }
    } finally {
        $ErrorActionPreference = $prevEAP
    }

    Write-Success "npm install succeeded"

    # Verify
    $bin = Get-Command openrappter -ErrorAction SilentlyContinue
    if ($bin) {
        Write-Success "openrappter binary found at $($bin.Source)"
    } else {
        Write-Warn "openrappter not found on PATH after install. You may need to restart your terminal."
    }
}

# ── git install ──────────────────────────────────────────────────────────────

function Invoke-InstallUpdate($Directory, $Mode) {
    $update = @'
// Embedded verbatim in both standalone installers. Node is already bootstrapped.
const fs = require('node:fs');
const { join, resolve } = require('node:path');
const { execFileSync } = require('node:child_process');
const dir = resolve(process.argv[2]);
const url = process.argv[3];
const flags = process.argv.slice(3);
const option = name => flags.includes(name) ? flags[flags.indexOf(name) + 1] : undefined;
const home = resolve(process.env.OPENRAPPTER_HOME || join(require('node:os').homedir(), '.openrappter'));
const root = dir === join(home, 'source') ? home : dir;
const stat = p => fs.lstatSync(p, { throwIfNoEntry: false });
// A checkout kept outside the home (a release folder) is still governed by the home's leases and cards.
for (const leases of [...new Set([join(root, 'leases'), join(home, 'leases')])]) {
  if (!stat(dir)?.isDirectory() || !stat(leases)?.isDirectory()) continue;
  for (const thing of ['install', 'gateway']) {
    const file = join(leases, `${thing}.json`);
    if (!stat(file)?.isFile()) continue;
    const l = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (l.until <= Date.now() || (option('--holder') && l.who === option('--holder'))) continue;
    const decision = flags.includes('--force') ? 'forced' : 'refused';
    const action = flags.includes('--check-leases') ? 'install preflight' : 'install update';
    fs.appendFileSync(join(leases, 'journal.jsonl'), JSON.stringify({ ...l, at: Date.now(), action, decision }) + '\n', { mode: 0o600 });
    if (decision === 'refused') {
      console.error(`${thing} held by ${l.who} until ${new Date(l.until).toISOString()}${l.why ? `: ${l.why}` : ''}`);
      process.exit(75);
    }
  }
}
const tilde = p => p.replace(/^~(?=\/|$)/, require('node:os').homedir());
const cardFolders = process.env.OPENRAPPTER_NEEDS_DIR ? [tilde(process.env.OPENRAPPTER_NEEDS_DIR)]
  : [...new Set([join(root, 'needs'), join(home, 'needs')])];
// A whole file without a numbered choice is somebody's note, not an answer (needs/index.ts). Any other file closes the card.
const closed = (needs, id) => {
  try {
    const a = JSON.parse(fs.readFileSync(join(needs, `${id}.answer.json`), 'utf8'));
    return a === null || (a.id === id && Number.isInteger(a.choice));
  } catch (e) { return e.code !== 'ENOENT'; }
};
for (const needs of cardFolders) {
  if (flags.includes('--force') || !stat(needs)?.isDirectory()) continue;
  for (const file of fs.readdirSync(needs)) {
    if (!/^[\w.-]{1,80}\.json$/.test(file) || file.endsWith('.answer.json')) continue;
    if (!stat(join(needs, file))?.isFile()) continue;
    let card;
    try { card = JSON.parse(fs.readFileSync(join(needs, file), 'utf8')); }
    catch (e) { if (e instanceof SyntaxError || e.code === 'ENOENT') continue; throw e; }
    if (card?.v !== 1 || card.gateway !== true || `${card.id}.json` !== file || !Number.isFinite(card.created) ||
        (card.expires != null && card.expires <= Date.now() / 1000) || closed(needs, card.id)) continue;
    // `raptr update` restarts the gateway, and these questions are resumed from files alone (lan/repos.ts).
    if (option('--to') !== undefined || option('--holder') !== undefined) {
      if (card.source === 'absorb' && /^(owner|repos)-[0-9a-f]{64}$/.test(card.id)) continue;
      if (card.source === 'doors' && /^door-[0-9a-f]{64}$/.test(card.id)) continue;
      if (typeof card.source === 'string' && card.source.startsWith('relay:') && card.expires == null &&
        /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(card.id)) continue;
    }
    console.error(`Gateway card ${card.id} open since ${new Date(card.created * 1000).toISOString()}`);
    process.exit(75);
  }
}
if (flags.includes('--check-leases')) process.exit(0);
const git = (args, env = {}, input) => execFileSync('git', ['--no-optional-locks', ...args], {
  cwd: dir, encoding: 'utf8', stdio: 'pipe', env: { ...process.env, ...env }, input,
}).trim();

function preserve(head, dirty) {
  let wip;
  if (dirty) {
    const tmp = fs.mkdtempSync(join(require('node:os').tmpdir(), 'openrappter-index-'));
    try {
      const env = { GIT_INDEX_FILE: join(tmp, 'index'), GIT_AUTHOR_NAME: 'OpenRappter',
        GIT_COMMITTER_NAME: 'OpenRappter', GIT_AUTHOR_EMAIL: 'local@invalid', GIT_COMMITTER_EMAIL: 'local@invalid',
        GIT_AUTHOR_DATE: '2000-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2000-01-01T00:00:00Z' };
      fs.copyFileSync(git(['rev-parse', '--path-format=absolute', '--git-path', 'index']), env.GIT_INDEX_FILE);
      const staged = git(['commit-tree', git(['write-tree'], env), '-p', head, '-m', 'Index'], env);
      git(['add', '-A', '--', '.'], env);
      wip = git(['commit-tree', git(['write-tree'], env), '-p', head, '-p', staged, '-m', 'Unsaved work'], env);
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  }
  const previous = git(['for-each-ref', '--format=%(objectname) %(refname)', 'refs/absorbed/local']).split('\n');
  const kept = previous.find(line => line.startsWith(`${wip || head} `) && line.endsWith('-wip') === !!wip);
  const ref = kept ? kept.split(' ')[1].replace(/-wip$/, '') : `refs/absorbed/local/${Date.now()}`;
  if (!kept) git(['update-ref', '--stdin'], {}, `create ${ref} ${head}\n` + (wip ? `create ${ref}-wip ${wip}\n` : ''));
  console.log(`kept your local changes as ${ref}${wip ? ` and ${ref}-wip` : ''}`);
}

if (!fs.existsSync(join(dir, '.git'))) {
  if (!url || fs.lstatSync(dir).isSymbolicLink()) throw new Error('Expected an installation directory');
  const fresh = fs.mkdtempSync(`${dir}.install-`);
  execFileSync('git', ['clone', '--quiet', '--', url, fresh]);
  const meta = join(fresh, '.git');
  const edits = git([`--git-dir=${meta}`, `--work-tree=${dir}`, 'diff', '--name-only', 'HEAD', '--']);
  if (!edits) {
    fs.renameSync(meta, join(dir, '.git'));
    fs.rmSync(fresh, { recursive: true, force: true });
    console.log(`Adopted ${dir} in place`);
  } else {
    const beside = `${dir}.kept-${Date.now()}`;
    fs.renameSync(dir, beside);
    console.log(`Kept your folder beside the install at ${beside}`);
    fs.renameSync(fresh, dir);
    for (const name of ['node', 'tools', 'logs/brainstem-installer.log']) {
      const src = join(beside, name);
      if (fs.existsSync(src) && !fs.existsSync(join(dir, name))) fs.cpSync(src, join(dir, name), { recursive: true });
    }
  }
} else {
  const head = git(['rev-parse', 'HEAD']);
  const dirty = git(['status', '--porcelain', '--untracked-files=all']);
  const branch = git(['branch', '--show-current']);
  const upstream = branch && git(['for-each-ref', '--format=%(upstream)', `refs/heads/${branch}`]);
  if (dirty || !upstream || git(['rev-list', '-1', head, '--not', upstream])) preserve(head, dirty);
  git(['fetch', '--no-tags', ...(git(['rev-parse', '--is-shallow-repository']) === 'true' ? ['--unshallow'] : []),
    ...(upstream ? [] : ['origin', 'main'])]);
  // `raptr update` names the exact commit it built and checked.
  const next = git(['rev-parse', '--verify', `${option('--to') || upstream || 'FETCH_HEAD'}^{commit}`]);
  if (head === next) console.log('Already up to date');
  else if (!branch || git(['rev-list', '-1', head, '--not', next])) {
    console.log(`Update fetched as ${next}; local history stays active`);
  } else if (dirty && git(['diff', '--name-only', '-z', head, next]).split('\0')
    .some(path => path && git(['status', '--porcelain', '--', `:(literal)${path}`]))) {
    console.log(`Update fetched as ${next}; local history stays active with unsaved work`);
  } else {
    git(['merge', '--ff-only', '--no-autostash', '--no-overwrite-ignore', next]);
    console.log(`Updated to ${next}`);
  }
}
'@
    $flags = @()
    if ($Force) { $flags += '--force' }
    if ($Mode) { $flags += $Mode }
    $update | & node - $Directory $REPO_URL @flags | ForEach-Object { Write-Host $_ }
    if ($LASTEXITCODE -eq 75) { exit 75 }
    if ($LASTEXITCODE -ne 0) { throw "Could not update the installation" }
}

# The same command by its other names: `raptr` is the one people are told. What is there already and not ours stays.
function Add-OtherNames([string]$binDir) {
    $line = '@"%~dp0openrappter.cmd" %*'
    foreach ($other in 'raptr', 'airaptr') {
        $file = Join-Path $binDir "$other.cmd"
        $there = Get-Command $other -ErrorAction SilentlyContinue
        if (Test-Path -LiteralPath $file) { continue }
        if ($there) { Write-Warn "Another program is called $other already. Use openrappter instead; it is the same command."; continue }
        $line | Set-Content -LiteralPath $file -Encoding ASCII
    }
}

function Install-ViaGit {
    if (-not (Test-GitAvailable)) {
        Install-Git
    }

    if ((Test-Path $InstallDir) -and (Get-ChildItem $InstallDir -Force | Select-Object -First 1)) {
        Write-Info "Keeping existing installation at $InstallDir..."
        if (-not $DryRun) {
            Invoke-InstallUpdate $InstallDir
        }
    } else {
        Write-Info "Cloning $REPO_URL to $InstallDir..."
        if (-not $DryRun) {
            & git clone $REPO_URL $InstallDir
            if ($LASTEXITCODE -ne 0) { throw "git clone failed" }
        }
    }

    if ($DryRun) {
        Write-Info "[dry-run] Would build TypeScript package"
        return
    }

    # Build TypeScript
    $tsDir = Join-Path $InstallDir "typescript"
    if (Test-Path $tsDir) {
        Write-Info "Installing dependencies and building..."
        Push-Location $tsDir
        try {
            Invoke-Npm install | ForEach-Object { Write-Info $_ }
            if ($LASTEXITCODE -ne 0) { throw "npm install failed" }
            Invoke-Npm run build | ForEach-Object { Write-Info $_ }
            if ($LASTEXITCODE -ne 0) { throw "npm run build failed" }
        } finally {
            Pop-Location
        }
    }

    # Create launcher script in a PATH-accessible location
    $binDir = if ($PackPort) { Join-Path $env:USERPROFILE ".local\bin" } else { Join-Path $HOME_DIR "bin" }
    if (-not (Test-Path $binDir)) {
        New-Item -ItemType Directory -Path $binDir -Force | Out-Null
    }

    $launcherPath = Join-Path $binDir "$NAME.cmd"
    $distIndex = Join-Path (Join-Path $tsDir "dist") "index.js"
    if ($PackPort) {
        $nodeExe = (Get-Command node).Source
        @"
@echo off
setlocal
set "OPENRAPPTER_HOME=$HOME_DIR"
set "OPENRAPPTER_PACK=1"
set "OPENRAPPTER_PORT=$PackPort"
"$nodeExe" "$distIndex" %*
"@ | Out-File -FilePath $launcherPath -Encoding ASCII -NoClobber
        $aliasPath = Join-Path $binDir "openrappter.cmd"
        if (-not (Test-Path $aliasPath) -and -not (Get-Command openrappter -ErrorAction SilentlyContinue) -and
            -not (Test-Path "$env:USERPROFILE\.openrappter\bin\openrappter.cmd")) {
            [IO.File]::Copy($launcherPath, $aliasPath)
            Add-OtherNames $binDir
            $script:PackAlias = $aliasPath
        }
        return
    }
    $launcherText = @"
@echo off
setlocal
set "OPENRAPPTER_HOME=$HOME_DIR"
node "$distIndex" %*
"@
    if (Test-Path -LiteralPath $launcherPath) {
        $old = Get-Content -LiteralPath $launcherPath -Raw
        if ($old -and $old.TrimEnd() -cne $launcherText.TrimEnd()) {
            $digest = (Get-FileHash -LiteralPath $launcherPath -Algorithm SHA256).Hash
            $kept = "$launcherPath@$($digest.Substring(0, 12))"
            if (-not (Test-Path -LiteralPath $kept)) { Copy-Item -LiteralPath $launcherPath -Destination $kept }
            if ((Get-FileHash -LiteralPath $kept -Algorithm SHA256).Hash -ne $digest) { throw "Cannot keep launcher" }
            Write-Host "Kept previous launcher at $kept"
        }
    }
    $launcherText | Set-Content -Path $launcherPath -Encoding ASCII
    Add-OtherNames $binDir

    # Add bin dir to user PATH if not already there
    $userPath = [Environment]::GetEnvironmentVariable("Path", "User")
    if ($userPath -notlike "*$binDir*") {
        [Environment]::SetEnvironmentVariable("Path", "$userPath;$binDir", "User")
        $env:Path = "$env:Path;$binDir"
        Write-Success "Added $binDir to PATH"
    }

    Write-Success "openrappter built from source at $InstallDir"
}

# ── Copilot device code auth ────────────────────────────────────────────────

function Invoke-CopilotDeviceLogin {
    Write-Info "Requesting GitHub device code..."

    $body = "client_id=$CLIENT_ID&scope=$COPILOT_SCOPE"
    try {
        $response = Invoke-RestMethod -Uri "https://github.com/login/device/code" `
            -Method Post `
            -ContentType "application/x-www-form-urlencoded" `
            -Headers @{ Accept = "application/json" } `
            -Body $body
    } catch {
        Write-Err "Failed to get device code from GitHub: $_"
        return $null
    }

    $userCode        = $response.user_code
    $deviceCode      = $response.device_code
    $verificationUri = $response.verification_uri
    $interval        = if ($response.interval) { $response.interval } else { 5 }
    $expiresIn       = if ($response.expires_in) { $response.expires_in } else { 900 }

    if (-not $userCode -or -not $deviceCode) {
        Write-Err "Failed to parse device code response"
        return $null
    }

    # Display code to user
    Write-Host ""
    Write-Host "  +------------------------------------------+" -ForegroundColor Cyan
    Write-Host "  |                                          |" -ForegroundColor Cyan
    Write-Host ("  |   Enter code:  {0,-26} |" -f $userCode) -ForegroundColor Cyan
    Write-Host ("  |   URL: {0,-33} |" -f $verificationUri) -ForegroundColor Cyan
    Write-Host "  |                                          |" -ForegroundColor Cyan
    Write-Host "  +------------------------------------------+" -ForegroundColor Cyan
    Write-Host ""

    # Try to open browser
    try {
        Start-Process $verificationUri -ErrorAction SilentlyContinue
    } catch {}

    Write-Info "Waiting for GitHub authorization..."

    # Poll for token
    $deadline   = (Get-Date).AddSeconds($expiresIn)
    $waitSecs   = $interval

    while ((Get-Date) -lt $deadline) {
        Start-Sleep -Seconds $waitSecs

        $tokenBody = "client_id=$CLIENT_ID&device_code=$deviceCode&grant_type=urn:ietf:params:oauth:grant-type:device_code"
        try {
            $tokenResponse = Invoke-RestMethod -Uri "https://github.com/login/oauth/access_token" `
                -Method Post `
                -ContentType "application/x-www-form-urlencoded" `
                -Headers @{ Accept = "application/json" } `
                -Body $tokenBody
        } catch {
            continue
        }

        if ($tokenResponse.access_token -and $tokenResponse.access_token -ne "null") {
            return $tokenResponse.access_token
        }

        switch ($tokenResponse.error) {
            "authorization_pending" { <# keep polling #> }
            "slow_down"             { $waitSecs += 2 }
            "access_denied"         { Write-Err "GitHub login was cancelled"; return $null }
            "expired_token"         { Write-Err "Device code expired -- please try again"; return $null }
            default {
                if ($tokenResponse.error) {
                    Write-Err "GitHub device flow error: $($tokenResponse.error)"
                    return $null
                }
            }
        }
    }

    Write-Err "Device code expired -- please try again"
    return $null
}

function Test-CopilotToken {
    param([string]$Token)
    try {
        $response = Invoke-RestMethod -Uri "https://api.github.com/copilot_internal/v2/token" `
            -Headers @{
                Accept        = "application/json"
                Authorization = "Bearer $Token"
            } `
            -ErrorAction Stop
        return $true
    } catch {
        return $false
    }
}

function Save-GitHubToken {
    param([string]$Token, [string]$Source)

    $envFile = Join-Path $HOME_DIR ".env"
    if (-not (Test-Path $HOME_DIR)) {
        New-Item -ItemType Directory -Path $HOME_DIR -Force | Out-Null
    }

    # Build new .env content, replacing any old token lines
    $lines = @("# openrappter environment -- managed by installer", "")
    if (Test-Path $envFile) {
        $existing = Get-Content $envFile | Where-Object {
            $_ -notmatch "^(GITHUB_TOKEN|COPILOT_GITHUB_TOKEN)="
        }
        $lines += $existing
    }
    $lines += "COPILOT_GITHUB_TOKEN=`"$Token`""
    $lines += ""

    $lines | Set-Content -Path $envFile -Encoding UTF8
    Write-Success "Copilot token saved ($Source) -> $envFile"
}

function Setup-CopilotSdk {
    if ($NoCopilot) {
        Write-Info "Copilot setup skipped (--NoCopilot)"
        return
    }

    $token = $null
    $source = ""

    # Check env var first
    if ($env:COPILOT_GITHUB_TOKEN) {
        $token = $env:COPILOT_GITHUB_TOKEN
        $source = "COPILOT_GITHUB_TOKEN env"
    }
    # Check existing .env
    elseif (Test-Path (Join-Path $HOME_DIR ".env")) {
        $envContent = Get-Content (Join-Path $HOME_DIR ".env") -ErrorAction SilentlyContinue
        $tokenLine = $envContent | Where-Object { $_ -match "^COPILOT_GITHUB_TOKEN=" } | Select-Object -First 1
        if ($tokenLine) {
            $token = ($tokenLine -replace '^COPILOT_GITHUB_TOKEN="?([^"]*)"?$', '$1')
            $source = "cached .env"
        }
    }
    # Try gh CLI
    if (-not $token) {
        try {
            $ghToken = & gh auth token 2>$null
            if ($ghToken) {
                $token = $ghToken.Trim()
                $source = "gh CLI"
            }
        } catch {}
    }

    # Validate existing token
    if ($token) {
        Write-Info "Validating token ($source)..."
        if (Test-CopilotToken $token) {
            Write-Success "Copilot token valid ($source)"
            Save-GitHubToken -Token $token -Source $source
            return
        }
        Write-Warn "Token from $source is invalid or expired"
        $token = $null
    }

    # Device code flow (interactive only)
    if ($NoPrompt) {
        Write-Warn "No valid token found. Run 'raptr onboard' to authenticate for Copilot."
        return
    }

    Write-Info "Starting GitHub device code login for Copilot..."
    $newToken = Invoke-CopilotDeviceLogin
    if ($newToken) {
        if (Test-CopilotToken $newToken) {
            Write-Success "Copilot authenticated!"
            Save-GitHubToken -Token $newToken -Source "device code"
            return
        }
        # Token obtained but doesn't validate for Copilot
        Write-Warn "Token obtained but Copilot validation failed. Saving anyway."
        Save-GitHubToken -Token $newToken -Source "device code (unvalidated)"
        return
    }

    Write-Warn "Could not obtain a Copilot token. Run 'raptr onboard' later to retry."
}

# ── Gateway brainstem management ─────────────────────────────────────────────

function Stop-GatewayIfRunning {
    if (-not (Test-Path $GATEWAY_PID)) { return }

    $pidText = Get-Content $GATEWAY_PID -ErrorAction SilentlyContinue
    if (-not $pidText) { return }

    $gatewayPid = [int]$pidText
    try {
        $proc = Get-Process -Id $gatewayPid -ErrorAction Stop
        if ($proc.ProcessName -match "node") {
            Write-Info "Stopping existing gateway brainstem (PID $gatewayPid)..."
            if (-not $DryRun) {
                Stop-Process -Id $gatewayPid -Force -ErrorAction SilentlyContinue
                Start-Sleep -Seconds 1
            }
            Write-Success "Gateway stopped"
        }
    } catch {
        # Process not running, clean up stale PID file
        Remove-Item $GATEWAY_PID -Force -ErrorAction SilentlyContinue
    }
}

function Start-GatewayBrainstem {
    Write-Info "Starting gateway brainstem daemon..."
    if ($DryRun) {
        Write-Info "[dry-run] Would start gateway in background"
        return
    }

    $openrappterBin = Get-Command openrappter -ErrorAction SilentlyContinue
    if (-not $openrappterBin) {
        Write-Warn "openrappter not on PATH -- skipping gateway start. Restart your terminal and run: raptr gateway"
        return
    }

    try {
        # Start gateway in background
        $proc = Start-Process -FilePath "node" `
            -ArgumentList @((Join-Path (Join-Path (Join-Path (Split-Path $openrappterBin.Source) "..") "dist") "index.js"), "gateway") `
            -WindowStyle Hidden `
            -PassThru `
            -ErrorAction Stop

        # Save PID
        if (-not (Test-Path $HOME_DIR)) {
            New-Item -ItemType Directory -Path $HOME_DIR -Force | Out-Null
        }
        $proc.Id | Set-Content -Path $GATEWAY_PID

        Write-Success "Gateway brainstem started (PID $($proc.Id), port 18790)"
    } catch {
        Write-Warn "Could not start gateway: $_"
        Write-Info "Start manually with: raptr gateway"
    }
}

# ── Doctor ───────────────────────────────────────────────────────────────────

function Invoke-DoctorIfAvailable {
    $bin = Get-Command openrappter -ErrorAction SilentlyContinue
    if (-not $bin) { return }

    try {
        & openrappter doctor --json 2>$null | Out-Null
    } catch {}
}

# ── Install plan display ────────────────────────────────────────────────────

function Show-InstallPlan {
    Write-Host ""
    Write-Host "  Install Plan" -ForegroundColor Green
    Write-Host "  ============" -ForegroundColor DarkGray
    Write-Kv "Method"    $Method
    Write-Kv "Directory" $InstallDir
    Write-Kv "Node.js"   "$(Get-NodeVersion) (minimum $MIN_NODE)"
    Write-Kv "Platform"  "Windows $([Environment]::OSVersion.Version)"
    Write-Kv "Arch"      $env:PROCESSOR_ARCHITECTURE
    if ($Version)    { Write-Kv "Version" $Version }
    if ($NoCopilot)  { Write-Kv "Copilot" "skipped" }
    if ($DryRun)     { Write-Kv "Mode" "DRY RUN" }
    Write-Host ""
}

# ── Completion messages ──────────────────────────────────────────────────────

$COMPLETION_MESSAGES = @(
    "Ahh nice, I like it here. Got any snacks?"
    "Home sweet home. Don't worry, I won't rearrange the furniture."
    "I'm in. Let's cause some responsible chaos."
    "Installation complete. Your productivity is about to get weird."
    "Settled in. Time to automate your life whether you're ready or not."
    "Finally unpacked. Now point me at your problems."
    "*cracks claws* Alright, what are we building?"
    "The raptor has landed. Your terminal will never be the same."
    "All done! I promise to only judge your code a little bit."
    "Local-first, baby. Your data stays right here."
    "Windows native! No WSL, no fuss, all raptor."
)

$UPGRADE_MESSAGES = @(
    "Leveled up! New agents unlocked. You're welcome."
    "Fresh code, same raptor. Miss me?"
    "Update complete. I learned some new tricks while I was out."
    "Upgraded! Now with 23% more data sloshing."
    "Patched, polished, and ready to execute. Let's go."
    "The raptor has molted. Harder shell, sharper claws."
    "Update done! Check the changelog or just trust me, it's good."
    "New version installed. Old version sends its regards."
    "Version bump! Same chaos energy, fewer crashes (probably)."
)

# ═══════════════════════════════════════════════════════════════════════════════
# MAIN
# ═══════════════════════════════════════════════════════════════════════════════

function Install-JoinBrainstem {
    $kernel = Join-Path $env:USERPROFILE ".brainstem\src\rapp_brainstem\brainstem.py"
    if (Test-Path $kernel) { Write-Success "Brainstem already installed"; return }
    if (Get-NetTCPConnection -LocalPort 7071 -State Listen -ErrorAction SilentlyContinue) {
        throw "Brainstem: port 7071 is busy"
    }
    # Same installer and pin as keeper/src/brainstem.rs. Never stop another listener or open a local browser.
    $commit = "542ad72fc6a0af9f83b9f7115f91ba4af804a71f"
    $logs = Join-Path $HOME_DIR "logs"
    New-Item -ItemType Directory -Force -Path $logs | Out-Null
    $base = Join-Path $logs ("brainstem-" + [guid]::NewGuid())
    Invoke-WebRequest -UseBasicParsing -Uri "https://raw.githubusercontent.com/kody-w/rapp-installer/$commit/install.ps1" -OutFile "$base.ps1" -TimeoutSec 120
    if ((Get-FileHash "$base.ps1" -Algorithm SHA256).Hash -ne "747a5a8b2e6a41292a4b8b1a719fea588bdd21c523e3a3edb474dd651a8a2fda") {
        throw "Brainstem installer checksum mismatch. Not running it."
    }
    @'
function Stop-Process { throw "Port 7071 became busy." }
function Start-Process { }
function Start-Job { }
# The verified pin has no install-only flag. The paired CLI owns sign-in.
$source = Get-Content -Raw -Encoding UTF8 -LiteralPath $args[0]
if (-not $source.Contains('$needsAuth = $true')) { throw "Unexpected Brainstem sign-in step" }
& ([scriptblock]::Create($source.Replace('$needsAuth = $true', '$needsAuth = $false'))) --version brainstem-v0.6.16
'@ | Set-Content -Encoding UTF8 "$base-run.ps1"
    $child = Start-Process powershell -WindowStyle Hidden -PassThru `
        -ArgumentList "-NoProfile -NonInteractive -File `"$base-run.ps1`" `"$base.ps1`"" `
        -RedirectStandardOutput "$base.log" -RedirectStandardError "$base.err"
    $deadline = (Get-Date).AddMinutes(10)
    while ((Get-Date) -lt $deadline) {
        if (Test-Path $kernel) {
            try {
                Invoke-RestMethod -Uri http://127.0.0.1:7071/health -TimeoutSec 1 | Out-Null
                Write-Success "Brainstem running"
                return
            } catch [Net.WebException] { }
        }
        if ($child.HasExited) { throw "Brainstem: installer stopped (log: $base.log)" }
        Start-Sleep -Seconds 1
    }
    throw "Brainstem: health check timed out (log: $base.log)"
}

function Invoke-JoinStep {
    if ($DryRun) { Write-Output "raptr $args"; return }
    $step = "$args"
    & node $entry @args | ForEach-Object {
        if ($_ -match '^Joined (.+?) as ') { Write-Success "Joined the pack via $($Matches[1])" }
        elseif ($_ -match '^Already paired') { Write-Success $_ }
        elseif ($step -match '^(join|login)') { Write-Output $_ }
    }
    if ($LASTEXITCODE -ne 0) { throw "Failed: openrappter $step" }
    switch ($step) {
        'lan on --remote' { Write-Success 'LAN enabled' }
        'gateway autostart on' { Write-Success 'Gateway autostart enabled' }
        'gateway start' { Write-Success 'Gateway ready' }
    }
}

function Get-BodyPlan {
    $scriptText = @'
const fs = require('node:fs'), path = require('node:path'), net = require('node:net');
const { execFileSync } = require('node:child_process');
const [home, requested, joining, dry] = process.argv.slice(2);
const primary = path.resolve(home, '.openrappter');
const target = path.resolve(requested);
const windows = process.platform === 'win32';
const stat = p => fs.lstatSync(p, { throwIfNoEntry: false });
const inside = (p, root) => {
  if (!p) return false;
  const rel = path.relative(root, p);
  return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep);
};
const run = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });

function jobs(root) {
  const ids = new Set();
  const real = fs.realpathSync(root);
  const paths = [...new Set([root, real])];
  const matches = paths.map(p => new RegExp('(?:^|[\\s="\\x27])' +
    p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:[/\\\\\\s"\\x27]|$)', windows ? 'i' : ''));
  const add = (pid, cwd, args) => {
    if (pid !== process.pid && pid !== process.ppid &&
        (inside(cwd, real) || matches.some(re => re.test(args)))) ids.add(pid);
  };
  if (windows) {
    const rows = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      '[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-CimInstance Win32_Process -ErrorAction Stop | Select-Object ProcessId,ExecutablePath,CommandLine | ConvertTo-Json -Compress']);
    for (const p of JSON.parse(rows)) add(p.ProcessId, p.ExecutablePath || '', p.CommandLine);
    // CIM omits working directories. Use the machine's Python process inventory when available.
    const probe = require('node:child_process').spawnSync('python.exe', ['-I', '-B', '-c',
      'import json, psutil; print(json.dumps([[p.pid, p.info["cwd"]] for p in psutil.process_iter(["cwd"])]))'],
      { encoding: 'utf8', timeout: 10000 });
    if (probe.status === 0) {
      for (const [pid, cwd] of JSON.parse(probe.stdout)) add(pid, cwd, '');
    } else {
      console.log('Cannot verify Windows working directories; protecting this checkout.');
      return { running: ids.size, uncertain: true };
    }
  } else if (process.platform === 'darwin') {
    for (const line of run('ps', ['-axww', '-o', 'pid=,command=']).split('\n')) {
      const m = /^\s*(\d+)\s+(.*)/.exec(line);
      if (m) add(+m[1], '', m[2]);
    }
    let pid;
    for (const line of run('lsof', ['-nP', '-a', '-u', String(process.getuid()), '-d', 'cwd', '-Fpn']).split('\n')) {
      if (line[0] === 'p') pid = Number(line.slice(1));
      if (line[0] === 'n') add(pid, line.slice(1), '');
    }
  } else {
    for (const pid of fs.readdirSync('/proc').filter(s => /^\d+$/.test(s))) {
      try {
        const args = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').replaceAll('\0', ' ');
        add(+pid, '', args);
        add(+pid, fs.readlinkSync(`/proc/${pid}/cwd`), '');
      } catch (e) {
        if (!['ENOENT', 'EACCES', 'EPERM', 'ESRCH'].includes(e.code)) throw e;
      }
    }
  }
  return { running: ids.size, uncertain: false };
}

function inspect(root) {
  if (!stat(root)) return;
  if (!stat(root).isDirectory()) throw Error(`Not a plain directory: ${root}`);
  const repo = stat(path.join(root, '.git')) ? root : path.join(root, 'source');
  // The desktop app (4.x) keeps its own things in ~/.openrappter and is usually running. Nothing of it is moved: OpenRappter goes
  // beside it, into source/, and only what runs from there is in the way.
  const beside = root === primary && repo !== root && !stat(path.join(root, 'typescript')) &&
    ['mind', 'controllers', 'still'].some(name => stat(path.join(root, name))?.isDirectory());
  if (beside && !stat(repo)) return;
  if (stat(repo)?.isSymbolicLink()) throw Error(`Refusing linked checkout: ${repo}`);
  const { running, uncertain } = jobs(beside ? repo : root);
  if (!stat(path.join(repo, '.git'))) {
    const installerOnly = fs.readdirSync(root).every(name => name === 'logs' || name === 'node' || name.endsWith('.log'));
    const adoptable = !uncertain && stat(path.join(root, 'typescript/package.json'))?.isFile();
    if (running || stat(repo) || (!installerOnly && !adoptable && joining !== 'true')) {
      throw Error(`Unrecognized home: ${root} (${running} running jobs); left untouched`);
    }
    return;
  }
  const git = (...args) => run('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', '-C', repo, ...args]);
  const snapshot = () => ({
    head: git('rev-parse', '--verify', 'HEAD').trim(),
    status: git('status', '--porcelain=v1', '--untracked-files=all', '--ignore-submodules=none'),
    stashes: git('for-each-ref', 'refs/stash') ? git('log', '-g', '--format=%gd: %gs', 'refs/stash') : ''
  });
  const before = snapshot();
  const base = git('for-each-ref', '--format=%(refname)', 'refs/remotes/origin/main').trim();
  const range = base ? `${base}..HEAD` : 'HEAD';
  const commits = Number(git('rev-list', '--count', range));
  const changes = before.status.split('\n').length - 1;
  const stashes = before.stashes.split('\n').length - 1;
  const summary = `${commits} local commits, ${changes} changes, ${running} running jobs`;
  const living = commits || changes || stashes || running || uncertain;
  console.log(`${root}: ${living ? 'DIVERGED (living)' : 'ours-and-clean'}: ${summary}, ${stashes} stashes`);
  if (!living) return;
  if (joining !== 'true') throw Error('Existing body left untouched. To update it: raptr update. Use --join for a second body.');
  if (dry === '1') return { summary };
  const store = path.join(home, 'hive-safekeeping');
  if (!stat(store)) fs.mkdirSync(store, { mode: 0o700 });
  if (!stat(store).isDirectory() || inside(fs.realpathSync(store), fs.realpathSync(root))) throw Error('Unsafe safekeeping directory');
  const folder = fs.mkdtempSync(path.join(store, `openrappter-${new Date().toISOString().slice(0, 10)}-`));
  if (commits) {
    const file = path.join(folder, 'unpublished.bundle');
    git('bundle', 'create', file, range);
    git('bundle', 'verify', file);
  }
  fs.writeFileSync(path.join(folder, 'status.txt'), before.status);
  fs.writeFileSync(path.join(folder, 'stash.txt'), before.stashes);
  if (JSON.stringify(before) !== JSON.stringify(snapshot())) throw Error('Body changed during safekeeping; stopped');
  console.log(`Verified safekeeping: ${folder}`);
  return { summary, commits, changes, stashes, running, folder, head: before.head, repo };
}

function free(port) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', e => ['EADDRINUSE', 'EACCES'].includes(e.code) ? resolve(false) : reject(e));
    server.listen(port, '0.0.0.0', () => server.close(() => resolve(true)));
  });
}

async function plan() {
  const first = inspect(primary);
  if (!first) {
    if (target !== primary && inspect(target)) throw Error('Choose a separate, unused pack home');
    if (!stat(path.join(target, '.git')) && !stat(path.join(target, 'source/.git'))) {
      // "fresh" would read as "empty" on a home full of the person's own files; say what happens to them.
      const kept = stat(target) && fs.readdirSync(target).length;
      console.log(kept ? `${target}: your files stay; OpenRappter goes in ${path.join(target, 'source')}` : `${target}: fresh`);
    }
    return console.log('normal');
  }
  const pack = target === primary ? primary + '-pack' : target;
  const brainstem = path.resolve(home, '.brainstem');
  if (/[\r\n]/.test(pack) || inside(pack, primary) || inside(primary, pack) || inside(pack, brainstem) || stat(pack)) {
    throw Error(`Need an unused, separate pack home: ${pack}`);
  }
  const bin = path.join(home, '.local', 'bin', windows ? 'openrappter-pack.cmd' : 'openrappter-pack');
  if (stat(bin)) throw Error(`Existing launcher left untouched: ${bin}`);
  for (const dest of [pack, bin]) {
    let parent = path.dirname(dest);
    while (!stat(parent)) parent = path.dirname(parent);
    const real = fs.realpathSync(parent);
    if (inside(real, fs.realpathSync(primary)) || (stat(brainstem) && inside(real, fs.realpathSync(brainstem)))) {
      throw Error('Destination points inside an existing runtime');
    }
  }
  let port = 18790;
  while (!await free(port) || !await free(port + 1)) port += 2;
  if (dry !== '1') {
    fs.mkdirSync(path.dirname(pack), { recursive: true });
    fs.mkdirSync(pack, { mode: 0o700 });
    const config = { gateway: { port }, lan: { port: port + 1 }, absorb: { repos: [first.repo] }, olderBody: first };
    fs.writeFileSync(path.join(pack, 'config.json'), JSON.stringify(config, null, 2), { flag: 'wx', mode: 0o600 });
  }
  console.log(`Pack ports: ${port}/${port + 1}`);
  console.log(pack);
  console.log(`${port} ${first.summary}`);
}
plan().catch(e => { console.error(e.message); process.exitCode = 1; });
'@
    $scriptText | & node - $env:USERPROFILE $RequestedHome ($Join.ToString().ToLowerInvariant()) ([int][bool]$DryRun)
    if ($LASTEXITCODE -ne 0) { throw "Body inspection failed; not installing" }
}

function Install-AndJoin {
    $entry = Join-Path $InstallDir "typescript\dist\index.js"
    if ($DryRun) { Write-Output "Install OpenRappter (git)" }
    else {
        if ((Get-NodeVersion) -lt $MIN_NODE) { Install-NodeJs *> $null }
        Write-Success "Node v$(Get-NodeVersion) in $((Get-Command node).Source)"
        $launcher = Join-Path $HOME_DIR "bin\openrappter.cmd"
        if (-not ((Test-Path $launcher) -and (Test-Path $entry) -and
            (& node $entry login --help | Select-String -Quiet -SimpleMatch '--share-brainstem'))) {
            if (-not $PackPort -and (Get-ExistingInstall) -eq 'npm') {
                Invoke-Npm uninstall -g openrappter | Out-Null
                if ($LASTEXITCODE -ne 0) { throw "Could not remove the old npm launcher" }
            }
            Install-ViaGit
        }
        if ($PackPort) {
            Write-Host "Kept your existing ~/.openrappter untouched ($PackSummary); installed the pack member beside it in $HOME_DIR"
        }
        Write-Success "OpenRappter ready (git)"
    }
    Invoke-JoinStep lan on --remote
    # Remote-first: autostart is not needed to join. Queue it for a visit and carry on.
    try { Invoke-JoinStep gateway autostart on }
    catch {
        Write-Output "... Gateway autostart unavailable here; queued as a visit, continuing"
        & node $entry visit add "Turn on gateway autostart: run $NAME gateway autostart on" --why "it failed during the -Join install" *> $null
    }
    Invoke-JoinStep gateway start
    if ($JoinHost) { Invoke-JoinStep join $JoinHost } else { Invoke-JoinStep join }
    if (-not $DryRun -and ((Test-Path "$env:USERPROFILE\.brainstem") -or
        ($env:OPENRAPPTER_BRAINSTEM_TOKEN_FILE -and (Test-Path -LiteralPath $env:OPENRAPPTER_BRAINSTEM_TOKEN_FILE)) -or
        ([Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners().Port -contains 7071))) {
        Write-Host "Skipping Brainstem setup; borrowing any existing sign-in read-only."
        Invoke-JoinStep login --remote --if-needed
    } else {
        if ($DryRun) { Write-Output "Install Brainstem" }
        else { Install-JoinBrainstem }
        Invoke-JoinStep login --remote --if-needed --share-brainstem
    }
    if (-not $DryRun) { Write-Success "Installation complete. Pack joined and signed in." }
    if ($PackPort -and -not $DryRun) {
        Write-Host "Rollback: run & `"$env:USERPROFILE\.local\bin\$NAME.cmd`" gateway autostart off; remove that launcher and $HOME_DIR."
        if ($PackAlias) { Write-Host "Remove the alias $PackAlias too." }
    }
}

function Main {
    # Node.js looks at a home that is there already, as the desktop app makes it at its first start. It goes beside that
    # home, never into it, so it can come first.
    if (-not $DryRun -and (Get-NodeVersion) -lt $MIN_NODE -and
        ((Test-Path -LiteralPath $RequestedHome) -or (Test-Path -LiteralPath $HOME_DIR))) {
        if ($Join) { Install-NodeJs *> $null } else { Install-NodeJs }
    }
    if (-not $DryRun -and ((Test-Path -LiteralPath (Join-Path $RequestedHome 'leases')) -or
        (Test-Path -LiteralPath (Join-Path $RequestedHome 'needs')) -or $env:OPENRAPPTER_NEEDS_DIR)) {
        Invoke-InstallUpdate $RequestedHome '--check-leases'
    }
    if (((Test-Path -LiteralPath $HOME_DIR) -and (Get-ChildItem -LiteralPath $HOME_DIR -Force | Select-Object -First 1)) -or
        ((Test-Path -LiteralPath $RequestedHome) -and (Get-ChildItem -LiteralPath $RequestedHome -Force | Select-Object -First 1))) {
        $plan = @(Get-BodyPlan)
        if ($plan[-1] -match '^(\d+) (.+)$') {
            $PackPort = $Matches[1]
            $PackSummary = $Matches[2]
            $HOME_DIR = $plan[-2]
            $InstallDir = Join-Path $HOME_DIR 'source'
            $NAME = 'openrappter-pack'
            if (-not $DryRun) {
                $env:OPENRAPPTER_PACK = '1'
                $env:OPENRAPPTER_PORT = $PackPort
            }
            $plan[0..($plan.Length - 3)] | ForEach-Object { Write-Host $_ }
        } else {
            $plan[0..($plan.Length - 2)] | ForEach-Object { Write-Host $_ }
            $HOME_DIR = $RequestedHome
        }
    } else {
        $HOME_DIR = $RequestedHome
        Write-Host "${HOME_DIR}: fresh"
    }
    $GATEWAY_PID = Join-Path $HOME_DIR "gateway.pid"
    if (-not $DryRun) { $env:OPENRAPPTER_HOME = $HOME_DIR }
    if ($Join) { Install-AndJoin; return }
    $compact = [Console]::IsOutputRedirected -and -not $VerboseOutput -and -not $DryRun
    if (-not $compact) { Show-Banner }

    if ($DryRun) {
        Show-InstallPlan
        Write-Success "Dry run complete (no changes made)"
        return
    }

    # ── Stage 1: Preparing environment ──
    Write-Stage "Preparing environment"

    Write-Success "Platform: Windows $([Environment]::OSVersion.Version)"
    Write-Success "Architecture: $env:PROCESSOR_ARCHITECTURE"

    # Check Node.js
    $nodeVer = Get-NodeVersion
    if ($nodeVer -ge $MIN_NODE) {
        Write-Success "Node.js v$nodeVer found"
    } else {
        Install-NodeJs
    }

    # Ensure npm is available
    $npmCmd = Get-Command npm -ErrorAction SilentlyContinue
    if (-not $npmCmd) {
        Write-Err "npm not found even though Node.js is installed. Check your PATH."
        throw "npm not found"
    }
    $npmVer = (Invoke-Npm --version | Select-Object -First 1).ToString().Trim()
    Write-Success "npm $npmVer found"

    # Ensure home dir exists
    if (-not (Test-Path $HOME_DIR)) {
        New-Item -ItemType Directory -Path $HOME_DIR -Force | Out-Null
        Write-Success "Created $HOME_DIR"
    }

    # ── Stage 2: Choose install method ──
    Write-Stage "Choosing install method"

    $existingMethod = Get-ExistingInstall
    $isUpgrade = $existingMethod -ne "none"
    if (-not $compact) { Show-InstallPlan }

    # ── Stage 3: Install openrappter ──
    Write-Stage "Installing openrappter"

    if ($Method -eq "npm") {
        Install-ViaNpm
    } else {
        if ($existingMethod -eq "npm") {
            Write-Info "Removing the old global npm openrappter so it cannot hide the new launcher."
            Invoke-Npm uninstall -g openrappter | Out-Null
            if ($LASTEXITCODE -ne 0) { throw "Could not remove the old npm launcher" }
        }
        Install-ViaGit
    }

    # ── Copilot SDK setup ──
    # The opening (raptr onboard) comes at the end of a first install that somebody sits at. It finds a sign-in or a
    # model by itself, so nothing about that is asked before it.
    $setUp = Join-Path $HOME_DIR "config.json"
    $opens = -not $isUpgrade -and -not $NoOnboard -and -not $NoPrompt -and -not $compact -and -not [Console]::IsInputRedirected -and
        -not ((Test-Path $setUp) -and (Select-String -Path $setUp -Pattern '"setupComplete": *true' -Quiet))
    if ($opens) {
        Write-Info "Almost there"
    } elseif (-not $NoPrompt -and -not $NoCopilot -and $Method -eq 'git' -and
        ($compact -or (Test-Path "$env:USERPROFILE\.brainstem\src\rapp_brainstem\brainstem.py"))) {
        $entry = Join-Path $InstallDir "typescript\dist\index.js"
        $loginArgs = @('login', '--remote', '--if-needed')
        if (Test-Path "$env:USERPROFILE\.brainstem\src\rapp_brainstem\brainstem.py") {
            $loginArgs += '--share-brainstem'
        }
        & node $entry @loginArgs
        if ($LASTEXITCODE -ne 0) { throw "GitHub sign-in failed" }
    } else {
        Setup-CopilotSdk
    }

    # ── Stage 4: Finalizing setup ──
    Write-Stage "Finalizing setup"

    # Gateway management on upgrades
    if ($isUpgrade) {
        Stop-GatewayIfRunning
    }

    # Doctor check on upgrades
    if ($isUpgrade) {
        Invoke-DoctorIfAvailable
    }

    # Verify binary
    $openrappterBin = Get-Command openrappter -ErrorAction SilentlyContinue
    if ($openrappterBin) {
        try {
            & openrappter gateway autostart on
            if ($LASTEXITCODE -ne 0) { throw "Autostart command failed" }
        } catch {
            Write-Warn "Gateway autostart not configured. Retry with: raptr gateway autostart on"
        }
        try {
            & openrappter --status 2>$null | Out-Null
        } catch {}
    } else {
        Write-Warn "Launcher not on PATH. After restarting your terminal, run: raptr gateway autostart on"
    }

    if ($compact) {
        Write-Success "Installation complete ($Method)"
        return
    }

    # Resolve installed version
    $installedVersion = ""
    try {
        $verOutput = & openrappter --version 2>$null
        if ($verOutput) { $installedVersion = $verOutput.Trim() }
    } catch {}
    if (-not $installedVersion -and (Test-Path (Join-Path (Join-Path $InstallDir "typescript") "package.json"))) {
        try {
            $pkg = Get-Content (Join-Path (Join-Path $InstallDir "typescript") "package.json") | ConvertFrom-Json
            $installedVersion = $pkg.version
        } catch {}
    }

    # ── Success! ──
    Write-Host ""
    if ($installedVersion) {
        Write-Host "  $EMOJI openrappter installed successfully (v$installedVersion)!" -ForegroundColor Cyan
    } else {
        Write-Host "  $EMOJI openrappter installed successfully!" -ForegroundColor Cyan
    }

    if ($isUpgrade) {
        $msg = $UPGRADE_MESSAGES[(Get-Random -Maximum $UPGRADE_MESSAGES.Count)]
    } else {
        $msg = $COMPLETION_MESSAGES[(Get-Random -Maximum $COMPLETION_MESSAGES.Count)]
    }
    Write-Host "  $msg" -ForegroundColor DarkGray
    Write-Host ""

    if (-not $opens) {
        # ── What's next ──
        Write-Host "  What's next" -ForegroundColor Green
        Write-Host "  ===========" -ForegroundColor DarkGray
        Write-Kv "Begin" "raptr onboard"
        Write-Kv "Check status" "raptr --status"
        Write-Kv "List agents"  "raptr --list-agents"
        Write-Kv "Chat"         'raptr "hello"'
        Write-Kv "Start gateway" "raptr gateway start"
        if ($Method -eq "git") {
            Write-Kv "Install dir" $InstallDir
            Write-Kv "Update"      "raptr update"
        } else {
            Write-Kv "Method"      "npm global"
            Write-Kv "Update"      "npm update -g openrappter"
        }
        Write-Host ""
    } elseif ($openrappterBin) {
        $began = $false
        try { & openrappter onboard; $began = $LASTEXITCODE -eq 0 } catch { }
        if (-not $began) { Write-Info "Begin any time: raptr onboard" }
    } else {
        Write-Info "Begin in a new window: raptr onboard"
    }

    # Footer
    Write-Host ""
    Write-Host "  Docs:    https://kody-w.github.io/openrappter" -ForegroundColor DarkGray
    Write-Host "  GitHub:  https://github.com/kody-w/openrappter" -ForegroundColor DarkGray
    Write-Host "  Issues:  https://github.com/kody-w/openrappter/issues" -ForegroundColor DarkGray
    Write-Host ""
}

# ── Entry point ──────────────────────────────────────────────────────────────
$originalHome = $env:OPENRAPPTER_HOME
$originalPort = $env:OPENRAPPTER_PORT
$originalPack = $env:OPENRAPPTER_PACK
try {
    Main
} catch {
    if ($Join) { Write-Err "$_"; Write-Info "Installation incomplete. Rerun -Join."; exit 1 }
    Write-Host ""
    Write-Err "Installation failed: $_"
    Write-Host ""
    Write-Info "If you see 'Access is denied', run this command directly in PowerShell:"
    Write-Host ""
    Write-Host "  irm https://kody-w.github.io/openrappter/install.ps1 | iex" -ForegroundColor Cyan
    Write-Host ""
    Write-Info "If execution policy blocks it, run this first:"
    Write-Host "  Set-ExecutionPolicy Bypass -Scope Process -Force" -ForegroundColor DarkGray
    Write-Host ""
    Write-Info "If this keeps happening, please file an issue:"
    Write-Info "https://github.com/kody-w/openrappter/issues"
    Write-Host ""
    exit 1
} finally {
    $env:OPENRAPPTER_HOME = $originalHome
    $env:OPENRAPPTER_PORT = $originalPort
    $env:OPENRAPPTER_PACK = $originalPack
}
