#!/bin/bash
set -euo pipefail

# OpenRappter Installer for macOS and Linux
# Usage: curl -fsSL https://kody-w.github.io/openrappter/install.sh | bash

# Prevent sharp from trying to download global libvips (causes build failures in CI/Docker)
export SHARP_IGNORE_GLOBAL_LIBVIPS=1

BOLD='\033[1m'
ACCENT='\033[38;2;16;185;129m'       # green-bright  #10b981
# shellcheck disable=SC2034
ACCENT_BRIGHT='\033[38;2;52;211;153m' # lighter green #34d399
INFO='\033[38;2;136;146;176m'        # text-secondary #8892b0
SUCCESS='\033[38;2;0;229;204m'       # cyan-bright   #00e5cc
WARN='\033[38;2;255;176;32m'         # amber
ERROR='\033[38;2;230;57;70m'         # coral-mid     #e63946
MUTED='\033[38;2;90;100;128m'        # text-muted    #5a6480
NC='\033[0m' # No Color

DEFAULT_TAGLINE="The AI that eats other AIs. Specialization is for insects."

ORIGINAL_PATH="${PATH:-}"

TMPFILES=()
cleanup_tmpfiles() {
    local f
    for f in "${TMPFILES[@]:-}"; do
        rm -rf "$f" 2>/dev/null || true
    done
}
trap cleanup_tmpfiles EXIT

mktempfile() {
    local f
    f="$(mktemp)"
    TMPFILES+=("$f")
    echo "$f"
}

DOWNLOADER=""
detect_downloader() {
    if command -v curl &> /dev/null; then
        DOWNLOADER="curl"
        return 0
    fi
    if command -v wget &> /dev/null; then
        DOWNLOADER="wget"
        return 0
    fi
    ui_error "Missing downloader (curl or wget required)"
    exit 1
}

download_file() {
    local url="$1"
    local output="$2"
    if [[ -z "$DOWNLOADER" ]]; then
        detect_downloader
    fi
    if [[ "$DOWNLOADER" == "curl" ]]; then
        curl -fsSL --proto '=https' --tlsv1.2 --retry 3 --retry-delay 1 --retry-connrefused -o "$output" "$url"
        return
    fi
    wget -q --https-only --secure-protocol=TLSv1_2 --tries=3 --timeout=20 -O "$output" "$url"
}

run_remote_bash() {
    local url="$1"
    local tmp
    tmp="$(mktempfile)"
    download_file "$url" "$tmp"
    /bin/bash "$tmp"
}

# ── Retry wrapper for network operations ────────────────────
retry() {
    local max_attempts="$1"
    local delay="$2"
    shift 2
    local attempt=1
    while true; do
        if "$@"; then
            return 0
        fi
        if [[ "$attempt" -ge "$max_attempts" ]]; then
            return 1
        fi
        ui_info "Retrying ($attempt/$max_attempts) in ${delay}s..."
        sleep "$delay"
        ((attempt++))
        delay=$((delay * 2 > 30 ? 30 : delay * 2))
    done
}

# ── Gum (fancy terminal UI) ────────────────────────────────
GUM_VERSION="${OPENRAPPTER_GUM_VERSION:-0.17.0}"
GUM=""
GUM_STATUS="skipped"
GUM_REASON=""

gum_is_tty() {
    if [[ -n "${NO_COLOR:-}" ]]; then
        return 1
    fi
    if [[ "${TERM:-dumb}" == "dumb" ]]; then
        return 1
    fi
    if [[ -t 2 || -t 1 ]]; then
        return 0
    fi
    if [[ -r /dev/tty && -w /dev/tty ]]; then
        return 0
    fi
    return 1
}

gum_detect_os() {
    case "$(uname -s 2>/dev/null || true)" in
        Darwin) echo "Darwin" ;;
        Linux) echo "Linux" ;;
        *) echo "unsupported" ;;
    esac
}

gum_detect_arch() {
    case "$(uname -m 2>/dev/null || true)" in
        x86_64|amd64) echo "x86_64" ;;
        arm64|aarch64) echo "arm64" ;;
        i386|i686) echo "i386" ;;
        armv7l|armv7) echo "armv7" ;;
        armv6l|armv6) echo "armv6" ;;
        *) echo "unknown" ;;
    esac
}

verify_sha256sum_file() {
    local checksums="$1"
    if command -v sha256sum >/dev/null 2>&1; then
        sha256sum --ignore-missing -c "$checksums" >/dev/null 2>&1
        return $?
    fi
    if command -v shasum >/dev/null 2>&1; then
        shasum -a 256 --ignore-missing -c "$checksums" >/dev/null 2>&1
        return $?
    fi
    return 1
}

bootstrap_gum_temp() {
    GUM=""
    GUM_STATUS="skipped"
    GUM_REASON=""

    case "$OPENRAPPTER_USE_GUM" in
        0|false|False|FALSE|off|OFF|no|NO)
            GUM_REASON="disabled via OPENRAPPTER_USE_GUM"
            return 1
            ;;
    esac

    if ! gum_is_tty; then
        GUM_REASON="not a TTY"
        return 1
    fi

    if command -v gum >/dev/null 2>&1; then
        GUM="gum"
        GUM_STATUS="found"
        GUM_REASON="already installed"
        return 0
    fi

    if [[ "$OPENRAPPTER_USE_GUM" != "1" && "$OPENRAPPTER_USE_GUM" != "true" && "$OPENRAPPTER_USE_GUM" != "TRUE" ]]; then
        if [[ "$OPENRAPPTER_USE_GUM" != "auto" ]]; then
            GUM_REASON="invalid OPENRAPPTER_USE_GUM value: $OPENRAPPTER_USE_GUM"
            return 1
        fi
    fi

    if ! command -v tar >/dev/null 2>&1; then
        GUM_REASON="tar not found"
        return 1
    fi

    local os arch asset base gum_tmpdir gum_path
    os="$(gum_detect_os)"
    arch="$(gum_detect_arch)"
    if [[ "$os" == "unsupported" || "$arch" == "unknown" ]]; then
        GUM_REASON="unsupported os/arch ($os/$arch)"
        return 1
    fi

    asset="gum_${GUM_VERSION}_${os}_${arch}.tar.gz"
    base="https://github.com/charmbracelet/gum/releases/download/v${GUM_VERSION}"

    gum_tmpdir="$(mktemp -d)"
    TMPFILES+=("$gum_tmpdir")

    if ! download_file "${base}/${asset}" "$gum_tmpdir/$asset"; then
        GUM_REASON="download failed"
        return 1
    fi

    if ! download_file "${base}/checksums.txt" "$gum_tmpdir/checksums.txt"; then
        GUM_REASON="checksum unavailable or failed"
        return 1
    fi

    if ! (cd "$gum_tmpdir" && verify_sha256sum_file "checksums.txt"); then
        GUM_REASON="checksum unavailable or failed"
        return 1
    fi

    if ! tar -xzf "$gum_tmpdir/$asset" -C "$gum_tmpdir" >/dev/null 2>&1; then
        GUM_REASON="extract failed"
        return 1
    fi

    gum_path="$(find "$gum_tmpdir" -type f -name gum 2>/dev/null | head -n1 || true)"
    if [[ -z "$gum_path" ]]; then
        GUM_REASON="gum binary missing after extract"
        return 1
    fi

    chmod +x "$gum_path" >/dev/null 2>&1 || true
    if [[ ! -x "$gum_path" ]]; then
        GUM_REASON="gum binary is not executable"
        return 1
    fi

    GUM="$gum_path"
    GUM_STATUS="installed"
    GUM_REASON="temp, verified"
    return 0
}

print_gum_status() {
    case "$GUM_STATUS" in
        found)
            ui_success "gum available (${GUM_REASON})"
            ;;
        installed)
            ui_success "gum bootstrapped (${GUM_REASON}, v${GUM_VERSION})"
            ;;
        *)
            if [[ -n "$GUM_REASON" ]]; then
                ui_info "gum skipped (${GUM_REASON})"
            fi
            ;;
    esac
}

# ── UI Functions ────────────────────────────────────────────
print_installer_banner() {
    if [[ -n "$GUM" ]]; then
        local title tagline hint card
        title="$("$GUM" style --foreground "#10b981" --bold "🦖 OpenRappter Installer")"
        tagline="$("$GUM" style --foreground "#8892b0" "$TAGLINE")"
        hint="$("$GUM" style --foreground "#5a6480" "modern installer mode")"
        card="$(printf '%s\n%s\n%s' "$title" "$tagline" "$hint")"
        "$GUM" style --border rounded --border-foreground "#10b981" --padding "1 2" "$card"
        echo ""
        return
    fi

    echo -e "${ACCENT}${BOLD}"
    echo "  🦖 OpenRappter Installer"
    echo -e "${NC}${INFO}  ${TAGLINE}${NC}"
    echo ""
}

detect_os_or_die() {
    OS="unknown"
    if [[ "$OSTYPE" == "darwin"* ]]; then
        OS="macos"
    elif [[ "$OSTYPE" == "linux-gnu"* ]] || [[ -n "${WSL_DISTRO_NAME:-}" ]]; then
        OS="linux"
    fi

    if [[ "$OS" == "unknown" ]]; then
        ui_error "Unsupported operating system"
        echo "This installer supports macOS and Linux (including WSL)."
        exit 1
    fi

    ui_success "Detected: $OS"
}

detect_arch() {
    case "$(uname -m 2>/dev/null || true)" in
        x86_64|amd64) echo "x64" ;;
        arm64|aarch64) echo "arm64" ;;
        *) uname -m ;;
    esac
}

ui_info() {
    if [[ "${compact:-false}" == true ]]; then return; fi
    local msg="$*"
    if [[ -n "$GUM" ]]; then
        "$GUM" log --level info "$msg"
    else
        echo -e "${MUTED}·${NC} ${msg}"
    fi
}

ui_warn() {
    local msg="$*"
    if [[ -n "$GUM" ]]; then
        "$GUM" log --level warn "$msg"
    else
        echo -e "${WARN}!${NC} ${msg}"
    fi
}

ui_success() {
    local msg="$*"
    if [[ -n "$GUM" ]]; then
        local mark
        mark="$("$GUM" style --foreground "#00e5cc" --bold "✓")"
        echo "${mark} ${msg}"
    else
        echo -e "${SUCCESS}✓${NC} ${msg}"
    fi
}

ui_error() {
    local msg="$*"
    if [[ -n "$GUM" ]]; then
        "$GUM" log --level error "$msg"
    else
        echo -e "${ERROR}✗${NC} ${msg}"
    fi
}

INSTALL_STAGE_TOTAL=5
INSTALL_STAGE_CURRENT=0

ui_section() {
    local title="$1"
    if [[ -n "$GUM" ]]; then
        "$GUM" style --bold --foreground "#10b981" --padding "1 0" "$title"
    else
        echo ""
        echo -e "${ACCENT}${BOLD}${title}${NC}"
    fi
}

ui_stage() {
    local title="$1"
    INSTALL_STAGE_CURRENT=$((INSTALL_STAGE_CURRENT + 1))
    if [[ "${compact:-false}" == true ]]; then return; fi
    ui_section "[${INSTALL_STAGE_CURRENT}/${INSTALL_STAGE_TOTAL}] ${title}"
}

ui_kv() {
    local key="$1"
    local value="$2"
    if [[ -n "$GUM" ]]; then
        local key_part value_part
        key_part="$("$GUM" style --foreground "#5a6480" --width 20 "$key")"
        value_part="$("$GUM" style --bold "$value")"
        "$GUM" join --horizontal "$key_part" "$value_part"
    else
        echo -e "${MUTED}${key}:${NC} ${value}"
    fi
}

ui_panel() {
    local content="$1"
    if [[ -n "$GUM" ]]; then
        "$GUM" style --border rounded --border-foreground "#5a6480" --padding "0 1" "$content"
    else
        echo "$content"
    fi
}

ui_celebrate() {
    local msg="$1"
    if [[ -n "$GUM" ]]; then
        "$GUM" style --bold --foreground "#00e5cc" "$msg"
    else
        echo -e "${SUCCESS}${BOLD}${msg}${NC}"
    fi
}

# Numpad-friendly menu: type a number to choose (no arrow keys needed)
# Usage: ui_choose "Header text" "Option A" "Option B" ...
# Returns: selected option text on stdout
# Supports gum as visual upgrade, falls back to pure bash numpad input
ui_choose() {
    local header="$1"
    shift
    local options=("$@")
    local count=${#options[@]}

    if [[ "$count" -eq 0 ]]; then
        return 1
    fi

    # Single option — auto-select
    if [[ "$count" -eq 1 ]]; then
        echo "${options[0]}"
        return 0
    fi

    # Display header and numbered options
    echo "" >&2
    echo -e "${ACCENT}${BOLD}${header}${NC}" >&2
    echo "" >&2
    for i in "${!options[@]}"; do
        local num=$((i + 1))
        echo -e "  ${CYAN}${BOLD}${num}${NC}  ${options[$i]}" >&2
    done
    echo "" >&2

    # Read numpad input
    while true; do
        echo -n -e "${MUTED}Enter number [1-${count}]:${NC} " >&2
        local input
        read -r input </dev/tty 2>/dev/null || read -r input
        # Strip whitespace
        input="${input// /}"
        if [[ "$input" =~ ^[0-9]+$ ]] && (( input >= 1 && input <= count )); then
            echo "${options[$((input - 1))]}"
            return 0
        fi
        echo -e "${WARN}  Please enter a number between 1 and ${count}${NC}" >&2
    done
}

is_shell_function() {
    local name="${1:-}"
    [[ -n "$name" ]] && declare -F "$name" >/dev/null 2>&1
}

run_with_spinner() {
    local title="$1"
    shift

    if [[ -n "$GUM" ]] && gum_is_tty && ! is_shell_function "${1:-}"; then
        "$GUM" spin --spinner dot --title "$title" -- "$@"
        return $?
    fi

    "$@"
}

run_quiet_step() {
    local title="$1"
    shift

    if [[ "$VERBOSE" == "1" ]]; then
        run_with_spinner "$title" "$@"
        return $?
    fi

    local log
    log="$(mktempfile)"

    if [[ -n "$GUM" ]] && gum_is_tty && ! is_shell_function "${1:-}"; then
        local cmd_quoted=""
        local log_quoted=""
        printf -v cmd_quoted '%q ' "$@"
        printf -v log_quoted '%q' "$log"
        if run_with_spinner "$title" bash -c "${cmd_quoted}>${log_quoted} 2>&1"; then
            return 0
        fi
    else
        if "$@" >"$log" 2>&1; then
            return 0
        fi
    fi

    ui_error "${title} failed — re-run with --verbose for details"
    if [[ -s "$log" ]]; then
        tail -n 80 "$log" >&2 || true
    fi
    return 1
}

show_install_plan() {
    ui_section "Install plan"
    ui_kv "OS" "$OS"
    ui_kv "Method" "${INSTALL_METHOD:-auto}"
    if [[ "$INSTALL_METHOD" == "git" ]]; then
        ui_kv "Install directory" "$INSTALL_DIR"
    fi
    ui_kv "Node.js minimum" "v${MIN_NODE}+"
    ui_kv "Python" "optional (3.${MIN_PYTHON_MINOR}+)"
    if [[ "${OPT_NO_COPILOT:-false}" == "true" ]]; then
        ui_kv "Copilot" "skipped (--no-copilot)"
    fi
    if [[ "$DRY_RUN" == "1" ]]; then
        ui_kv "Dry run" "yes"
    fi
}

show_footer_links() {
    local docs_url="https://kody-w.github.io/openrappter"
    if [[ -n "$GUM" ]]; then
        local content
        content="$(printf '%s\n%s' "Need help?" "Docs: ${docs_url}")"
        ui_panel "$content"
    else
        echo ""
        echo -e "Docs: ${INFO}${docs_url}${NC}"
    fi
}

# ── Taglines ────────────────────────────────────────────────
TAGLINES=()
TAGLINES+=("Your terminal just evolved — type something and let the raptor handle the busywork.")
TAGLINES+=("Welcome to the command line: where agents compile and confidence segfaults.")
TAGLINES+=("I run on caffeine, JSON5, and the audacity of \"it worked on my machine.\"")
TAGLINES+=("Gateway online — please keep hands, feet, and appendages inside the shell at all times.")
TAGLINES+=("I speak fluent bash, mild sarcasm, and aggressive tab-completion energy.")
TAGLINES+=("One CLI to rule them all, and one more restart because you changed the port.")
TAGLINES+=("If it works, it's automation; if it breaks, it's a \"learning opportunity.\"")
TAGLINES+=("Your .env is showing; don't worry, I'll pretend I didn't see it.")
TAGLINES+=("I'll do the boring stuff while you dramatically stare at the logs like it's cinema.")
TAGLINES+=("Type the command with confidence — nature will provide the stack trace if needed.")
TAGLINES+=("I can grep it, git blame it, and gently roast it — pick your coping mechanism.")
TAGLINES+=("Hot reload for config, cold sweat for deploys.")
TAGLINES+=("I'm the assistant your terminal demanded, not the one your sleep schedule requested.")
TAGLINES+=("Automation with claws: minimal fuss, maximal pinch.")
TAGLINES+=("I'm basically a Swiss Army knife, but with more opinions and fewer sharp edges.")
TAGLINES+=("Your task has been queued; your dignity has been deprecated.")
TAGLINES+=("I can't fix your code taste, but I can fix your build and your backlog.")
TAGLINES+=("I'm not magic — I'm just extremely persistent with retries and coping strategies.")
TAGLINES+=("It's not \"failing,\" it's \"discovering new ways to configure the same thing wrong.\"")
TAGLINES+=("I read logs so you can keep pretending you don't have to.")
TAGLINES+=("I'll refactor your busywork like it owes me money.")
TAGLINES+=("I'm like tmux: confusing at first, then suddenly you can't live without me.")
TAGLINES+=("If you can describe it, I can probably automate it — or at least make it funnier.")
TAGLINES+=("Your config is valid, your assumptions are not.")
TAGLINES+=("Less clicking, more shipping, fewer \"where did that file go\" moments.")
TAGLINES+=("The AI that eats other AIs. Specialization is for insects.")
TAGLINES+=("No extra API keys. No new accounts. No additional monthly bills.")
TAGLINES+=("Your data stays local. Your agents stay loyal. 🦖")
TAGLINES+=("Dual runtime. Single file agents. Zero API keys.")
TAGLINES+=("Data sloshing: because your agents deserve context, not just commands.")
TAGLINES+=("Who needs API keys when you have GitHub Copilot?")
TAGLINES+=("Shell yeah — I'm here to automate the toil and leave you the glory.")
TAGLINES+=("The raptor has entered the chat. Your workflow will never be the same.")
TAGLINES+=("Local-first AI that actually remembers things. Revolutionary, we know.")
TAGLINES+=("pip install was so last season. curl | bash is the new hotness.")
TAGLINES+=("npm install -g openrappter — because you deserve nice things.")
TAGLINES+=("One command to install, zero commands to regret.")
TAGLINES+=("I'm not saying I'm better than your last framework, but… actually yes, I am.")
TAGLINES+=("Installing globally because commitment issues are for other packages.")
TAGLINES+=("Your PATH is about to get a lot more interesting.")
TAGLINES+=("Build tools? I'll handle those. You just sit there and look productive.")
TAGLINES+=("Gateway restart? More like gateway glow-up.")
TAGLINES+=("I auto-detect your install method. I'm basically psychic, but for shells.")
TAGLINES+=("npm or git? Why not both? (But npm is faster, just saying.)")
TAGLINES+=("The installer that installs installers. Wait, no — just the one you need.")
TAGLINES+=("Conflict resolution: not just for diplomats anymore.")
TAGLINES+=("Doctor's orders: your config needs a checkup after every upgrade.")

HOLIDAY_NEW_YEAR="New Year's Day: New year, new config — same old EADDRINUSE, but this time we resolve it like grown-ups."
HOLIDAY_LUNAR_NEW_YEAR="Lunar New Year: May your builds be lucky, your branches prosperous, and your merge conflicts chased away with fireworks."
HOLIDAY_CHRISTMAS="Christmas: Ho ho ho — Santa's little raptor-sistant is here to ship joy, roll back chaos, and stash the keys safely."
HOLIDAY_EID="Eid al-Fitr: Celebration mode: queues cleared, tasks completed, and good vibes committed to main with clean history."
HOLIDAY_DIWALI="Diwali: Let the logs sparkle and the bugs flee — today we light up the terminal and ship with pride."
HOLIDAY_EASTER="Easter: I found your missing environment variable — consider it a tiny CLI egg hunt with fewer jellybeans."
HOLIDAY_HANUKKAH="Hanukkah: Eight nights, eight retries, zero shame — may your gateway stay lit and your deployments stay peaceful."
HOLIDAY_HALLOWEEN="Halloween: Spooky season: beware haunted dependencies, cursed caches, and the ghost of node_modules past."
HOLIDAY_THANKSGIVING="Thanksgiving: Grateful for stable ports, working DNS, and an agent that reads the logs so nobody has to."
HOLIDAY_VALENTINES="Valentine's Day: Roses are typed, violets are piped — I'll automate the chores so you can spend time with humans."

append_holiday_taglines() {
    local today
    local month_day
    today="$(date -u +%Y-%m-%d 2>/dev/null || date +%Y-%m-%d)"
    month_day="$(date -u +%m-%d 2>/dev/null || date +%m-%d)"

    case "$month_day" in
        "01-01") TAGLINES+=("$HOLIDAY_NEW_YEAR") ;;
        "02-14") TAGLINES+=("$HOLIDAY_VALENTINES") ;;
        "10-31") TAGLINES+=("$HOLIDAY_HALLOWEEN") ;;
        "12-25") TAGLINES+=("$HOLIDAY_CHRISTMAS") ;;
    esac

    case "$today" in
        "2025-01-29"|"2026-02-17"|"2027-02-06") TAGLINES+=("$HOLIDAY_LUNAR_NEW_YEAR") ;;
        "2025-03-30"|"2025-03-31"|"2026-03-20"|"2027-03-10") TAGLINES+=("$HOLIDAY_EID") ;;
        "2025-10-20"|"2026-11-08"|"2027-10-28") TAGLINES+=("$HOLIDAY_DIWALI") ;;
        "2025-04-20"|"2026-04-05"|"2027-03-28") TAGLINES+=("$HOLIDAY_EASTER") ;;
        "2025-11-27"|"2026-11-26"|"2027-11-25") TAGLINES+=("$HOLIDAY_THANKSGIVING") ;;
        "2025-12-15"|"2025-12-16"|"2025-12-17"|"2025-12-18"|"2025-12-19"|"2025-12-20"|"2025-12-21"|"2025-12-22"|"2026-12-05"|"2026-12-06"|"2026-12-07"|"2026-12-08"|"2026-12-09"|"2026-12-10"|"2026-12-11"|"2026-12-12"|"2027-12-25"|"2027-12-26"|"2027-12-27"|"2027-12-28"|"2027-12-29"|"2027-12-30"|"2027-12-31"|"2028-01-01") TAGLINES+=("$HOLIDAY_HANUKKAH") ;;
    esac
}

pick_tagline() {
    append_holiday_taglines
    local count=${#TAGLINES[@]}
    if [[ "$count" -eq 0 ]]; then
        echo "$DEFAULT_TAGLINE"
        return
    fi
    if [[ -n "${OPENRAPPTER_TAGLINE_INDEX:-}" ]]; then
        if [[ "${OPENRAPPTER_TAGLINE_INDEX}" =~ ^[0-9]+$ ]]; then
            local idx=$((OPENRAPPTER_TAGLINE_INDEX % count))
            echo "${TAGLINES[$idx]}"
            return
        fi
    fi
    local idx=$((RANDOM % count))
    echo "${TAGLINES[$idx]}"
}

TAGLINE=$(pick_tagline)

# ── Configuration ───────────────────────────────────────────
DRY_RUN=${OPENRAPPTER_DRY_RUN:-0}
VERBOSE="${OPENRAPPTER_VERBOSE:-0}"
OPENRAPPTER_USE_GUM="${OPENRAPPTER_USE_GUM:-auto}"
HELP=0

REPO_URL="https://github.com/kody-w/openrappter.git"
# One folder has one name here: "$HOME/.openrappter/" and "." while standing in it are the same home, and are kept the same way.
full_path() (
    set -f
    case "$1" in /*) path="$1" ;; *) path="$PWD/$1" ;; esac
    out=""
    IFS=/
    for part in $path; do
        case "$part" in ''|.) ;; ..) out="${out%/*}" ;; *) out="$out/$part" ;; esac
    done
    printf '%s\n' "${out:-/}"
)
INSTALL_DIR="$(full_path "${OPENRAPPTER_HOME:-$HOME/.openrappter}")"
# Where settings, sign-in and logs belong. The program itself can lie one deeper, in source/, beside what was there before.
HOME_BESIDE=""
the_home() { printf '%s\n' "${HOME_BESIDE:-$INSTALL_DIR}"; }
MIN_NODE=20
MIN_PYTHON_MINOR=10
BIN_NAME="openrappter"
PACK_PORT=""
NPM_PACKAGE="openrappter"

# Keep in step with keeper/src/brainstem.rs (RAR Keeper).
BRAINSTEM_COMMIT="542ad72fc6a0af9f83b9f7115f91ba4af804a71f"
BRAINSTEM_SHA256="cc586dd1752520d05fbff99a637eef308bb7051ffae457b7d037aa0574341794"
BRAINSTEM_TAG="brainstem-v0.6.16"
BRAINSTEM_READY=false

# Install method: "npm", "git", or "" (auto-detect/prompt)
INSTALL_METHOD="${OPENRAPPTER_INSTALL_METHOD:-}"
OPT_NO_PROMPT="${OPENRAPPTER_NO_PROMPT:-false}"
OPT_SET_NPM_PREFIX=false
OPT_JOIN=false
OPT_FORCE=false
JOIN_HOST=""

print_usage() {
    cat <<EOF
OpenRappter installer (macOS + Linux)

Usage:
  curl -fsSL https://kody-w.github.io/openrappter/install.sh | bash
  curl -fsSL https://kody-w.github.io/openrappter/install.sh | bash -s -- [options]

Options:
  --join [host[:port]]               Install and join a pack using phone cards
  --force                            Override a live lease or open gateway card
  --method npm|git                   Install method (default: npm)
  --dir <path>                       Install directory for git method (default: ~/.openrappter)
  --dry-run                          Print what would happen (no changes)
  --verbose                          Print debug output
  --no-prompt                        Non-interactive mode (CI/automation)
  --set-npm-prefix                   Force npm prefix fix (Linux EACCES workaround)
  --gum                              Force gum UI if possible
  --no-gum                           Disable gum UI
  --no-brainstem                     Skip global Brainstem installation
  --no-copilot                       Skip Copilot setup entirely
  --no-onboard                       Skip onboard wizard
  --help, -h                         Show this help

Environment variables:
  OPENRAPPTER_HOME=...              Install directory (default: ~/.openrappter)
  OPENRAPPTER_INSTALL_METHOD=npm|git Install method override
  OPENRAPPTER_VERSION=1.4.0         Pin specific version (npm method)
  OPENRAPPTER_BETA=1                Install @beta tag (npm method)
  OPENRAPPTER_NO_PROMPT=true        Non-interactive mode
  OPENRAPPTER_NO_BRAINSTEM=1        Skip global Brainstem installation
  OPENRAPPTER_BRAINSTEM_WAIT=600    Seconds to wait for Brainstem startup
  OPENRAPPTER_DRY_RUN=1             Dry run mode
  OPENRAPPTER_VERBOSE=1             Verbose output
  OPENRAPPTER_USE_GUM=auto|1|0      Default: auto (try gum on interactive TTY)
  SHARP_IGNORE_GLOBAL_LIBVIPS=1     Skip global libvips download (set automatically)

Examples:
  curl -fsSL https://kody-w.github.io/openrappter/install.sh | bash
  curl -fsSL https://kody-w.github.io/openrappter/install.sh | bash -s -- --method npm
  curl -fsSL https://kody-w.github.io/openrappter/install.sh | bash -s -- --method git --verbose
  curl -fsSL https://kody-w.github.io/openrappter/install.sh | bash -s -- --no-prompt --no-copilot
EOF
}

parse_args() {
    while [[ $# -gt 0 ]]; do
        case "$1" in
            --force) OPT_FORCE=true; shift ;;
            --join)
                OPT_JOIN=true
                OPT_NO_PROMPT=true
                shift
                if [[ $# -gt 0 && "$1" != -* ]]; then JOIN_HOST="$1"; shift; fi
                ;;
            --method)
                INSTALL_METHOD="$2"
                shift 2
                ;;
            --no-prompt)
                OPT_NO_PROMPT=true
                shift
                ;;
            --set-npm-prefix)
                OPT_SET_NPM_PREFIX=true
                shift
                ;;
            --dry-run)
                DRY_RUN=1
                shift
                ;;
            --verbose)
                VERBOSE=1
                shift
                ;;
            --gum)
                OPENRAPPTER_USE_GUM=1
                shift
                ;;
            --no-gum)
                OPENRAPPTER_USE_GUM=0
                shift
                ;;
            --no-onboard)
                OPT_NO_ONBOARD=true
                shift
                ;;
            --no-brainstem)
                OPENRAPPTER_NO_BRAINSTEM=1
                shift
                ;;
            --no-copilot)
                OPT_NO_COPILOT=true
                shift
                ;;
            --dir)
                if [[ -z "${2:-}" ]]; then ui_error "--dir needs a folder"; exit 2; fi
                INSTALL_DIR="$(full_path "$2")"
                shift 2
                ;;
            --help|-h)
                HELP=1
                shift
                ;;
            *)
                shift
                ;;
        esac
    done
}

configure_verbose() {
    if [[ "$VERBOSE" != "1" ]]; then
        return 0
    fi
    set -x
}

# ── OS & Tooling ────────────────────────────────────────────
is_root() {
    [[ "$(id -u)" -eq 0 ]]
}

maybe_sudo() {
    if is_root; then
        if [[ "${1:-}" == "-E" ]]; then
            shift
        fi
        "$@"
    else
        sudo -n "$@"
    fi
}

require_sudo() {
    if [[ "$OS" != "linux" ]]; then
        return 0
    fi
    if is_root; then
        return 0
    fi
    if command -v sudo &> /dev/null && sudo -n true >/dev/null 2>&1; then
        return 0
    fi
    ui_error "No non-interactive sudo. Ask an administrator to install $1 on this machine, then rerun the installer."
    exit 1
}

refresh_shell_command_cache() {
    hash -r 2>/dev/null || true
}

# ── Homebrew (macOS) ────────────────────────────────────────
install_homebrew() {
    if [[ "$OS" == "macos" ]]; then
        # Already installed but not on PATH (cron, launchd, a bare shell): use it, never install it again.
        if ! command -v brew &> /dev/null; then
            local existing
            for existing in ${OPENRAPPTER_BREW_CANDIDATES:-/opt/homebrew/bin/brew /usr/local/bin/brew}; do
                if [[ -x "$existing" ]]; then
                    eval "$("$existing" shellenv)"
                    break
                fi
            done
        fi
        if ! command -v brew &> /dev/null; then
            [[ "${1:-}" == "discover" ]] && return 0
            if [[ "$DRY_RUN" == "1" ]]; then
                ui_info "Homebrew not found: would install it (dry run, nothing changed)"
                return 0
            fi
            ui_info "Homebrew not found, installing"
            # Homebrew only helps install Node.js. Without a terminal (curl | bash) or an admin password it cannot be
            # installed; carry on, and Node.js falls back to a version manager or a direct download (no admin needed).
            if ! run_quiet_step "Installing Homebrew" run_remote_bash "https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh"; then
                ui_warn "Homebrew could not be installed (it needs an admin password); continuing without it"
                return 0
            fi

            if [[ -f "/opt/homebrew/bin/brew" ]]; then
                eval "$(/opt/homebrew/bin/brew shellenv)"
            elif [[ -f "/usr/local/bin/brew" ]]; then
                eval "$(/usr/local/bin/brew shellenv)"
            fi
            ui_success "Homebrew installed"
        else
            ui_success "Homebrew already installed"
        fi
    fi
}

# ── Node.js ─────────────────────────────────────────────────
get_node_major() {
    if command -v node &>/dev/null; then
        node --version 2>/dev/null | sed 's/^v//' | cut -d. -f1
    else
        echo "0"
    fi
}

filter_wsl_path() {
    if [[ -n "${WSL_DISTRO_NAME:-}${WSL_INTEROP:-}" ]] || grep -qi microsoft /proc/sys/kernel/osrelease 2>/dev/null; then
        is_wsl=true
        local dir clean=""
        local -a dirs
        IFS=: read -ra dirs <<< "$PATH"
        for dir in "${dirs[@]}"; do
            [[ "$dir" == /mnt/* ]] && continue
            clean="${clean:+$clean:}$dir"
        done
        export PATH="$clean"
    fi
}

use_node_dir() {
    local dir="$1" ver
    [[ "${is_wsl:-false}" == true && "$dir" == /mnt/* ]] && return 1
    [[ -x "$dir/node" && -x "$dir/npm" ]] || return 1
    ver="$("$dir/node" --version 2>/dev/null)" || return 1
    [[ "$ver" =~ ^v([0-9]+)\. ]] || return 1
    [[ "${BASH_REMATCH[1]}" -ge "$MIN_NODE" ]] || return 1
    # npm's env shebang must resolve to the same Node we just checked.
    if [[ "${check_npm:-true}" == true ]]; then
        PATH="$dir:$PATH" "$dir/npm" --version >/dev/null 2>&1 || return 1
    fi
    export PATH="$dir:$PATH"
}

verify_node_version() {
    local dir
    local -a dirs
    filter_wsl_path
    IFS=: read -ra dirs <<< "$PATH"
    for dir in "${dirs[@]}"; do
        [[ "$dir" == /* ]] && use_node_dir "$dir" && return 0
    done
    return 1
}

find_node() {
    local dir
    filter_wsl_path
    use_node_dir "$INSTALL_DIR/node/bin" && return 0
    verify_node_version && return 0
    source_nvm_if_present
    source_fnm_if_present
    verify_node_version && return 0
    for dir in "$INSTALL_DIR"/tools/node-v*/bin "$HOME/.local/bin" /usr/local/bin /opt/homebrew/bin \
        /opt/homebrew/opt/node@"$MIN_NODE"/bin /usr/local/opt/node@"$MIN_NODE"/bin \
        "$HOME/.volta/bin" "${MISE_DATA_DIR:-$HOME/.local/share/mise}/shims"; do
        use_node_dir "$dir" && return 0
    done
    return 1
}

check_node() {
    if find_node; then
        node_result
        return 0
    fi
    ui_info "No matching Node.js ${MIN_NODE}+ and npm found"
    return 1
}

node_result() {
    local node_dir
    node_dir="$(command -v node)"
    node_dir="${node_dir%/*}"
    ui_success "Node $(node --version) in ${node_dir/#$HOME/\~}"
}

install_node() {
    if [[ "$DRY_RUN" == "1" ]]; then
        ui_info "Node.js ${MIN_NODE}+ not found: would install it (dry run, nothing changed) from a verified nodejs.org tarball into $INSTALL_DIR/node"
        return 0
    fi

    if install_node_tarball; then
        return 0
    fi

    ui_warn "Direct Node.js download unavailable; trying version managers"
    if try_version_managers; then
        return 0
    fi

    if [[ "$OS" == "macos" ]]; then
        install_homebrew
        if command -v brew &>/dev/null; then
            ui_info "Installing Node.js via Homebrew"
            if run_quiet_step "Installing node@${MIN_NODE}" brew install "node@${MIN_NODE}"; then
                brew link "node@${MIN_NODE}" --overwrite --force 2>/dev/null || true
                refresh_shell_command_cache
                if verify_node_version; then
                    ui_success "Node.js $(node --version) installed via Homebrew"
                    return 0
                fi
            fi
            ui_info "Homebrew install didn't produce a usable Node — trying next method"
        fi
    elif [[ "$OS" == "linux" ]]; then
        local nodesource_ok=false
        if command -v apt-get &>/dev/null; then
            ui_info "Installing Node.js via NodeSource (apt)"
            require_sudo "Node.js ${MIN_NODE}+ and npm together"
            local tmp
            tmp="$(mktempfile)"
            if download_file "https://deb.nodesource.com/setup_${MIN_NODE}.x" "$tmp" 2>/dev/null; then
                if is_root; then
                    run_quiet_step "Configuring NodeSource repository" bash "$tmp" && \
                    run_quiet_step "Installing Node.js" apt-get install -y -qq nodejs && nodesource_ok=true
                else
                    run_quiet_step "Configuring NodeSource repository" sudo -n -E bash "$tmp" && \
                    run_quiet_step "Installing Node.js" sudo -n apt-get install -y -qq nodejs && nodesource_ok=true
                fi
            fi
        elif command -v dnf &>/dev/null; then
            ui_info "Installing Node.js via NodeSource (dnf)"
            require_sudo "Node.js ${MIN_NODE}+ and npm together"
            local tmp
            tmp="$(mktempfile)"
            if download_file "https://rpm.nodesource.com/setup_${MIN_NODE}.x" "$tmp" 2>/dev/null; then
                if is_root; then
                    run_quiet_step "Configuring NodeSource repository" bash "$tmp" && \
                    run_quiet_step "Installing Node.js" dnf install -y -q nodejs && nodesource_ok=true
                else
                    run_quiet_step "Configuring NodeSource repository" sudo -n bash "$tmp" && \
                    run_quiet_step "Installing Node.js" sudo -n dnf install -y -q nodejs && nodesource_ok=true
                fi
            fi
        elif command -v yum &>/dev/null; then
            ui_info "Installing Node.js via NodeSource (yum)"
            require_sudo "Node.js ${MIN_NODE}+ and npm together"
            local tmp
            tmp="$(mktempfile)"
            if download_file "https://rpm.nodesource.com/setup_${MIN_NODE}.x" "$tmp" 2>/dev/null; then
                if is_root; then
                    run_quiet_step "Configuring NodeSource repository" bash "$tmp" && \
                    run_quiet_step "Installing Node.js" yum install -y -q nodejs && nodesource_ok=true
                else
                    run_quiet_step "Configuring NodeSource repository" sudo -n bash "$tmp" && \
                    run_quiet_step "Installing Node.js" sudo -n yum install -y -q nodejs && nodesource_ok=true
                fi
            fi
        fi

        if [[ "$nodesource_ok" == "true" ]]; then
            refresh_shell_command_cache
            if verify_node_version; then
                ui_success "Node.js $(node --version) installed via NodeSource"
                return 0
            fi
        fi
        ui_info "NodeSource install didn't succeed — trying next method"
    fi

    # Try fresh nvm install
    ui_info "Trying Node.js installation via nvm (fresh install)"
    if install_node_nvm 2>/dev/null; then
        refresh_shell_command_cache
        if verify_node_version; then
            return 0
        fi
    fi

    # All methods failed — give a helpful error
    ui_error "Could not install Node.js v${MIN_NODE}+"
    echo ""
    echo "  Detected node: $(command -v node 2>/dev/null || echo 'not found')"
    echo "  Node version:  $(node --version 2>/dev/null || echo 'unknown')"
    echo "  PATH: $PATH"
    echo ""
    echo "  Manual install options:"
    echo "    https://nodejs.org/en/download"
    echo "    nvm install ${MIN_NODE}"
    echo "    brew install node@${MIN_NODE}"
    echo "    fnm install ${MIN_NODE}"
    echo "    volta install node@${MIN_NODE}"
    exit 1
}

install_node_nvm() {
    if [[ ! -d "$HOME/.nvm" ]]; then
        run_quiet_step "Installing nvm" run_remote_bash "https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh"
    fi

    export NVM_DIR="$HOME/.nvm"
    # shellcheck disable=SC1091
    [[ -s "$NVM_DIR/nvm.sh" ]] && . "$NVM_DIR/nvm.sh"

    nvm install "$MIN_NODE" --default
    nvm use "$MIN_NODE"
    ui_success "Node.js $(node --version) installed via nvm"
}

# ── Version Manager Detection ───────────────────────────────
source_nvm_if_present() {
    if [[ -s "$HOME/.nvm/nvm.sh" ]]; then
        export NVM_DIR="$HOME/.nvm"
        # shellcheck disable=SC1091
        . "$NVM_DIR/nvm.sh" 2>/dev/null || true
    fi
}

source_fnm_if_present() {
    if command -v fnm &>/dev/null; then
        eval "$(fnm env 2>/dev/null)" || true
    fi
}

try_version_managers() {
    # Try nvm
    if [[ -s "$HOME/.nvm/nvm.sh" ]]; then
        ui_info "Found nvm — trying to install Node.js v${MIN_NODE}"
        source_nvm_if_present
        if nvm install "$MIN_NODE" --default 2>/dev/null && nvm use "$MIN_NODE" 2>/dev/null; then
            refresh_shell_command_cache
            if verify_node_version; then
                ui_success "Node.js $(node --version) activated via nvm"
                return 0
            fi
        fi
        ui_info "nvm install didn't produce a usable Node — trying next method"
    fi

    # Try fnm
    if command -v fnm &>/dev/null; then
        ui_info "Found fnm — trying to install Node.js v${MIN_NODE}"
        if fnm install "$MIN_NODE" 2>/dev/null && fnm use "$MIN_NODE" 2>/dev/null && fnm default "$MIN_NODE" 2>/dev/null; then
            source_fnm_if_present
            refresh_shell_command_cache
            if verify_node_version; then
                ui_success "Node.js $(node --version) activated via fnm"
                return 0
            fi
        fi
        ui_info "fnm install didn't produce a usable Node — trying next method"
    fi

    # Try volta
    if command -v volta &>/dev/null; then
        ui_info "Found volta — trying to install Node.js v${MIN_NODE}"
        if volta install "node@${MIN_NODE}" 2>/dev/null; then
            refresh_shell_command_cache
            if verify_node_version; then
                ui_success "Node.js $(node --version) activated via volta"
                return 0
            fi
        fi
        ui_info "volta install didn't produce a usable Node — trying next method"
    fi

    # Try mise (formerly rtx)
    if command -v mise &>/dev/null; then
        ui_info "Found mise — trying to install Node.js v${MIN_NODE}"
        if mise install "node@${MIN_NODE}" 2>/dev/null && mise use --global "node@${MIN_NODE}" 2>/dev/null; then
            eval "$(mise env 2>/dev/null)" || true
            refresh_shell_command_cache
            if verify_node_version; then
                ui_success "Node.js $(node --version) activated via mise"
                return 0
            fi
        fi
        ui_info "mise install didn't produce a usable Node — trying next method"
    fi

    # Try asdf
    if command -v asdf &>/dev/null; then
        ui_info "Found asdf — trying to install Node.js v${MIN_NODE}"
        if asdf plugin add nodejs 2>/dev/null; then true; fi
        if asdf install nodejs "$MIN_NODE" 2>/dev/null && asdf global nodejs "$MIN_NODE" 2>/dev/null; then
            refresh_shell_command_cache
            if verify_node_version; then
                ui_success "Node.js $(node --version) activated via asdf"
                return 0
            fi
        fi
        ui_info "asdf install didn't produce a usable Node — trying next method"
    fi

    return 1
}

# ── Direct Node.js tarball download ─────────────────────────
NODE_TARBALL_VERSION="${OPENRAPPTER_NODE_VERSION:-22.14.0}"

install_node_tarball() {
    local node_ver="$NODE_TARBALL_VERSION"
    local os_name arch_name
    os_name="$(uname -s | tr '[:upper:]' '[:lower:]')"
    arch_name="$(detect_arch)"

    local tarball="node-v${node_ver}-${os_name}-${arch_name}.tar.xz"
    local url="https://nodejs.org/dist/v${node_ver}/${tarball}"
    local node_dir="$INSTALL_DIR/node"

    ui_info "Downloading Node.js v${node_ver} from nodejs.org into $node_dir"

    local tmp_tar shasums_tmp
    tmp_tar="$(mktemp)" || return 1
    TMPFILES+=("$tmp_tar")
    shasums_tmp="$(mktemp)" || return 1
    TMPFILES+=("$shasums_tmp")

    # Try .tar.xz first, fall back to .tar.gz
    local use_xz=true
    if ! command -v xz &>/dev/null; then
        use_xz=false
    fi
    if [[ "$use_xz" == "true" ]]; then
        if ! download_file "$url" "$tmp_tar" 2>/dev/null; then
            use_xz=false
        fi
    fi
    if [[ "$use_xz" == "false" ]]; then
        tarball="node-v${node_ver}-${os_name}-${arch_name}.tar.gz"
        url="https://nodejs.org/dist/v${node_ver}/${tarball}"
        if ! download_file "$url" "$tmp_tar"; then
            ui_error "Failed to download Node.js tarball"
            return 1
        fi
    fi

    # Verify SHA-256
    local expected_sha
    if ! download_file "https://nodejs.org/dist/v${node_ver}/SHASUMS256.txt" "$shasums_tmp" ||
       ! expected_sha="$(awk -v name="$tarball" '$2 == name {print $1}' "$shasums_tmp")" ||
       [[ ! "$expected_sha" =~ ^[[:xdigit:]]{64}$ ]] ||
       ! printf '%s  %s\n' "$expected_sha" "$tmp_tar" | verify_sha256sum_file -; then
        ui_error "Could not verify SHA-256 for $tarball; refusing to extract it"
        return 1
    fi
    ui_success "Node.js checksum verified"

    mkdir -p "$node_dir" || return 1
    if [[ "$use_xz" == "true" ]]; then
        if ! tar -xJf "$tmp_tar" -C "$node_dir" --strip-components=1 2>/dev/null; then
            ui_error "Failed to extract Node.js tarball (.tar.xz)"
            return 1
        fi
    else
        if ! tar -xzf "$tmp_tar" -C "$node_dir" --strip-components=1 2>/dev/null; then
            ui_error "Failed to extract Node.js tarball (.tar.gz)"
            return 1
        fi
    fi

    if use_node_dir "$node_dir/bin"; then
        node_result
        return 0
    fi

    ui_error "Node.js tarball extracted but Node.js ${MIN_NODE}+ and npm are not usable"
    return 1
}

# ── npm prefix fix (Linux EACCES) ───────────────────────────
fix_npm_prefix_if_needed() {
    if [[ "$OS" != "linux" ]]; then
        return 0
    fi
    if is_root; then
        return 0
    fi

    local npm_prefix
    npm_prefix="$(npm config get prefix 2>/dev/null || true)"

    if [[ -n "$npm_prefix" && ! -w "$npm_prefix" ]]; then
        local new_prefix="$HOME/.npm-global"
        ui_info "npm prefix $npm_prefix is not writable — switching to $new_prefix"
        mkdir -p "$new_prefix"
        npm config set prefix "$new_prefix" 2>/dev/null || true
        ensure_path "$new_prefix/bin"
    fi
}

# ── Installation Method Detection ───────────────────────────
detect_existing_install() {
    # The npm prefix itself may contain ".openrappter" even on a fresh install.
    if npm list -g --depth=0 openrappter >/dev/null 2>&1; then
        echo "npm"
        return 0
    fi

    # Check for git clone install
    if [[ -e "$INSTALL_DIR/.git" ]]; then
        echo "git"
        return 0
    fi

    echo "none"
}

choose_install_method() {
    # Already set via --method flag or env var
    if [[ -n "$INSTALL_METHOD" ]]; then
        case "$INSTALL_METHOD" in
            npm|git) return 0 ;;
            *)
                ui_error "Invalid install method: $INSTALL_METHOD (use 'npm' or 'git')"
                exit 1
                ;;
        esac
    fi

    local existing
    existing="$(detect_existing_install)"

    # No existing install — default to git (npm publish paused)
    if [[ "$existing" == "none" ]]; then
        INSTALL_METHOD="git"
        return 0
    fi

    # Existing install found — match it (or prompt)
    if [[ "$OPT_NO_PROMPT" == "true" ]]; then
        INSTALL_METHOD="$existing"
        ui_info "Existing $existing install detected, upgrading via $existing (--no-prompt)"
        return 0
    fi

    if [[ -n "$GUM" ]] && gum_is_tty; then
        ui_info "Existing $existing install detected"
        local choice
        choice="$(ui_choose "Install method:" "npm" "git")" || true
        case "$choice" in
            npm) INSTALL_METHOD="npm" ;;
            git) INSTALL_METHOD="git" ;;
            *) INSTALL_METHOD="$existing" ;;
        esac
    else
        # No TTY, default to matching existing
        INSTALL_METHOD="$existing"
        ui_info "Existing $existing install detected, upgrading in-place"
    fi
}

# ── Build Tools (Linux native modules) ─────────────────────
ensure_build_tools() {
    if [[ "$OS" != "linux" ]]; then
        return 0
    fi

    if command -v g++ &>/dev/null && command -v make &>/dev/null; then
        return 0
    fi

    if ! is_root; then
        ui_warn "Using npm prebuilt binaries. If a native module must compile, ask an administrator to install make and a C++ compiler (build-essential on Ubuntu), then retry."
        return 0
    fi

    if [[ "$DRY_RUN" == "1" ]]; then
        ui_info "Build tools not found: would install them (dry run, nothing changed)"
        return 0
    fi

    ui_info "Installing build tools for native modules"
    if command -v apt-get &>/dev/null; then
        run_quiet_step "Installing build-essential" apt-get install -y -qq build-essential
    elif command -v dnf &>/dev/null; then
        run_quiet_step "Installing Development Tools" dnf groupinstall -y -q "Development Tools"
    elif command -v yum &>/dev/null; then
        run_quiet_step "Installing Development Tools" yum groupinstall -y -q "Development Tools"
    elif command -v apk &>/dev/null; then
        run_quiet_step "Installing build-base" apk add --no-cache build-base
    else
        ui_warn "Could not detect package manager for build tools — native modules may fail"
        return 0
    fi

    ui_success "Build tools installed"
}

# ── npm Global Install ─────────────────────────────────────
install_via_npm() {
    # The app only brings what is missing. One that npm put beside this Node.js stays as it is, whatever its version.
    local there
    if [[ "${OPENRAPPTER_ONLY_IF_MISSING:-0}" == "1" ]]; then
        there="$(npm config get prefix 2>/dev/null)/bin/openrappter"
        if [[ -e "$there" ]]; then
            ui_success "openrappter binary found at $there"
            return 0
        fi
    fi
    ui_info "Installing openrappter via npm (global)"

    # Determine version spec
    local pkg_spec="$NPM_PACKAGE"
    if [[ -n "${OPENRAPPTER_VERSION:-}" ]]; then
        pkg_spec="${NPM_PACKAGE}@${OPENRAPPTER_VERSION}"
    elif [[ "${OPENRAPPTER_BETA:-0}" == "1" ]]; then
        pkg_spec="${NPM_PACKAGE}@beta"
    fi

    # Fix npm prefix if needed (Linux EACCES)
    if [[ "$OPT_SET_NPM_PREFIX" == "true" ]]; then
        fix_npm_prefix_if_needed
    else
        fix_npm_prefix_if_needed
    fi

    # Attempt install
    if retry 3 2 run_quiet_step "Installing $pkg_spec" npm install -g "$pkg_spec" --no-fund --no-audit; then
        ui_success "npm install succeeded"
    else
        # Retry with build tools if it looks like a gyp error
        ui_warn "npm install failed — checking if build tools are needed"
        ensure_build_tools
        if retry 2 3 run_quiet_step "Retrying $pkg_spec" npm install -g "$pkg_spec" --no-fund --no-audit; then
            ui_success "npm install succeeded (after build tools)"
        else
            ui_error "npm install -g $pkg_spec failed after retries"
            echo "  Try manually: npm install -g $pkg_spec"
            echo "  Or use git method: curl ... | bash -s -- --method git"
            exit 1
        fi
    fi

    refresh_shell_command_cache

    # The private npm bin is already on this process's PATH, not the next shell's.
    if [[ "${PATH%%:*}" == "$INSTALL_DIR/node/bin" ]]; then
        ensure_path "$INSTALL_DIR/node/bin"
    fi
    # Its place is always named: whoever started this may not have Node.js on the path (an app opened by a click).
    local npm_bin_dir
    npm_bin_dir="$(npm config get prefix 2>/dev/null)/bin"
    if [[ -x "$npm_bin_dir/openrappter" ]]; then
        [[ ":$PATH:" == *":$npm_bin_dir:"* ]] || ensure_path "$npm_bin_dir"
        ui_success "openrappter binary found at $npm_bin_dir/openrappter"
    elif command -v openrappter &>/dev/null; then
        ui_success "openrappter binary found at $(command -v openrappter)"
    else
        ui_warn "openrappter binary not found on PATH — you may need to restart your shell"
    fi
}

keep_launcher() {
    local file="$1" digest version
    digest="$(node -e 'console.log(require("crypto").createHash("sha256").update(require("fs").readFileSync(process.argv[1])).digest("hex"))' "$file")" || return 1
    version="$file@${digest:0:12}"
    if [[ -e "$version" ]]; then
        cmp -s "$file" "$version" || return 1
    else
        cp -p "$file" "$version" || return 1
    fi
    echo "Kept previous launcher at $version" >&2
}

resolve_npm_conflicts() {
    local bin_dir
    bin_dir="$(get_bin_dir)"

    # Remove stale launcher script from a previous git install
    # (npm creates its own symlink via package.json "bin")
    if [[ "$INSTALL_METHOD" == "npm" && -f "$bin_dir/$BIN_NAME" ]]; then
        # Check if it's our handwritten launcher (not an npm symlink)
        if [[ ! -L "$bin_dir/$BIN_NAME" ]] && grep -q "openrappter launcher" "$bin_dir/$BIN_NAME" 2>/dev/null; then
            keep_launcher "$bin_dir/$BIN_NAME" || return 1
            rm "$bin_dir/$BIN_NAME"
            # npm makes these itself, and stops when one is there.
            local name
            for name in raptr airaptr; do
                if [[ "$(readlink "$bin_dir/$name" 2>/dev/null || true)" == "$BIN_NAME" ]]; then rm "$bin_dir/$name"; fi
            done
        fi
    fi
}

# ── Doctor/Migration ────────────────────────────────────────
run_doctor_if_available() {
    local bin
    bin="$(resolve_openrappter_bin 2>/dev/null || true)"
    if [[ -z "$bin" ]]; then
        return 0
    fi

    # Best-effort doctor run (non-fatal)
    if "$bin" doctor --json >/dev/null 2>&1; then
        ui_success "Doctor check passed"
    else
        ui_info "Doctor check skipped (not available or non-fatal issue)"
    fi
}

# ── Git ─────────────────────────────────────────────────────
check_git() {
    if command -v git &> /dev/null; then
        ui_success "Git already installed"
        return 0
    fi
    ui_info "Git not found, installing it now"
    return 1
}

install_git() {
    if [[ "$OS" == "macos" ]]; then
        run_quiet_step "Installing Git" brew install git
    elif [[ "$OS" == "linux" ]]; then
        require_sudo "Git (git)"
        if command -v apt-get &> /dev/null; then
            if is_root; then
                run_quiet_step "Updating package index" apt-get update -qq
                run_quiet_step "Installing Git" apt-get install -y -qq git
            else
                run_quiet_step "Updating package index" sudo -n apt-get update -qq
                run_quiet_step "Installing Git" sudo -n apt-get install -y -qq git
            fi
        elif command -v dnf &> /dev/null; then
            if is_root; then
                run_quiet_step "Installing Git" dnf install -y -q git
            else
                run_quiet_step "Installing Git" sudo -n dnf install -y -q git
            fi
        elif command -v yum &> /dev/null; then
            if is_root; then
                run_quiet_step "Installing Git" yum install -y -q git
            else
                run_quiet_step "Installing Git" sudo -n yum install -y -q git
            fi
        else
            ui_error "Could not detect package manager for Git"
            exit 1
        fi
    fi
    ui_success "Git installed"
}

# ── Python (optional) ──────────────────────────────────────
python_cmd_meets_min() {
    local cmd="$1"
    local ver major minor

    command -v "$cmd" &>/dev/null || return 1
    ver="$("$cmd" -c 'import sys; print(f"{sys.version_info.major}.{sys.version_info.minor}")' 2>/dev/null || true)"
    major="${ver%%.*}"
    minor="${ver#*.}"

    [[ "$major" -ge 3 ]] 2>/dev/null && [[ "$minor" -ge "$MIN_PYTHON_MINOR" ]] 2>/dev/null
}

get_python_cmd() {
    local cmd
    # Check generic shims first, then versioned binaries commonly installed by
    # Homebrew/pyenv when the system python3 is older than our minimum.
    for cmd in python3 python3.14 python3.13 python3.12 python3.11 python3.10 python; do
        if python_cmd_meets_min "$cmd"; then
            echo "$cmd"
            return 0
        fi
    done
    echo ""
}

get_python_version() {
    local cmd
    cmd="$(get_python_cmd)"
    if [[ -n "$cmd" ]]; then
        "$cmd" --version 2>&1 | sed 's/Python //' | head -1
    else
        echo "0.0.0"
    fi
}

check_python_meets_min() {
    [[ -n "$(get_python_cmd)" ]]
}

ensure_venv() {
    local python="$1" dir="$2" bootstrap
    local commit=3897b07008457fda1295d51757966f9190d612b1
    local sha=5e94c07a6edd97b0253953e677990add4f01a9ae5a56ee3ff00fbfa17156985f
    if [[ -x "$dir/bin/pip" ]] && "$dir/bin/python" -m pip --version >/dev/null 2>&1; then
        return 0
    fi
    if "$python" -c 'import ensurepip' 2>/dev/null && "$python" -m venv "$dir"; then
        return 0
    fi

    # Debian can ship venv without ensurepip. Bootstrap only inside this venv.
    "$python" -m venv --without-pip "$dir" || return 1
    bootstrap="$(mktemp)" || return 1
    TMPFILES+=("$bootstrap")
    if ! download_file "https://raw.githubusercontent.com/pypa/get-pip/$commit/public/get-pip.py" "$bootstrap" ||
       ! printf '%s  %s\n' "$sha" "$bootstrap" | verify_sha256sum_file -; then
        ui_error "Could not verify get-pip.py; refusing to run it"
        return 1
    fi
    "$dir/bin/python" "$bootstrap" --quiet
}

# Only a refused connection proves the port is free. A timeout or probe error is unsafe.
brainstem_port_free() {
    node -e '
        const socket = require("node:net").connect(7071, "127.0.0.1");
        socket.setTimeout(1500, () => process.exit(1));
        socket.on("connect", () => process.exit(1));
        socket.on("error", e => process.exit(e.code === "ECONNREFUSED" ? 0 : 1));
    '
}

# The GitHub device code the grail installer printed into its log ("Your code: ABCD-1234"), colours stripped.
brainstem_code_from_log() {
    sed 's/\x1b\[[0-9;]*m//g' "$1" 2>/dev/null | sed -n 's/.*Your code: *\([A-Z0-9][A-Z0-9-]*\).*/\1/p' | tail -1
}

run_brainstem_installer() {
    HOME="$HOME" BROWSER=true BASH_ENV="$1/guard" bash "$1/install.sh" --version "$BRAINSTEM_TAG"
}

brainstem_problem() {
    if [[ "$OPT_JOIN" == true ]]; then
        join_failed "Brainstem: ${1/$HOME/\~}"
    fi
    ui_warn "Brainstem $1. OpenRappter will use its own sign-in."
}

install_brainstem() {
    local kernel="$HOME/.brainstem/src/rapp_brainstem/brainstem.py"
    local log
    log="$(the_home)/logs/brainstem-installer.log"
    local tmp pid deadline limit="${OPENRAPPTER_BRAINSTEM_WAIT:-600}"
    local marker="$HOME/.brainstem/openrappter-installer.pid"
    BRAINSTEM_READY=false
    if [[ "${OPENRAPPTER_NO_BRAINSTEM:-0}" == 1 ]]; then
        brainstem_problem "skipped (--no-brainstem or OPENRAPPTER_NO_BRAINSTEM=1)"
    elif [[ -f "$kernel" ]]; then
        ui_success "Brainstem already installed"
        BRAINSTEM_READY=true
    elif [[ "$DRY_RUN" == 1 ]] && ! command -v node >/dev/null; then
        ui_info "Would check port 7071 after installing Node.js, then verify and start $BRAINSTEM_TAG if free (dry run)"
    elif ! brainstem_port_free; then
        brainstem_problem "port 7071 is in use or could not be checked"
    elif [[ "$DRY_RUN" == 1 ]]; then
        ui_info "Would download, verify and start $BRAINSTEM_TAG in ~/.brainstem (dry run)"
    else
        if ! tmp="$(mktemp -d)"; then
            brainstem_problem "could not prepare installer"
            return 0
        fi
        TMPFILES+=("$tmp")
        if ! curl -fsSL --max-time 120 -o "$tmp/install.sh" \
            "https://raw.githubusercontent.com/kody-w/rapp-installer/$BRAINSTEM_COMMIT/install.sh"; then
            brainstem_problem "download failed"
            return 0
        fi
        if ! printf '%s  %s\n' "$BRAINSTEM_SHA256" "$tmp/install.sh" | verify_sha256sum_file -; then
            brainstem_problem "installer checksum failed"
            return 0
        fi
        # Grail calls kill after a potentially long device login. Refuse that call even
        # if a listener appeared after our probe. Scope the guard to this bash only.
        if ! mkdir -p "$(the_home)/logs" "$HOME/.brainstem" || ! cat > "$tmp/guard" <<'EOF'
unset BASH_ENV
sudo() { command sudo -n "$@"; }
kill() { echo "Port 7071 became busy; refusing to stop another process."; exit 1; }
pidfile="$HOME/.brainstem/openrappter-installer.pid"
(set -C; echo "$$" > "$pidfile") || exit 1
trap 'rm -f "$pidfile"' EXIT
EOF
        then
            brainstem_problem "could not prepare startup"
            return 0
        fi
        if [[ -s "$marker" ]] && read -r pid < "$marker"; then
            if [[ "$pid" =~ ^[1-9][0-9]*$ ]] && ! kill -0 "$pid" 2>/dev/null; then
                rm -f "$marker" || ui_warn "Could not clear the old Brainstem installer PID"
            fi
        fi
        if [[ -f "$kernel" || -e "$marker" ]] || ! brainstem_port_free; then
            brainstem_problem "another installation or listener appeared on 7071"
            return 0
        fi
        # The pinned installer reuses ~/.brainstem/venv but cannot bootstrap pip.
        local python_cmd
        python_cmd="$(MIN_PYTHON_MINOR=11 get_python_cmd)"
        if [[ -n "$python_cmd" ]] && ! run_quiet_step "Preparing Brainstem virtual environment" \
            ensure_venv "$python_cmd" "$HOME/.brainstem/venv"; then
            brainstem_problem "could not prepare Python environment"
            return 0
        fi
        [[ "$limit" =~ ^[0-9]+$ ]] || limit=600
        deadline=$((SECONDS + 10#$limit))
        if [[ "${shared_login:-false}" == true ]]; then
            log="$(mktemp "$(the_home)/logs/brainstem-join.XXXXXX")"
            # The verified pin has no install-only flag. Leave startup intact but
            # let login --remote own the grant after the kernel directory exists.
            if ! grep -q '^    local needs_auth=true$' "$tmp/install.sh"; then
                brainstem_problem "unexpected installer sign-in step"
                return 0
            fi
            sed 's/^    local needs_auth=true$/    local needs_auth=false/' "$tmp/install.sh" > "$tmp/join.sh"
            mv "$tmp/join.sh" "$tmp/install.sh"
            cat >> "$tmp/guard" <<'EOF'
export NONINTERACTIVE=1
open() { :; }
xdg-open() { :; }
EOF
        else
            ui_info "Starting your Brainstem. For the GitHub device code, see $log"
        fi
        (umask 077; run_brainstem_installer "$tmp" </dev/null >>"$log" 2>&1) &
        pid=$!
        local shown_code=""
        while (( SECONDS < deadline )); do
            # The grail installer prints the GitHub sign-in code into its log; a person should never have to open a log.
            if [[ "${shared_login:-false}" != true && -z "$shown_code" && -f "$log" ]]; then
                shown_code="$(brainstem_code_from_log "$log")"
                if [[ -n "$shown_code" ]]; then
                    echo "… waiting for sign-in: https://github.com/login/device $shown_code"
                fi
            fi
            if [[ -f "$kernel" ]] && curl -fsS --noproxy '*' --max-time 1 -o /dev/null \
                http://127.0.0.1:7071/health 2>/dev/null; then
                BRAINSTEM_READY=true
                ui_success "Brainstem is running"
                return 0
            fi
            if ! kill -0 "$pid" 2>/dev/null; then
                brainstem_problem "setup stopped before it was ready (log: $log)"
                return 0
            fi
            if (( SECONDS < deadline )); then sleep 1; fi
        done
        brainstem_problem "did not answer within ${limit}s (log: $log)"
    fi
}

# ── PATH Management ────────────────────────────────────────
get_bin_dir() {
    mkdir -p "$HOME/.local/bin"
    echo "$HOME/.local/bin"
}

ensure_path() {
    local bin_dir="$1"
    if ! path_has_dir "$ORIGINAL_PATH" "$bin_dir"; then
        local shell_rc=""
        case "$(basename "${SHELL:-/bin/bash}")" in
            zsh)  shell_rc="$HOME/.zshrc" ;;
            bash)
                if [[ -f "$HOME/.bash_profile" ]]; then
                    shell_rc="$HOME/.bash_profile"
                else
                    shell_rc="$HOME/.bashrc"
                fi
                ;;
            fish) shell_rc="$HOME/.config/fish/config.fish" ;;
            *)    shell_rc="$HOME/.profile" ;;
        esac

        if [[ -n "$shell_rc" ]]; then
            local path_line="export PATH=\"$bin_dir:\$PATH\""
            if [[ "$(basename "${SHELL:-/bin/bash}")" == "fish" ]]; then
                path_line="set -gx PATH $bin_dir \$PATH"
            fi

            if ! grep -qF "$bin_dir" "$shell_rc" 2>/dev/null; then
                {
                    echo ""
                    echo "# Added by openrappter installer"
                    echo "$path_line"
                } >> "$shell_rc"
                ui_warn "Added $bin_dir to PATH in $shell_rc"
            fi
        fi

    fi
    if ! path_has_dir "$PATH" "$bin_dir"; then
        local own_node
        own_node="$(the_home)/node/bin"
        if [[ "${PATH%%:*}" == "$own_node" ]]; then
            export PATH="$own_node:$bin_dir:${PATH#*:}"
        else
            export PATH="$bin_dir:$PATH"
        fi
    fi
}

path_has_dir() {
    local path="$1"
    local dir="${2%/}"
    if [[ -z "$dir" ]]; then
        return 1
    fi
    case ":${path}:" in
        *":${dir}:"*) return 0 ;;
        *) return 1 ;;
    esac
}

warn_shell_path_missing_dir() {
    local dir="${1%/}"
    local label="$2"
    if [[ -z "$dir" ]]; then
        return 0
    fi
    if path_has_dir "$ORIGINAL_PATH" "$dir"; then
        return 0
    fi

    echo ""
    ui_warn "PATH missing ${label}: ${dir}"
    echo "  This can make openrappter show as \"command not found\" in new terminals."
    echo "  Fix (zsh: ~/.zshrc, bash: ~/.bashrc):"
    echo "    export PATH=\"${dir}:\$PATH\""
}

# Determine which shell rc file was (or would be) modified
get_shell_rc_file() {
    case "$(basename "${SHELL:-/bin/bash}")" in
        zsh)  echo "$HOME/.zshrc" ;;
        bash)
            if [[ -f "$HOME/.bash_profile" ]]; then
                echo "$HOME/.bash_profile"
            else
                echo "$HOME/.bashrc"
            fi
            ;;
        fish) echo "$HOME/.config/fish/config.fish" ;;
        *)    echo "$HOME/.profile" ;;
    esac
}

# Returns true if openrappter will NOT be found in a new shell (needs PATH activation)
needs_path_activation() {
    local bin_dir="${1%/}"
    [[ -n "$bin_dir" ]] && ! path_has_dir "$ORIGINAL_PATH" "$bin_dir"
}

# ── Launcher Script ────────────────────────────────────────
create_launcher() {
    local bin_dir="$1"
    local launcher_home
    launcher_home="$(the_home)"
    if [[ "$OPT_JOIN" == true ]]; then launcher_home="$OPENRAPPTER_HOME"; fi
    local target="$bin_dir/$BIN_NAME" launcher
    launcher="$(mktemp "$bin_dir/.launcher.XXXXXX")" || return 1
    TMPFILES+=("$launcher")

    # Never write through a previous npm shim into a global installation.
    cat > "$launcher" << 'LAUNCHER'
#!/usr/bin/env bash
# openrappter launcher — routes to the installed runtime
set -euo pipefail
LAUNCHER
    # Share discovery with the installer without starting npm on every launch.
    {
        if [[ -n "$PACK_PORT" ]]; then
            printf 'export OPENRAPPTER_HOME=%q OPENRAPPTER_PORT=%q OPENRAPPTER_PACK=1\n' "$launcher_home" "$PACK_PORT"
            echo 'readonly OPENRAPPTER_HOME OPENRAPPTER_PORT OPENRAPPTER_PACK'
        else
            # shellcheck disable=SC2016  # written literally into the launcher; it expands when the launcher runs
            printf 'default_home=%q\nexport OPENRAPPTER_HOME="${OPENRAPPTER_HOME:-$default_home}"\n' "$launcher_home"
        fi
        printf 'MIN_NODE=%s\n' "$MIN_NODE"
        declare -f filter_wsl_path use_node_dir verify_node_version find_node \
            source_nvm_if_present source_fnm_if_present
        cat << 'LAUNCHER'

# TypeScript runtime (primary)
TS_DIR="$OPENRAPPTER_HOME/typescript"
if [[ ! -f "$TS_DIR/dist/index.js" && -f "$OPENRAPPTER_HOME/source/typescript/dist/index.js" ]]; then
    TS_DIR="$OPENRAPPTER_HOME/source/typescript"
fi
if [[ -f "$TS_DIR/dist/index.js" ]]; then
    # Load env vars (GITHUB_TOKEN etc.)
    if [[ -f "$OPENRAPPTER_HOME/.env" ]]; then
        set -a
        # shellcheck disable=SC1091
        . "$OPENRAPPTER_HOME/.env" 2>/dev/null || true
        set +a
    fi
    INSTALL_DIR="$OPENRAPPTER_HOME"
    check_npm=false
    if ! find_node; then
        echo "Error: Install Node.js ${MIN_NODE}+ and npm together and try again."
        echo "  https://nodejs.org/en/download"
        exit 1
    fi
    exec node "$TS_DIR/dist/index.js" "$@"
fi

# Python runtime (fallback)
if [[ "${OPENRAPPTER_PACK:-}" == 1 ]]; then
    echo "Missing pack runtime: $TS_DIR/dist/index.js" >&2
    exit 1
fi
PY_DIR="$OPENRAPPTER_HOME/python"
if [[ -f "$PY_DIR/openrappter/cli.py" ]]; then
    VENV_PYTHON="$OPENRAPPTER_HOME/.venv/bin/python"
    if [[ -x "$VENV_PYTHON" ]]; then
        exec "$VENV_PYTHON" -m openrappter.cli "$@"
    elif command -v python3 &>/dev/null; then
        exec python3 -m openrappter.cli "$@"
    elif command -v python &>/dev/null; then
        exec python -m openrappter.cli "$@"
    fi
fi

echo "Error: openrappter is not properly installed."
echo "Run: curl -fsSL https://kody-w.github.io/openrappter/install.sh | bash"
exit 1
LAUNCHER
    } >> "$launcher"
    chmod 755 "$launcher"
    if [[ -n "$PACK_PORT" ]]; then
        # Publish the complete pack launcher only if its name is still free.
        [[ ! -e "$target" && ! -L "$target" ]] && ln "$launcher" "$target" || return 1
        rm "$launcher"
        return
    fi
    if [[ -f "$target" && ! -L "$target" ]]; then
        if cmp -s "$launcher" "$target" && [[ -x "$target" ]]; then rm "$launcher"; return 0; fi
        keep_launcher "$target" || return 1
    fi
    mv -f "$launcher" "$target"
}

# The same command by its other names: `raptr` is the one people are told. What is there already and not ours stays.
more_names() {
    local bin_dir="$1" name there
    for name in raptr airaptr; do
        there="$(type -P "$name" 2>/dev/null || true)"
        if [[ "$(readlink "$bin_dir/$name" 2>/dev/null || true)" == openrappter ]]; then continue; fi
        # One of another copy of OpenRappter, further on in the PATH, is no other program.
        case "$(readlink "$there" 2>/dev/null || true)" in openrappter|*openrappter/bin/openrappter.mjs) there="" ;; esac
        if [[ -n "$there" || -e "$bin_dir/$name" || -L "$bin_dir/$name" ]]; then
            ui_warn "Another program is called $name already. Use openrappter instead; it is the same command."
        else
            ln -s openrappter "$bin_dir/$name" || return 1
        fi
    done
}

# ── Resolve Binary ──────────────────────────────────────────
resolve_openrappter_bin() {
    refresh_shell_command_cache
    local resolved=""
    resolved="$(type -P openrappter 2>/dev/null || true)"
    if [[ -n "$resolved" && -x "$resolved" ]]; then
        echo "$resolved"
        return 0
    fi

    local bin_dir
    bin_dir="$(get_bin_dir)"
    if [[ -x "${bin_dir}/openrappter" ]]; then
        echo "${bin_dir}/openrappter"
        return 0
    fi

    echo ""
    return 1
}

resolve_openrappter_version() {
    local version=""

    # Try raptr --version first (works for both npm and git installs)
    local bin
    bin="$(resolve_openrappter_bin 2>/dev/null || true)"
    if [[ -n "$bin" ]]; then
        version="$("$bin" --version 2>/dev/null || true)"
    fi

    # Fall back to package.json (git install)
    if [[ -z "$version" ]]; then
        local ts_pkg="$INSTALL_DIR/typescript/package.json"
        if [[ -f "$ts_pkg" ]]; then
            version="$(node -e "console.log(require('${ts_pkg}').version)" 2>/dev/null || true)"
        fi
    fi

    # Fall back to npm list (npm install)
    if [[ -z "$version" ]]; then
        version="$(npm list -g openrappter --depth=0 2>/dev/null | grep openrappter | sed 's/.*@//' || true)"
    fi

    echo "$version"
}

# ── GitHub CLI (gh) ────────────────────────────────────────
install_gh_cli() {
    if command -v gh &>/dev/null; then
        ui_success "GitHub CLI (gh) already installed"
        return 0
    fi

    ui_info "Installing GitHub CLI (gh) for Copilot authentication"

    if [[ "$OS" == "macos" ]]; then
        if command -v brew &>/dev/null; then
            run_quiet_step "Installing gh" brew install gh
        else
            ui_warn "Homebrew not available — install gh manually: https://cli.github.com"
            return 1
        fi
    elif [[ "$OS" == "linux" ]]; then
        require_sudo "GitHub CLI (gh)"
        if command -v apt-get &>/dev/null; then
            # Official GitHub APT repo
            local keyring="/usr/share/keyrings/githubcli-archive-keyring.gpg"
            if [[ ! -f "$keyring" ]]; then
                local tmp_key
                tmp_key="$(mktempfile)"
                download_file "https://cli.github.com/packages/githubcli-archive-keyring.gpg" "$tmp_key"
                if is_root; then
                    install -m 0644 "$tmp_key" "$keyring" 2>/dev/null || cp "$tmp_key" "$keyring"
                else
                    sudo -n install -m 0644 "$tmp_key" "$keyring" 2>/dev/null || sudo -n cp "$tmp_key" "$keyring"
                fi
            fi
            local list_file="/etc/apt/sources.list.d/github-cli.list"
            local arch
            arch="$(dpkg --print-architecture 2>/dev/null || echo amd64)"
            local entry="deb [arch=${arch} signed-by=${keyring}] https://cli.github.com/packages stable main"
            if is_root; then
                echo "$entry" > "$list_file"
                run_quiet_step "Updating package index" apt-get update -qq
                run_quiet_step "Installing gh" apt-get install -y -qq gh
            else
                echo "$entry" | sudo -n tee "$list_file" >/dev/null
                run_quiet_step "Updating package index" sudo -n apt-get update -qq
                run_quiet_step "Installing gh" sudo -n apt-get install -y -qq gh
            fi
        elif command -v dnf &>/dev/null; then
            if is_root; then
                run_quiet_step "Installing gh" dnf install -y -q 'dnf-command(config-manager)' && dnf config-manager --add-repo https://cli.github.com/packages/rpm/gh-cli.repo && dnf install -y -q gh
            else
                run_quiet_step "Installing gh" sudo -n dnf install -y -q 'dnf-command(config-manager)' && sudo -n dnf config-manager --add-repo https://cli.github.com/packages/rpm/gh-cli.repo && sudo -n dnf install -y -q gh
            fi
        elif command -v yum &>/dev/null; then
            if is_root; then
                run_quiet_step "Installing gh" yum-config-manager --add-repo https://cli.github.com/packages/rpm/gh-cli.repo && yum install -y -q gh
            else
                run_quiet_step "Installing gh" sudo -n yum-config-manager --add-repo https://cli.github.com/packages/rpm/gh-cli.repo && sudo -n yum install -y -q gh
            fi
        else
            ui_warn "Could not auto-install gh — install manually: https://cli.github.com"
            return 1
        fi
    fi

    refresh_shell_command_cache
    if command -v gh &>/dev/null; then
        ui_success "GitHub CLI installed ($(gh --version | head -1))"
        return 0
    fi

    ui_warn "gh installation may need a new shell — continuing anyway"
    return 1
}

# ── GitHub Copilot setup (device code OAuth — no gh CLI required) ──────────

# Minimal JSON field extractor (no jq needed)
parse_json_field() {
    local json="$1" field="$2"
    # Handle both quoted string and numeric values; strip trailing }, ], whitespace
    echo "$json" | sed 's/,/\n/g' | grep "\"${field}\"" | sed 's/.*"'"${field}"'"\s*:\s*//' | sed 's/^"//' | sed 's/".*$//' | sed 's/[[:space:]}]*$//' | head -1
}

copilot_device_code_login() {
    # 1. Request device code
    local response
    response="$(curl -sS -X POST "https://github.com/login/device/code" \
        -H "Accept: application/json" \
        -H "Content-Type: application/x-www-form-urlencoded" \
        -d "client_id=Iv1.b507a08c87ecfe98&scope=read:user")"

    local user_code device_code verification_uri interval expires_in
    user_code="$(parse_json_field "$response" "user_code")"
    device_code="$(parse_json_field "$response" "device_code")"
    verification_uri="$(parse_json_field "$response" "verification_uri")"
    interval="$(parse_json_field "$response" "interval")"
    expires_in="$(parse_json_field "$response" "expires_in")"

    if [[ -z "$user_code" || -z "$device_code" ]]; then
        ui_error "Failed to get device code from GitHub" >&2
        return 1
    fi

    # Default interval/expiry if parsing failed
    interval="${interval:-5}"
    expires_in="${expires_in:-900}"

    # 2. Display code to user (stderr so subshell capture doesn't swallow it)
    echo "" >&2
    if [[ -n "$GUM" ]]; then
        local code_display
        code_display="$(printf 'Enter code: %s\nURL: %s' "$user_code" "$verification_uri")"
        "$GUM" style --border rounded --border-foreground "#10b981" --padding "1 2" --foreground "#00e5cc" --bold "$code_display" >&2
    else
        echo -e "${SUCCESS}${BOLD}  Enter this code:  ${user_code}${NC}" >&2
        echo -e "${INFO}  Open: ${verification_uri}${NC}" >&2
    fi
    echo "" >&2

    # 3. Try to open browser
    if [[ "$(uname -s)" == "Darwin" ]]; then
        open "$verification_uri" 2>/dev/null || true
    elif command -v xdg-open &>/dev/null; then
        xdg-open "$verification_uri" 2>/dev/null || true
    fi

    ui_info "Waiting for GitHub authorization..." >&2

    # 4. Poll for token
    local deadline=$((SECONDS + expires_in))
    local wait_secs="$interval"

    while [[ $SECONDS -lt $deadline ]]; do
        sleep "$wait_secs"

        local token_response
        token_response="$(curl -sS -X POST "https://github.com/login/oauth/access_token" \
            -H "Accept: application/json" \
            -H "Content-Type: application/x-www-form-urlencoded" \
            -d "client_id=Iv1.b507a08c87ecfe98&device_code=${device_code}&grant_type=urn:ietf:params:oauth:grant-type:device_code")"

        local access_token error_field
        access_token="$(parse_json_field "$token_response" "access_token")"
        error_field="$(parse_json_field "$token_response" "error")"

        if [[ -n "$access_token" && "$access_token" != "null" ]]; then
            echo "$access_token"
            return 0
        fi

        case "$error_field" in
            authorization_pending)
                # Still waiting — continue polling
                ;;
            slow_down)
                wait_secs=$((wait_secs + 2))
                ;;
            access_denied)
                ui_error "GitHub login was cancelled" >&2
                return 1
                ;;
            expired_token)
                ui_error "Device code expired — please try again" >&2
                return 1
                ;;
            *)
                if [[ -n "$error_field" ]]; then
                    ui_error "GitHub device flow error: $error_field" >&2
                    return 1
                fi
                ;;
        esac
    done

    ui_error "Device code expired — please try again" >&2
    return 1
}

copilot_validate_token() {
    local token="$1"
    local response http_code
    response="$(curl -sS -w "\n%{http_code}" \
        "https://api.github.com/copilot_internal/v2/token" \
        -H "Accept: application/json" \
        -H "Authorization: Bearer $token")"
    http_code="${response##*$'\n'}"
    [[ "$http_code" == "200" ]]
}

save_github_token_to_env() {
    local github_token="$1"
    local token_source="$2"
    local env_file
    env_file="$(the_home)/.env"
    mkdir -p "$(the_home)"

    # Update or create .env
    if [[ -f "$env_file" ]]; then
        # Remove old token lines if present
        if grep -qE "^(GITHUB_TOKEN|COPILOT_GITHUB_TOKEN)=" "$env_file" 2>/dev/null; then
            local tmp_env
            tmp_env="$(mktempfile)"
            grep -vE "^(GITHUB_TOKEN|COPILOT_GITHUB_TOKEN)=" "$env_file" > "$tmp_env"
            mv "$tmp_env" "$env_file"
        fi
    else
        echo "# openrappter environment — managed by installer" > "$env_file"
        echo "" >> "$env_file"
    fi
    # Save as COPILOT_GITHUB_TOKEN — checked first by resolveGithubToken(),
    # won't be overridden by gh CLI's GITHUB_TOKEN in the environment
    echo "COPILOT_GITHUB_TOKEN=\"${github_token}\"" >> "$env_file"
    ui_success "GitHub token saved (from $token_source)"
}

# The opening (raptr onboard) comes at the end of a first install that somebody sits at. It finds a sign-in or a model by
# itself, so nothing about that is asked before it. `curl | bash` has no terminal on its input, but there is one behind it.
opening_follows() {
    [[ "${OPT_NO_ONBOARD:-false}" != true && "${OPT_NO_PROMPT:-false}" != true ]] || return 1
    ! grep -qs '"setupComplete": *true' "$(the_home)/config.json" || return 1
    [[ "$(detect_existing_install)" == none ]] || return 1
    somebody_there
}
somebody_there() { { : </dev/tty; } 2>/dev/null; }

setup_copilot_sdk() {
    if [[ "${opens:-false}" == true ]]; then return 0; fi
    # Skip if --no-copilot flag set
    if [[ "${OPT_NO_COPILOT:-false}" == "true" ]]; then
        ui_success "Copilot setup skipped (--no-copilot)"
        return 0
    fi

    if [[ "${shared_login:-false}" == true && "$OPT_NO_PROMPT" != true ]]; then
        local args=(login --remote --if-needed)
        if [[ "$BRAINSTEM_READY" == true ]]; then args+=(--share-brainstem); fi
        OPENRAPPTER_HOME="$(the_home)" "$(get_bin_dir)/$BIN_NAME" "${args[@]}"
        return
    fi
    if [[ "$BRAINSTEM_READY" == true ]]; then
        if [[ "$OPT_NO_PROMPT" == true ]]; then ui_success "Sign-in skipped (--no-prompt)"
        else ui_success "Using Brainstem for Copilot sign-in"; fi
        return 0
    fi
    ui_info "Setting up GitHub Copilot (direct API integration)"

    local github_token=""
    local token_source=""

    # 1. Check env vars
    if [[ -n "${COPILOT_GITHUB_TOKEN:-}" ]]; then
        github_token="$COPILOT_GITHUB_TOKEN"
        token_source="COPILOT_GITHUB_TOKEN env"
    elif [[ -n "${GH_TOKEN:-}" ]]; then
        github_token="$GH_TOKEN"
        token_source="GH_TOKEN env"
    elif [[ -n "${GITHUB_TOKEN:-}" ]]; then
        github_token="$GITHUB_TOKEN"
        token_source="GITHUB_TOKEN env"
    fi

    # 2. Try gh auth token (if gh available — nice-to-have, not required)
    if [[ -z "$github_token" ]] && command -v gh &>/dev/null; then
        local gh_token
        gh_token="$(gh auth token 2>/dev/null || true)"
        if [[ -n "$gh_token" ]]; then
            github_token="$gh_token"
            token_source="gh CLI"
        fi
    fi

    # 3. If still no token and interactive TTY — run device code OAuth
    if [[ -z "$github_token" && "${compact:-false}" != true ]] && gum_is_tty; then
        ui_info "No GitHub token found — starting device code login"
        local dc_token
        dc_token="$(copilot_device_code_login)" || true
        if [[ -n "$dc_token" ]]; then
            github_token="$dc_token"
            token_source="device code OAuth"
        fi
    fi

    # 4. Non-interactive with no token — print instructions
    if [[ -z "$github_token" ]]; then
        ui_warn "Not signed in. Use raptr login --remote."
        return 0
    fi

    # 5. Validate token against Copilot API
    if copilot_validate_token "$github_token"; then
        ui_success "Copilot token validated"
        save_github_token_to_env "$github_token" "$token_source"
        return 0
    fi

    # Token failed validation — if it came from gh CLI or env, try device code instead
    ui_warn "Token from ${token_source} does not have Copilot API access"
    if [[ "${compact:-false}" != true && "$token_source" != "device code OAuth" ]] && gum_is_tty; then
        ui_info "Starting Copilot device code login to get a valid token..."
        local dc_token
        dc_token="$(copilot_device_code_login)" || true
        if [[ -n "$dc_token" ]]; then
            if copilot_validate_token "$dc_token"; then
                ui_success "Copilot token validated"
                save_github_token_to_env "$dc_token" "device code OAuth"
                return 0
            fi
        fi
        ui_warn "Could not obtain a valid Copilot token — run 'raptr onboard' to retry"
    else
        ui_warn "Non-interactive shell — run 'raptr onboard' to authenticate for Copilot"
    fi
}

# ── Install via Git (extracted from original main) ─────────
only_installer_files() {
    local path
    for path in "$INSTALL_DIR"/* "$INSTALL_DIR"/.[!.]* "$INSTALL_DIR"/..?*; do
        [[ ! -L "$path" ]] || return 1
        [[ -e "$path" ]] || continue
        case "${path##*/}" in
            logs) [[ -d "$path" ]] || return 1 ;;
            *.log) [[ -f "$path" ]] || return 1 ;;
            node) [[ -x "$path/bin/node" && -x "$path/bin/npm" ]] || return 1 ;;
            *) return 1 ;;
        esac
    done
}

init_in_place() {
    git init -b main "$INSTALL_DIR" &&
        git -C "$INSTALL_DIR" remote add origin "$REPO_URL" &&
        git -C "$INSTALL_DIR" pull --ff-only --set-upstream origin main
}

update_install() {
    local override=""
    if [[ "$OPT_FORCE" == true ]]; then override=--force; fi
    node - "$INSTALL_DIR" "$REPO_URL" "$override" "$@" <<'UPDATE_INSTALL'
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
UPDATE_INSTALL
}

install_via_git() {
    # Git is required for this method
    if ! check_git; then
        install_git
    fi

    # Clone or update repo
    if [[ -e "$INSTALL_DIR/.git" ]]; then
        ui_info "Updating existing git installation..."
        # Fail closed if a job edited the checkout while prerequisites were being prepared.
        local status
        status="$(git --no-optional-locks -C "$INSTALL_DIR" status --porcelain --untracked-files=all)" || return 1
        if [[ -n "$status" ]]; then ui_error "Local changes; not updating $INSTALL_DIR"; return 1; fi
        update_install >&2 || return $?
    elif [[ -d "$INSTALL_DIR" ]] && only_installer_files; then
        run_quiet_step "Installing alongside logs and private Node.js" init_in_place
        ui_success "Installed to $INSTALL_DIR"
    elif [[ -d "$INSTALL_DIR" && ! -e "$INSTALL_DIR/typescript" && ( "$INSTALL_DIR" == "$(full_path "${OPENRAPPTER_HOME:-$HOME/.openrappter}")" || "$INSTALL_DIR" == "$(full_path "$HOME/.openrappter")" ) ]]; then
        ui_info "Kept user settings at $INSTALL_DIR; installing beside them in source"
        HOME_BESIDE="$INSTALL_DIR"
        INSTALL_DIR="$INSTALL_DIR/source"
        if [[ -d "$INSTALL_DIR" ]]; then
            update_install >&2 || return $?
        else
            run_quiet_step "Cloning openrappter" git clone "$REPO_URL" "$INSTALL_DIR"
        fi
    elif [[ -d "$INSTALL_DIR" ]]; then
        update_install >&2 || return $?
    else
        run_quiet_step "Cloning openrappter" git clone "$REPO_URL" "$INSTALL_DIR"
        ui_success "Cloned to $INSTALL_DIR"
    fi

    cd "$INSTALL_DIR"

    # Fix npm prefix if needed (Linux EACCES)
    if [[ -z "$PACK_PORT" ]]; then fix_npm_prefix_if_needed; fi

    # TypeScript runtime
    ui_info "Installing TypeScript dependencies"
    cd "$INSTALL_DIR/typescript"

    if [[ -f package.json ]]; then
        # `npm install` rewrites package-lock.json, and a changed checkout looks like someone's working copy: the next
        # run would refuse to update it and install a second pack member beside it. `npm ci` installs exactly what the
        # lockfile says and never writes to it. If it can't, fall back and put the committed lockfile back.
        local deps_ok=false
        if [[ -f package-lock.json ]] && retry 2 2 run_quiet_step "Installing npm dependencies" npm ci --no-fund --no-audit; then
            deps_ok=true
        elif retry 3 2 run_quiet_step "Installing npm dependencies" npm install --no-fund --no-audit; then
            deps_ok=true
            if [[ -f package-lock.json ]]; then
                git -C "$INSTALL_DIR" checkout -- typescript/package-lock.json 2>/dev/null || true
            fi
        fi
        if [[ "$deps_ok" != true ]]; then
            ui_error "npm install failed after retries"
            echo "  This is often caused by network issues. Try again or check your connection."
            echo "  You can also try: cd $INSTALL_DIR/typescript && npm install"
            exit 1
        fi
        ui_success "Dependencies installed"

        if ! run_quiet_step "Building TypeScript" npm run build; then
            ui_error "TypeScript build failed"
            echo "  Node version: $(node --version 2>/dev/null || echo 'unknown')"
            echo "  npm version:  $(npm --version 2>/dev/null || echo 'unknown')"
            echo "  Try: cd $INSTALL_DIR/typescript && npm run build"
            exit 1
        fi
        ui_success "TypeScript runtime built"
    else
        ui_error "package.json not found in typescript/ — repo may be incomplete"
    fi

    # Python runtime (optional)
    local python_cmd
    python_cmd=""
    if [[ "$OPT_JOIN" != true ]]; then python_cmd="$(get_python_cmd)"; fi

    if [[ -n "$python_cmd" ]] && check_python_meets_min; then
        HAS_PYTHON=true
        ui_success "Python $($python_cmd --version 2>&1 | sed 's/Python //') found"

        local venv_dir="$INSTALL_DIR/.venv"
        local venv_python="$venv_dir/bin/python"

        # Rebuild stale or incompatible environments without modifying the
        # externally managed system/Homebrew interpreter (PEP 668).
        if [[ -x "$venv_python" ]] && ! python_cmd_meets_min "$venv_python"; then
            local previous
            previous="${venv_dir}.kept-$(date +%s)"
            mv "$venv_dir" "$previous"
            ui_info "Kept previous Python environment at $previous"
        fi

        if ! run_quiet_step "Creating Python virtual environment" ensure_venv "$python_cmd" "$venv_dir"; then
            ui_warn "Python virtual environment creation failed — TypeScript runtime still works"
            HAS_PYTHON=false
        fi

        if [[ "$HAS_PYTHON" == "true" ]]; then
            cd "$INSTALL_DIR/python"
            if [[ -f pyproject.toml ]]; then
                if run_quiet_step "Installing Python package" "$venv_python" -m pip install -e . --quiet; then
                    ui_success "Python runtime installed in $venv_dir"
                else
                    ui_warn "Python package install failed — TypeScript runtime still works"
                    HAS_PYTHON=false
                fi
            fi
        fi
    else
        ui_info "Python 3.${MIN_PYTHON_MINOR}+ not found — skipping (TypeScript works fine alone)"
    fi

    # Create launcher (only for git method — npm uses package.json bin)
    local bin_dir
    bin_dir="$(get_bin_dir)"
    create_launcher "$bin_dir" || return 1
    if [[ -z "$PACK_PORT" ]]; then more_names "$bin_dir"; ensure_path "$bin_dir"; fi
    ui_success "Created $bin_dir/$(told_name)"

    # PATH warning
    warn_shell_path_missing_dir "$bin_dir" "bin dir"
}

# The name people are told.
told_name() { if [[ "$BIN_NAME" == openrappter ]]; then echo raptr; else echo "$BIN_NAME"; fi; }

join_step() {
    if [[ "$DRY_RUN" == 1 ]]; then
        echo "$(told_name) $*"
        return
    fi
    local result
    case "$1 ${2:-}" in
        'lan on') result="LAN enabled" ;;
        'gateway autostart') result="Gateway autostart enabled" ;;
        'gateway start') result="Gateway ready" ;;
        *) result="" ;;
    esac
    if [[ "$1 ${2:-}" == 'gateway autostart' ]]; then
        # Remote-first: autostart is not needed to join. Queue it for a visit and carry on.
        if "$OPENRAPPTER_BIN" "$@" </dev/null >/dev/null 2>&1; then
            echo "✓ $result"
        else
            echo "… Gateway autostart unavailable here; queued as a visit, continuing"
            "$OPENRAPPTER_BIN" visit add "Turn on gateway autostart: run $(told_name) gateway autostart on" \
                --why "it failed during the --join install (user systemd unavailable?)" </dev/null >/dev/null 2>&1 || true
        fi
    elif [[ -n "$result" ]]; then
        "$OPENRAPPTER_BIN" "$@" </dev/null >/dev/null || join_failed "$1 $2"
        echo "✓ $result"
    elif [[ "$1" == join ]]; then
        # Stream the fingerprints while the owner is deciding.
        "$OPENRAPPTER_BIN" "$@" </dev/null | while IFS= read -r line; do
            case "$line" in
                Joined\ *) line="${line#Joined }"; echo "✓ Joined the pack via ${line%% as *}" ;;
                Already\ paired*) echo "✓ $line" ;;
                *) echo "$line" ;;
            esac
        done || join_failed "Pack join"
    else
        "$OPENRAPPTER_BIN" "$@" </dev/null || join_failed "GitHub sign-in"
    fi
}

join_failed() {
    echo "✗ $1" >&2
    echo "Installation incomplete. Rerun --join." >&2
    exit 1
}

# Embedded identically in install.ps1: both downloads must work without a checkout.
body_plan() {
    node - "$HOME" "$INSTALL_DIR" "$OPT_JOIN" "$DRY_RUN" <<'BODY_JS'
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
BODY_JS
}

# The Node.js that was fetched for the look goes where the installer keeps it, unless something lies there already.
node_moves_in() {
    [[ -n "$1" ]] || return 0
    PATH="${PATH#"$1/node/bin:"}"
    if [[ ! -e "$INSTALL_DIR/node" && ! -L "$INSTALL_DIR/node" ]]; then
        mkdir -p "$INSTALL_DIR" && mv "$1/node" "$INSTALL_DIR/node" || return 0
    fi
    hash -r
    use_node_dir "$INSTALL_DIR/node/bin" || true
}

prepare_body() {
    local plan result
    if [[ ! -e "$HOME/.openrappter" && ! -L "$HOME/.openrappter" && ! -e "$INSTALL_DIR" && ! -L "$INSTALL_DIR" ]]; then
        if [[ "$DRY_RUN" != 1 ]]; then echo "$INSTALL_DIR: fresh"; fi
        return
    fi
    # A computer without Node.js whose home is there already, as the desktop app makes it at its first start. Node.js is
    # needed to look at that home, so it waits outside of it until the look is done.
    local outside=""
    if ! command -v node >/dev/null && ! find_node; then
        if [[ "$DRY_RUN" != 1 ]]; then
            outside="$(mktemp -d)" || return 1
            TMPFILES+=("$outside")
        fi
        if [[ -z "$outside" ]] || ! INSTALL_DIR="$outside" install_node_tarball; then
            ui_error "Node.js is required to inspect an existing home safely; no changes made."
            return 1
        fi
    fi
    if [[ "$DRY_RUN" != 1 && ( -d "$INSTALL_DIR/leases" || -d "${OPENRAPPTER_NEEDS_DIR:-$INSTALL_DIR/needs}" ) ]]; then
        update_install --check-leases || return $?
    fi
    plan="$(body_plan)" || { echo "$plan" >&2; return 1; }
    result="${plan##*$'\n'}"
    plan="${plan%$'\n'*}"
    if [[ "$result" == normal ]]; then
        echo "$plan"
        node_moves_in "$outside"
        return
    fi
    INSTALL_DIR="${plan##*$'\n'}"
    node_moves_in "$outside"
    echo "${plan%$'\n'*}"
    PACK_PORT="${result%% *}"
    PACK_SUMMARY="${result#* }"
    BIN_NAME=openrappter-pack
}

install_and_join() {
    local OPENRAPPTER_BIN="" root="$INSTALL_DIR" HAS_PYTHON=false shared_login=true
    if [[ "$DRY_RUN" == 1 ]]; then
        echo "Install OpenRappter (git)"
    else
        detect_os_or_die >/dev/null
        export GIT_TERMINAL_PROMPT=0 OPENRAPPTER_HOME="$root"
        export PATH="$root/tools/node-v$NODE_TARBALL_VERSION/bin:$PATH"
        if ! check_node >/dev/null && ! install_node_tarball >/dev/null; then
            join_failed "Node: need Node.js 20+ and npm"
        fi
        node_result
        if [[ ! -e "$root/.git" && ! -f "$root/typescript/package.json" ]]; then INSTALL_DIR="$root/source"; fi
        OPENRAPPTER_BIN="$(get_bin_dir)/$BIN_NAME"
        if [[ -n "$PACK_PORT" || ! -x "$OPENRAPPTER_BIN" ]] || ! "$OPENRAPPTER_BIN" login --help </dev/null 2>/dev/null | grep -F -- '--share-brainstem' >/dev/null; then
            if ! command -v git >/dev/null; then
                if [[ "$OS" == linux ]] && (is_root || sudo -n true 2>/dev/null); then
                    install_git </dev/null >/dev/null
                else
                    join_failed "Git required"
                fi
            fi
            (
                trap 'if [[ $? != 0 ]]; then join_failed "OpenRappter: check Git and build prerequisites"; fi' EXIT
                install_via_git </dev/null >/dev/null
            )
        fi
        INSTALL_DIR="$root"
        if [[ -n "$PACK_PORT" ]]; then
            if ! command -v openrappter >/dev/null && [[ ! -e "${OPENRAPPTER_BIN%-pack}" && ! -L "${OPENRAPPTER_BIN%-pack}" ]]; then
                ln -s "$BIN_NAME" "${OPENRAPPTER_BIN%-pack}"
                more_names "$(dirname "$OPENRAPPTER_BIN")"
            fi
            echo "Kept your existing ~/.openrappter untouched ($PACK_SUMMARY); installed the pack member beside it in ${root/#$HOME/\~}"
        fi
        echo "✓ OpenRappter ready (git)"
    fi
    # Pair first so the shared sign-in has a trusted relay.
    join_step lan on --remote
    join_step gateway autostart on
    join_step gateway start
    join_step join ${JOIN_HOST:+"$JOIN_HOST"}
    # A dry run shows the same plan a real run would follow. It reads files but never probes a port.
    local have_brainstem=false
    if [[ -d "$HOME/.brainstem" || -e "${OPENRAPPTER_BRAINSTEM_TOKEN_FILE:-}" || "${OPENRAPPTER_NO_BRAINSTEM:-0}" == 1 ]]; then
        have_brainstem=true
    elif [[ "$DRY_RUN" != 1 ]] && ! brainstem_port_free; then
        have_brainstem=true
    fi
    if [[ "$have_brainstem" == true ]]; then
        echo "Skipping Brainstem setup; borrowing any existing sign-in read-only."
        join_step login --remote --if-needed
    else
        if [[ "$DRY_RUN" == 1 ]]; then echo "Install Brainstem"; else install_brainstem; fi
        join_step login --remote --if-needed --share-brainstem
    fi
    if [[ "$DRY_RUN" != 1 ]]; then echo "✓ Installation complete. Pack joined and signed in."; fi
    if [[ -n "$PACK_PORT" && "$DRY_RUN" != 1 ]]; then
        printf 'Rollback: %q gateway autostart off (stop and remove pack unit); remove %q and %q.\n' "$OPENRAPPTER_BIN" "$OPENRAPPTER_BIN" "$root"
        if [[ "$(readlink "${OPENRAPPTER_BIN%-pack}" || true)" == "$BIN_NAME" ]]; then echo "Remove the alias ${OPENRAPPTER_BIN%-pack} too, and raptr and airaptr beside it."; fi
    fi
}

# ── Main ────────────────────────────────────────────────────
main() {
    if [[ "$HELP" == "1" ]]; then
        print_usage
        return 0
    fi
    local compact=false shared_login=false opens=false
    if [[ ! -t 1 && "$DRY_RUN" != 1 && "$VERBOSE" != 1 ]]; then
        compact=true
        local SUCCESS="" WARN="" ERROR="" NC=""
    fi
    prepare_body || return $?
    if [[ "$OPT_JOIN" == true ]]; then
        install_and_join
        return
    fi

    if [[ "$compact" != true ]]; then
        bootstrap_gum_temp || true
        print_installer_banner
        print_gum_status
    fi
    detect_os_or_die

    # ── Stage 1: Preparing environment ──
    ui_stage "Preparing environment"

    install_homebrew discover

    if ! check_node; then
        install_node
    fi

    # Ensure build tools are available on Linux (for native modules like better-sqlite3)
    ensure_build_tools

    # ── Stage 2: Choose install method ──
    ui_stage "Choosing install method"

    choose_install_method

    if [[ "$compact" != true ]]; then
        show_install_plan
        if opening_follows; then opens=true; fi
    fi
    if [[ "$INSTALL_METHOD" == git ]]; then shared_login=true; fi

    ui_stage "Your Brainstem"
    install_brainstem
    case "${OPENRAPPTER_BORROW_BRAINSTEM:-1}" in
        0|false) BRAINSTEM_READY=false ;;
    esac

    if [[ "$DRY_RUN" == "1" ]]; then
        ui_success "Dry run complete (no changes made)"
        return 0
    fi

    # Check for existing installation (for upgrade messaging)
    local is_upgrade=false
    local existing_method
    existing_method="$(detect_existing_install)"
    if [[ "$existing_method" != "none" ]]; then
        is_upgrade=true
    fi

    # Resolve conflicts when switching methods
    resolve_npm_conflicts

    # Global flag for Python availability (set by install_via_git)
    HAS_PYTHON=false

    # ── Stage 4: Install openrappter ──
    ui_stage "Installing openrappter"

    if [[ "$INSTALL_METHOD" == "npm" ]]; then
        install_via_npm
    else
        install_via_git
    fi

    # ── Copilot SDK (for git method; npm method has .env in home dir) ──
    if [[ "$INSTALL_METHOD" != "git" ]]; then
        # For npm method, store .env in ~/.openrappter/
        mkdir -p "$INSTALL_DIR"
    fi
    setup_copilot_sdk

    # ── Stage 5: Finalizing setup ──
    ui_stage "Finalizing setup"

    # Doctor/migration check on upgrades
    if [[ "$is_upgrade" == "true" ]]; then
        run_doctor_if_available
    fi

    # Verify binary
    local OPENRAPPTER_BIN=""
    OPENRAPPTER_BIN="$(resolve_openrappter_bin || true)"

    if [[ "$compact" == true ]]; then
        if [[ -z "$OPENRAPPTER_BIN" ]] || ! "$OPENRAPPTER_BIN" --version >/dev/null; then
            ui_error "Installation incomplete: launcher unavailable"
            return 1
        fi
        ui_success "Installation complete ($INSTALL_METHOD)"
        return
    fi
    if [[ -n "$OPENRAPPTER_BIN" && "$opens" != true ]]; then
        "$OPENRAPPTER_BIN" --status 2>/dev/null || true
    fi

    local installed_version
    installed_version=$(resolve_openrappter_version)

    echo ""
    if [[ -n "$installed_version" ]]; then
        ui_celebrate "🦖 openrappter installed successfully (v${installed_version})!"
    else
        ui_celebrate "🦖 openrappter installed successfully!"
    fi

    if [[ "$is_upgrade" == "true" ]]; then
        local update_messages=(
            "Leveled up! New agents unlocked. You're welcome."
            "Fresh code, same raptor. Miss me?"
            "Back and better. Did you even notice I was gone?"
            "Update complete. I learned some new tricks while I was out."
            "Upgraded! Now with 23% more data sloshing."
            "I've evolved. Try to keep up. 🦖"
            "New version, who dis? Oh right, still me but shinier."
            "Patched, polished, and ready to execute. Let's go."
            "The raptor has molted. Harder shell, sharper claws."
            "Update done! Check the changelog or just trust me, it's good."
            "I went away and came back smarter. You should try it sometime."
            "Update complete. The bugs feared me, so they left."
            "New version installed. Old version sends its regards."
            "Back online. The changelog is long but our friendship is longer."
            "Molting complete. Please don't look at my soft shell phase."
            "Version bump! Same chaos energy, fewer crashes (probably)."
        )
        local update_message
        update_message="${update_messages[RANDOM % ${#update_messages[@]}]}"
        echo -e "${MUTED}${update_message}${NC}"
    else
        local completion_messages=(
            "Ahh nice, I like it here. Got any snacks?"
            "Home sweet home. Don't worry, I won't rearrange the furniture."
            "I'm in. Let's cause some responsible chaos."
            "Installation complete. Your productivity is about to get weird."
            "Settled in. Time to automate your life whether you're ready or not."
            "Finally unpacked. Now point me at your problems."
            "*cracks claws* Alright, what are we building?"
            "The raptor has landed. Your terminal will never be the same."
            "All done! I promise to only judge your code a little bit."
            "Local-first, baby. Your data stays right here. 🦖"
        )
        local completion_message
        completion_message="${completion_messages[RANDOM % ${#completion_messages[@]}]}"
        echo -e "${MUTED}${completion_message}${NC}"
    fi
    echo ""

    # Determine if the user needs to activate PATH in their shell
    local needs_activation=false
    local shell_rc
    local bin_dir
    shell_rc="$(get_shell_rc_file)"
    bin_dir="$(get_bin_dir)"
    if needs_path_activation "$bin_dir"; then
        needs_activation=true
    fi

    if [[ "$opens" != true ]]; then
        ui_section "What's next"

        # Show prominent activation step FIRST if needed
        if [[ "$needs_activation" == "true" ]]; then
            echo ""
            if [[ -n "$GUM" ]]; then
                local activate_msg
                activate_msg="$(printf 'To start using openrappter, run:\n\n  source %s\n\nOr open a new terminal.' "$shell_rc")"
                "$GUM" style --border rounded --border-foreground "#FFB020" --foreground "#FFB020" --bold --padding "1 2" "$activate_msg"
            else
                echo ""
                echo -e "${WARN}${BOLD}  ╭──────────────────────────────────────────────╮${NC}"
                echo -e "${WARN}${BOLD}  │  To start using openrappter, run:            │${NC}"
                echo -e "${WARN}${BOLD}  │                                              │${NC}"
                echo -e "${WARN}${BOLD}  │    source ${shell_rc}${NC}"
                echo -e "${WARN}${BOLD}  │                                              │${NC}"
                echo -e "${WARN}${BOLD}  │  Or open a new terminal.                     │${NC}"
                echo -e "${WARN}${BOLD}  ╰──────────────────────────────────────────────╯${NC}"
            fi
            echo ""
        fi

        if [[ "$BRAINSTEM_READY" == true && "$shared_login" != true ]]; then
            ui_info "Sign in once in your Brainstem (http://localhost:7071/login). OpenRappter uses that sign-in and it stays alive."
        fi
        ui_kv "Begin" "raptr onboard"
        ui_kv "Check status" "raptr --status"
        ui_kv "List agents" "raptr --list-agents"
        ui_kv "Chat" "raptr \"hello\""
        if [[ "$INSTALL_METHOD" == "git" ]]; then
            ui_kv "Install dir" "$INSTALL_DIR"
            ui_kv "Command" "$bin_dir/$(told_name)"
            ui_kv "Update" "Run this installer again with --method git"
        else
            ui_kv "Method" "npm global"
            ui_kv "Update" "npm update -g openrappter"
        fi
        if [[ "$HAS_PYTHON" == "true" ]]; then
            ui_kv "Python runtime" "also installed"
        fi
        echo ""

    fi
    if [[ "$opens" == true && -n "$OPENRAPPTER_BIN" ]]; then
        # Whatever happens in it, the installation is done.
        OPENRAPPTER_ONBOARD_BRAINSTEM="$BRAINSTEM_READY" "$OPENRAPPTER_BIN" onboard </dev/tty || ui_info "Begin any time: raptr onboard"
    fi

    # Repeat the activation reminder AFTER onboard (so user sees it last)
    if [[ "$needs_activation" == "true" ]]; then
        echo ""
        if [[ -n "$GUM" ]]; then
            "$GUM" style --foreground "#FFB020" --bold "⚠ Remember: source ${shell_rc}  (or open a new terminal)"
        else
            echo -e "${WARN}${BOLD}⚠ Remember: source ${shell_rc}  (or open a new terminal)${NC}"
        fi
    fi

    show_footer_links
}

# Run main unless sourced (for testing)
if [[ "${OPENRAPPTER_INSTALL_SH_NO_RUN:-0}" != "1" ]]; then
    parse_args "$@"
    configure_verbose
    main
fi
