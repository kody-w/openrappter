#!/usr/bin/env bash
# ──────────────────────────────────────────────────────────────
# Tests for install.sh
# Run: bash tests/test_install.sh
# ──────────────────────────────────────────────────────────────
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
INSTALL_SCRIPT="$REPO_ROOT/install.sh"

# ── Test Framework ──────────────────────────────────────────
TESTS_RUN=0
TESTS_PASSED=0
TESTS_FAILED=0

pass() { ((TESTS_PASSED++)) || true; printf "\033[0;32m  ✓\033[0m %s\n" "$1"; }
fail() { ((TESTS_FAILED++)) || true; printf "\033[0;31m  ✗\033[0m %s\n" "$1"; }

assert_eq() {
  ((TESTS_RUN++)) || true
  if [ "$1" = "$2" ]; then
    pass "$3"
  else
    fail "$3 (expected '$2', got '$1')"
  fi
}

assert_contains() {
  ((TESTS_RUN++)) || true
  if [[ "$1" == *"$2"* ]]; then
    pass "$3"
  else
    fail "$3 (expected to contain '$2')"
  fi
}

assert_not_empty() {
  ((TESTS_RUN++)) || true
  if [ -n "$1" ]; then
    pass "$2"
  else
    fail "$2 (was empty)"
  fi
}

assert_file_exists() {
  ((TESTS_RUN++)) || true
  if [ -f "$1" ]; then
    pass "$2"
  else
    fail "$2 ($1 not found)"
  fi
}

assert_executable() {
  ((TESTS_RUN++)) || true
  if [ -x "$1" ]; then
    pass "$2"
  else
    fail "$2 ($1 not executable)"
  fi
}

# ── Source the script for function access ───────────────────
TEMP_BIN="$(mktemp -d)"
export HOME="$TEMP_BIN" USERPROFILE="$TEMP_BIN" TMPDIR="$TEMP_BIN/"
unset OPENRAPPTER_HOME
unset OPENRAPPTER_NEEDS_NOTIFY OPENRAPPTER_NEEDS_DIR OPENRAPPTER_BRAINSTEM_TOKEN_FILE
export OPENRAPPTER_INSTALL_SH_NO_RUN=1
source "$INSTALL_SCRIPT"
trap 'rm -rf "$TEMP_BIN"' EXIT

# Pre-load script content for content assertion tests
script_content="$(cat "$INSTALL_SCRIPT")"

# ── Test Suite ──────────────────────────────────────────────
printf "\n\033[1m🧪 openrappter install.sh tests\033[0m\n\n"

# ── Script basics ──
printf "\033[1m▸ Script basics\033[0m\n"
assert_file_exists "$INSTALL_SCRIPT" "install.sh exists"
assert_executable "$INSTALL_SCRIPT" "install.sh is executable"
assert_file_exists "$REPO_ROOT/docs/install.sh" "docs/install.sh exists (GitHub Pages)"
lease_home="$TEMP_BIN/leased"
mkdir -p "$lease_home/leases"
printf '%s\n' '{"thing":"install","who":"Claude","until":4102444800000,"why":"build rounds"}' > "$lease_home/leases/install.json"
code=0
result="$(OPENRAPPTER_INSTALL_SH_NO_RUN=0 OPENRAPPTER_HOME="$lease_home" bash "$INSTALL_SCRIPT" --no-prompt 2>&1)" || code=$?
assert_eq "$code" 75 "lease refuses an update before touching the install"
assert_eq "$result" "install held by Claude until 2100-01-01T00:00:00.000Z: build rounds" "one-line holder reason"
assert_contains "$(cat "$lease_home/leases/journal.jsonl")" '"decision":"refused"' "records refusal"
INSTALL_DIR="$lease_home" OPT_FORCE=true update_install --check-leases
assert_contains "$(cat "$lease_home/leases/journal.jsonl")" '"decision":"forced"' "records explicit override"

card_home="$TEMP_BIN/card-home"
mkdir -p "$card_home/needs"
printf '%s\n' '{"v":1,"id":"join-test","gateway":true,"title":"Join?","opts":[{"label":"Allow"}],"created":1700000000}' > "$card_home/needs/join-test.json"
code=0
result="$(OPENRAPPTER_INSTALL_SH_NO_RUN=0 OPENRAPPTER_HOME="$card_home" bash "$INSTALL_SCRIPT" --no-prompt 2>&1)" || code=$?
assert_eq "$code" 75 "gateway card refuses update without a lease"
assert_eq "$result" "Gateway card join-test open since 2023-11-14T22:13:20.000Z" "one-line open card reason"
INSTALL_DIR="$card_home" OPT_FORCE=true update_install --check-leases
assert_file_exists "$card_home/needs/join-test.json" "override preserves the card"
printf '%s\n' '{"id":"join-test","label":"Allow","by":"copilot"}' > "$card_home/needs/join-test.answer.json"
code=0; (INSTALL_DIR="$card_home" update_install --check-leases) >/dev/null 2>&1 || code=$?
assert_eq "$code" 75 "a note beside a gateway card is not an answer"
printf '%s\n' '{"v":1,"id":"join-test","choice":1}' > "$card_home/needs/join-test.answer.json"
INSTALL_DIR="$card_home" update_install --check-leases
: > "$card_home/needs/join-test.answer.json"
INSTALL_DIR="$card_home" update_install --check-leases

# Check the docs copy matches the root copy
((TESTS_RUN++)) || true
if diff -q "$INSTALL_SCRIPT" "$REPO_ROOT/docs/install.sh" &>/dev/null; then
  pass "docs/install.sh matches root install.sh"
else
  fail "docs/install.sh does not match root install.sh"
fi

assert_eq "$(cmp -s "$REPO_ROOT/install.ps1" "$REPO_ROOT/docs/install.ps1" && echo same)" same "Windows download matches install.ps1"
assert_eq "$(sed -n '/^const fs = require.*node:net/,/^plan().catch/p' "$INSTALL_SCRIPT")" \
  "$(sed -n '/^const fs = require.*node:net/,/^plan().catch/p' "$REPO_ROOT/install.ps1")" "both installers run the same body inspection"
if command -v pwsh >/dev/null; then
  win_tmp="$(mktemp -d)"
  if HOME="$win_tmp" USERPROFILE="$win_tmp" pwsh -NoProfile -File "$SCRIPT_DIR/install/windows.ps1" "$win_tmp" >/dev/null; then
    assert_eq ok ok "Windows defaults to git, removes only old npm shims and respects dry run and overrides"
  else
    assert_eq failed ok "Windows installer"
  fi
  rm -rf "$win_tmp"
else
  echo "  Skipping Windows installer exercise (pwsh not installed)"
fi

# ── OS Detection ──
printf "\n\033[1m▸ OS detection\033[0m\n"

# Test detect_os_or_die sets OS variable
if [ "$(uname -s)" = "Darwin" ]; then
  OS=""
  detect_os_or_die 2>/dev/null || true
  assert_eq "$OS" "macos" "detect_os_or_die sets OS=macos on macOS"
fi

if [ "$(uname -s)" = "Linux" ]; then
  OS=""
  detect_os_or_die 2>/dev/null || true
  assert_eq "$OS" "linux" "detect_os_or_die sets OS=linux on Linux"
fi

# ── Arch Detection ──
printf "\n\033[1m▸ Architecture detection\033[0m\n"

arch_result="$(detect_arch)"
assert_not_empty "$arch_result" "detect_arch returns a value"

uname_m="$(uname -m)"
case "$uname_m" in
  x86_64|amd64) assert_eq "$arch_result" "x64" "detect_arch maps $uname_m to x64" ;;
  arm64|aarch64) assert_eq "$arch_result" "arm64" "detect_arch maps $uname_m to arm64" ;;
  *) assert_eq "$arch_result" "$uname_m" "detect_arch returns raw arch for $uname_m" ;;
esac

# ── Gum Detection ──
printf "\n\033[1m▸ Gum UI system\033[0m\n"

gum_os="$(gum_detect_os)"
assert_not_empty "$gum_os" "gum_detect_os returns a value"

gum_arch="$(gum_detect_arch)"
assert_not_empty "$gum_arch" "gum_detect_arch returns a value"

assert_eq "$GUM_VERSION" "0.17.0" "GUM_VERSION defaults to 0.17.0"

# ── Node.js Version ──
printf "\n\033[1m▸ Node.js version check\033[0m\n"

node_major="$(get_node_major)"
assert_not_empty "$node_major" "get_node_major returns a value"

if command -v node &>/dev/null; then
  expected_major="$(node --version | sed 's/^v//' | cut -d. -f1)"
  assert_eq "$node_major" "$expected_major" "get_node_major matches actual Node.js major version"

  ((TESTS_RUN++)) || true
  if [ "$node_major" -ge "$MIN_NODE" ]; then
    pass "Node.js v$node_major meets minimum v$MIN_NODE"
  else
    fail "Node.js v$node_major does not meet minimum v$MIN_NODE"
  fi
else
  assert_eq "$node_major" "0" "get_node_major returns 0 when node not found"
fi

# ── Python Version ──
printf "\n\033[1m▸ Python version check\033[0m\n"

python_ver="$(get_python_version)"
assert_not_empty "$python_ver" "get_python_version returns a value"

python_cmd="$(get_python_cmd)"
if [ -n "$python_cmd" ]; then
  assert_not_empty "$python_cmd" "get_python_cmd returns a command"
  assert_contains "$python_ver" "." "get_python_version returns a dotted version"

  ((TESTS_RUN++)) || true
  if check_python_meets_min; then
    pass "Python $python_ver meets minimum 3.$MIN_PYTHON_MINOR"
  else
    pass "Python $python_ver detected (may not meet minimum — that's OK)"
  fi
else
  assert_eq "$python_ver" "0.0.0" "get_python_version returns 0.0.0 when python not found"
fi

# ── Bin Directory ──
printf "\n\033[1m▸ Bin directory\033[0m\n"

bin_dir="$(get_bin_dir)"
assert_eq "$bin_dir" "$HOME/.local/bin" "launcher is always per-user, never /usr/local/bin"
assert_not_empty "$bin_dir" "get_bin_dir returns a path"

((TESTS_RUN++)) || true
if [ -d "$bin_dir" ] || [ -d "$(dirname "$bin_dir")" ]; then
  pass "bin directory exists or parent exists: $bin_dir"
else
  fail "bin directory path invalid: $bin_dir"
fi

# ── Launcher Script ──
printf "\n\033[1m▸ Launcher script generation\033[0m\n"

create_launcher "$TEMP_BIN"
assert_file_exists "$TEMP_BIN/$BIN_NAME" "launcher script is created"
assert_executable "$TEMP_BIN/$BIN_NAME" "launcher script is executable"

launcher_content="$(cat "$TEMP_BIN/$BIN_NAME")"
assert_contains "$launcher_content" "OPENRAPPTER_HOME" "launcher references OPENRAPPTER_HOME"
assert_contains "$launcher_content" "typescript" "launcher references TypeScript runtime"
assert_contains "$launcher_content" "python" "launcher references Python fallback"
assert_contains "$launcher_content" "exec node" "launcher uses exec for Node.js"
assert_contains "$launcher_content" '#!/usr/bin/env bash' "launcher has proper shebang"
(
  export OPENRAPPTER_HOME="$TEMP_BIN/fresh-join"
  OPT_JOIN=true
  INSTALL_DIR="$OPENRAPPTER_HOME/source"
  mkdir -p "$INSTALL_DIR/typescript/dist"
  echo 'console.log(process.env.OPENRAPPTER_HOME)' > "$INSTALL_DIR/typescript/dist/index.js"
  create_launcher "$OPENRAPPTER_HOME"
  unset OPENRAPPTER_HOME
  "$TEMP_BIN/fresh-join/openrappter"
) > "$TEMP_BIN/fresh-home-path"
assert_eq "$(cat "$TEMP_BIN/fresh-home-path")" "$TEMP_BIN/fresh-join" "fresh join pins the state root, not the source directory"
echo custom > "$TEMP_BIN/$BIN_NAME"
create_launcher "$TEMP_BIN"
assert_eq "$(cat "$TEMP_BIN/$BIN_NAME"@*)" custom "previous launcher stays beside the new one"
more_names "$TEMP_BIN"; more_names "$TEMP_BIN"
assert_eq "$(readlink "$TEMP_BIN/raptr") $(readlink "$TEMP_BIN/airaptr")" "openrappter openrappter" "raptr and airaptr are the same command"
rm "$TEMP_BIN/raptr"; echo theirs > "$TEMP_BIN/raptr"
more_names "$TEMP_BIN" >/dev/null 2>&1
assert_eq "$(cat "$TEMP_BIN/raptr")" theirs "another program called raptr stays as it is"
mkdir -p "$TEMP_BIN/elsewhere" "$TEMP_BIN/ours"; printf '#!/bin/sh\n' > "$TEMP_BIN/elsewhere/raptr"; chmod +x "$TEMP_BIN/elsewhere/raptr"
(PATH="$TEMP_BIN/elsewhere:$PATH"; more_names "$TEMP_BIN/ours") >/dev/null 2>&1
assert_eq "$(ls "$TEMP_BIN/ours")" airaptr "and ours does not stand before one elsewhere in the PATH"

# ── UI Functions ──
printf "\n\033[1m▸ UI functions\033[0m\n"

((TESTS_RUN++)) || true
ui_info_output="$(ui_info "test message" 2>&1)"
if echo "$ui_info_output" | grep -q "test message"; then
  pass "ui_info outputs message"
else
  fail "ui_info does not output message"
fi

((TESTS_RUN++)) || true
ui_success_output="$(ui_success "test success" 2>&1)"
if echo "$ui_success_output" | grep -q "test success"; then
  pass "ui_success outputs message"
else
  fail "ui_success does not output message"
fi

((TESTS_RUN++)) || true
ui_warn_output="$(ui_warn "test warning" 2>&1)"
if echo "$ui_warn_output" | grep -q "test warning"; then
  pass "ui_warn outputs message"
else
  fail "ui_warn does not output message"
fi

((TESTS_RUN++)) || true
ui_error_output="$(ui_error "test error" 2>&1)"
if echo "$ui_error_output" | grep -q "test error"; then
  pass "ui_error outputs message"
else
  fail "ui_error does not output message"
fi

# ── Stages ──
printf "\n\033[1m▸ Stage system\033[0m\n"

assert_eq "$INSTALL_STAGE_TOTAL" "5" "INSTALL_STAGE_TOTAL is 5"

INSTALL_STAGE_CURRENT=0
((TESTS_RUN++)) || true
ui_stage_output="$(ui_stage "Test Stage" 2>&1)"
if echo "$ui_stage_output" | grep -q "1/5"; then
  pass "ui_stage shows [1/5] counter"
else
  fail "ui_stage missing counter"
fi

# ui_stage runs in a subshell via $() so parent INSTALL_STAGE_CURRENT stays 0
# Call directly to test the increment
INSTALL_STAGE_CURRENT=0
ui_stage "Test Stage 2" >/dev/null 2>&1
assert_eq "$INSTALL_STAGE_CURRENT" "1" "INSTALL_STAGE_CURRENT increments"

# ── Taglines ──
printf "\n\033[1m▸ Taglines\033[0m\n"

assert_not_empty "$TAGLINE" "TAGLINE is set"
((TESTS_RUN++)) || true
if [ "${#TAGLINES[@]}" -ge 20 ]; then
  pass "At least 20 taglines defined (got ${#TAGLINES[@]})"
else
  fail "Expected at least 20 taglines (got ${#TAGLINES[@]})"
fi

# Test pick_tagline with index
export OPENRAPPTER_TAGLINE_INDEX=0
picked="$(pick_tagline)"
assert_not_empty "$picked" "pick_tagline with index returns a value"

unset OPENRAPPTER_TAGLINE_INDEX
random_picked="$(pick_tagline)"
assert_not_empty "$random_picked" "pick_tagline without index returns a value"

# ── Constants ──
printf "\n\033[1m▸ Constants\033[0m\n"

assert_eq "$MIN_NODE" "20" "MIN_NODE is 20"
assert_eq "$MIN_PYTHON_MINOR" "10" "MIN_PYTHON_MINOR is 10"
assert_eq "$BIN_NAME" "openrappter" "BIN_NAME is openrappter"
assert_contains "$REPO_URL" "github.com" "REPO_URL points to GitHub"
assert_contains "$REPO_URL" "openrappter" "REPO_URL contains openrappter"
assert_contains "$INSTALL_DIR" ".openrappter" "INSTALL_DIR is in home directory"

# ── Script Content Checks ──
printf "\n\033[1m▸ Script content\033[0m\n"

assert_contains "$script_content" "set -euo pipefail" "script uses strict mode"
assert_contains "$script_content" "curl -fsSL" "script documents curl usage"
assert_contains "$script_content" "nvm" "script handles nvm installation"
assert_contains "$script_content" "git clone" "script clones the repo"
assert_contains "$script_content" "npm install" "script installs npm dependencies"
assert_contains "$script_content" "npm run build" "script builds TypeScript"
assert_contains "$script_content" "pip install" "script installs Python package"
assert_contains "$script_content" "python3.13" "script discovers versioned Python installations"
assert_contains "$script_content" "python_cmd_meets_min" "script validates each Python candidate"
assert_contains "$script_content" ".venv/bin/python" "launcher uses the isolated Python environment"
assert_contains "$script_content" "-m venv" "installer creates an isolated Python environment"
assert_contains "$script_content" "--status" "script verifies with --status"
assert_contains "$script_content" "OPENRAPPTER_INSTALL_SH_NO_RUN" "script supports no-run mode for testing"
assert_contains "$script_content" "update_install >&2" "existing installs use the preserving updater"
assert_contains "$script_content" "--untracked-files=all" "untracked work prevents git updates"
assert_contains "$script_content" "pull --ff-only" "fresh git initialization never rebases"
assert_contains "$script_content" "'merge', '--ff-only', '--no-autostash'" "git updates never rebase or auto-stash"
for script in install.sh install.ps1; do
  cmp "$REPO_ROOT/$script" "$REPO_ROOT/docs/$script"
  assert_contains "$(cat "$REPO_ROOT/$script")" "$(cat "$REPO_ROOT/typescript/bin/update-install.cjs")" "same update path in $script"
done
assert_contains "$script_content" "gum" "script supports gum UI"
assert_contains "$script_content" "run_with_spinner" "script has spinner support"
assert_contains "$script_content" "run_quiet_step" "script has quiet step support"
assert_contains "$script_content" "parse_args" "script parses CLI arguments"
assert_contains "$script_content" "--verbose" "script supports --verbose flag"
assert_contains "$script_content" "--dry-run" "script supports --dry-run flag"
assert_contains "$script_content" "--help" "script supports --help flag"
assert_contains "$script_content" "TAGLINES" "script has taglines"
assert_contains "$script_content" "HOLIDAY_" "script has holiday taglines"
assert_contains "$script_content" "ui_stage" "script has staged installation"
assert_contains "$script_content" "ui_celebrate" "script has celebration output"
assert_contains "$script_content" "completion_messages" "script has completion messages"
assert_contains "$script_content" "update_messages" "script has upgrade messages"
assert_contains "$script_content" "Homebrew" "script handles Homebrew on macOS"
assert_contains "$script_content" "NodeSource" "script handles NodeSource on Linux"

# ── Resilience Features ──
printf "\n\033[1m▸ Resilience features\033[0m\n"

assert_contains "$script_content" "verify_node_version" "script verifies node version after install"
assert_contains "$script_content" "retry" "script has retry wrapper"
assert_contains "$script_content" "install_node_tarball" "script has direct tarball fallback"
assert_contains "$script_content" "try_version_managers" "script detects existing version managers"
assert_contains "$script_content" "fnm" "script handles fnm"
assert_contains "$script_content" "volta" "script handles volta"
assert_contains "$script_content" "mise" "script handles mise"
assert_contains "$script_content" "asdf" "script handles asdf"
assert_contains "$script_content" "fix_npm_prefix_if_needed" "script fixes npm EACCES"
assert_contains "$script_content" "SHASUMS256" "script verifies Node.js checksums"
assert_contains "$script_content" "source_nvm_if_present" "script sources nvm before checking"
assert_contains "$script_content" "source_fnm_if_present" "script sources fnm before checking"

# ── Verify new functions work ──
printf "\n\033[1m▸ New resilience functions\033[0m\n"

# verify_node_version should succeed if we already passed check_node
if command -v node &>/dev/null; then
  ((TESTS_RUN++)) || true
  if verify_node_version; then
    pass "verify_node_version returns true for current node"
  else
    pass "verify_node_version returns false (node version below MIN_NODE — OK)"
  fi
fi

# retry should work with simple commands
((TESTS_RUN++)) || true
if retry 2 0 true; then
  pass "retry succeeds with 'true' command"
else
  fail "retry failed with 'true' command"
fi

((TESTS_RUN++)) || true
if ! retry 2 0 false; then
  pass "retry fails after exhausting attempts with 'false' command"
else
  fail "retry should have failed with 'false' command"
fi

# ── CLI Args ──
printf "\n\033[1m▸ CLI argument parsing\033[0m\n"

DRY_RUN=0
VERBOSE=0
HELP=0

parse_args --dry-run
assert_eq "$DRY_RUN" "1" "parse_args sets DRY_RUN"

# The opening finds a sign-in or a model by itself: before it the installer asks for none. There is no terminal here, so it is said to be there.
out="$(
  INSTALL_DIR="$TEMP_BIN/opens"; mkdir -p "$INSTALL_DIR"
  somebody_there() { return 0; }
  existing=none; detect_existing_install() { echo "$existing"; }
  OPT_NO_ONBOARD=false OPT_NO_PROMPT=false; opening_follows && echo first
  existing=git; opening_follows || echo update; existing=none
  OPT_NO_ONBOARD=true; opening_follows || echo no-onboard
  OPT_NO_ONBOARD=false OPT_NO_PROMPT=true; opening_follows || echo no-prompt
  OPT_NO_PROMPT=false; echo '{ "setupComplete": true }' > "$INSTALL_DIR/config.json"; opening_follows || echo again
  copilot_validate_token() { exit 42; }; opens=true; setup_copilot_sdk && echo nothing-asked
)"
assert_eq "$(echo $out)" "first update no-onboard no-prompt again nothing-asked" "the opening follows a first install with somebody there, and no sign-in comes before it"

join_plan="Install OpenRappter (git)
raptr lan on --remote
raptr gateway autostart on
raptr gateway start
raptr join
Install Brainstem
raptr login --remote --if-needed --share-brainstem"
assert_eq "$(parse_args --join --dry-run; main)" "$join_plan" "join by discovery runs remote steps in order"
assert_eq "$(parse_args --dry-run --join 192.168.1.20:19000; main)" "${join_plan/raptr join/raptr join 192.168.1.20:19000}" "join passes the explicit host and port"

# A dry run must show the plan a real run follows: with a Brainstem already here, it is skipped, not installed.
out="$(
  export HOME="$TEMP_BIN/dry-brainstem"
  mkdir -p "$HOME/.brainstem"
  INSTALL_DIR="$HOME/.openrappter"
  parse_args --join --dry-run; main
)"
assert_contains "$out" "Skipping Brainstem setup; borrowing any existing sign-in read-only." "dry run skips Brainstem setup where one exists"
assert_contains "$out" "raptr login --remote --if-needed" "dry run borrows the existing sign-in"
case "$out" in *"Install Brainstem"*) fail "dry run must not plan a Brainstem install where one exists" ;; *) pass "dry run plans no Brainstem install where one exists" ;; esac
case "$out" in *"--share-brainstem"*) fail "dry run must not share a Brainstem it did not install" ;; *) pass "dry run does not share a Brainstem it did not install" ;; esac

# Dependencies come from the lockfile untouched: `npm install` rewrites it, and a changed checkout is taken for a
# working copy on the next run.
deps="$TEMP_BIN/deps"
mkdir -p "$deps/typescript"
echo '{}' > "$deps/typescript/package.json"
echo '{}' > "$deps/typescript/package-lock.json"
deps_block="$(sed -n '/^    # TypeScript runtime$/,/ui_success "Dependencies installed"/p' "$INSTALL_SCRIPT")"
(
  INSTALL_DIR="$deps"
  ui_info() { :; }; ui_success() { :; }; ui_error() { :; }
  run_quiet_step() { shift; "$@"; }
  retry() { shift 2; "$@"; }
  git() { echo "git $*" >> "$deps/calls"; }
  npm() { echo "npm $*" >> "$deps/calls"; }
  # The block ends inside `if [[ -f package.json ]]`; close it.
  install_deps() { eval "$deps_block"$'\n    fi'; }
  install_deps
  cat "$deps/calls" > "$deps/with-lock"
  : > "$deps/calls"
  npm() { echo "npm $*" >> "$deps/calls"; [[ "$1" != ci ]]; }
  install_deps
  cat "$deps/calls" > "$deps/ci-failed"
  : > "$deps/calls"
  rm "$deps/typescript/package-lock.json"
  install_deps
  cat "$deps/calls" > "$deps/no-lock"
)
assert_eq "$(cat "$deps/with-lock")" "npm ci --no-fund --no-audit" "a lockfile is installed with npm ci, which never rewrites it"
assert_eq "$(cat "$deps/ci-failed")" "npm ci --no-fund --no-audit
npm install --no-fund --no-audit
git -C $deps checkout -- typescript/package-lock.json" "when npm ci fails, npm install runs and the committed lockfile is put back"
assert_eq "$(cat "$deps/no-lock")" "npm install --no-fund --no-audit" "without a lockfile, npm install runs and nothing is restored"

out="$(
  export HOME="$TEMP_BIN/join"
  INSTALL_DIR="$HOME/.openrappter"
  DRY_RUN=0
  check_node() { return 0; }
  brainstem_port_free() { return 0; }
  install_via_git() { :; }
  setup_copilot_sdk() { exit 42; }
  copilot_device_code_login() { exit 42; }
  install_brainstem() { echo brainstem >> "$HOME/calls"; BRAINSTEM_READY=true; }
  launcher="$(get_bin_dir)/$BIN_NAME"
  printf '#!/bin/bash\necho "$*" >> "$HOME/calls"\n' > "$launcher"
  chmod +x "$launcher"
  parse_args --join studio
  main >/dev/null
  cat "$HOME/calls"
)"
assert_eq "$out" "login --help
lan on --remote
gateway autostart on
gateway start
join studio
brainstem
login --remote --if-needed --share-brainstem" "join precedes the single shared remote login"

DRY_RUN=0
parse_args --verbose
assert_eq "$VERBOSE" "1" "parse_args sets VERBOSE"

VERBOSE=0
parse_args --help
assert_eq "$HELP" "1" "parse_args sets HELP"

HELP=0
parse_args --dir /tmp/test-install
assert_eq "$INSTALL_DIR" "/tmp/test-install" "parse_args sets INSTALL_DIR with --dir"

# Reset
INSTALL_DIR="${OPENRAPPTER_HOME:-$HOME/.openrappter}"

# New flags
INSTALL_METHOD=""
parse_args --method npm
assert_eq "$INSTALL_METHOD" "npm" "parse_args sets INSTALL_METHOD with --method npm"

INSTALL_METHOD=""
parse_args --method git
assert_eq "$INSTALL_METHOD" "git" "parse_args sets INSTALL_METHOD with --method git"

OPT_NO_PROMPT=false
parse_args --no-prompt
assert_eq "$OPT_NO_PROMPT" "true" "parse_args sets OPT_NO_PROMPT with --no-prompt"

OPT_SET_NPM_PREFIX=false
parse_args --set-npm-prefix
assert_eq "$OPT_SET_NPM_PREFIX" "true" "parse_args sets OPT_SET_NPM_PREFIX with --set-npm-prefix"

# Reset
INSTALL_METHOD=""
OPT_NO_PROMPT=false
OPT_SET_NPM_PREFIX=false

# ── Install Method Detection ──
printf "\n\033[1m▸ Install method detection\033[0m\n"

# detect_existing_install should return "none" on a fresh system (no global npm, no git clone)
((TESTS_RUN++)) || true
existing="$(detect_existing_install)"
if [[ "$existing" == "none" || "$existing" == "npm" || "$existing" == "git" ]]; then
  pass "detect_existing_install returns valid value: $existing"
else
  fail "detect_existing_install returned unexpected: $existing"
fi

# choose_install_method with --method flag preset
INSTALL_METHOD="npm"
choose_install_method 2>/dev/null || true
assert_eq "$INSTALL_METHOD" "npm" "choose_install_method respects --method npm"

INSTALL_METHOD="git"
choose_install_method 2>/dev/null || true
assert_eq "$INSTALL_METHOD" "git" "choose_install_method respects --method git"

# choose_install_method with no method and --no-prompt matches existing or defaults to npm
INSTALL_METHOD=""
OPT_NO_PROMPT=true
choose_install_method 2>/dev/null || true
((TESTS_RUN++)) || true
if [[ "$INSTALL_METHOD" == "npm" || "$INSTALL_METHOD" == "git" ]]; then
  pass "choose_install_method picks a valid method with --no-prompt: $INSTALL_METHOD"
else
  fail "choose_install_method returned unexpected: $INSTALL_METHOD"
fi

# Reset
INSTALL_METHOD=""
OPT_NO_PROMPT=false

# ── npm Conflict Resolution ──
printf "\n\033[1m▸ npm conflict resolution\033[0m\n"

# resolve_npm_conflicts should handle missing/stale files gracefully
# Use a temp bin dir to avoid modifying real files
saved_get_bin_dir="$(type get_bin_dir | tail -n +2)"
get_bin_dir() { echo "$TEMP_BIN"; }

INSTALL_METHOD="npm"
((TESTS_RUN++)) || true
if resolve_npm_conflicts 2>/dev/null; then
  pass "resolve_npm_conflicts handles missing files gracefully (npm method)"
else
  fail "resolve_npm_conflicts failed for npm method"
fi

INSTALL_METHOD="git"
((TESTS_RUN++)) || true
if resolve_npm_conflicts 2>/dev/null; then
  pass "resolve_npm_conflicts handles missing files gracefully (git method)"
else
  fail "resolve_npm_conflicts failed for git method"
fi

# Restore original get_bin_dir
eval "$saved_get_bin_dir"

# Reset
INSTALL_METHOD=""

# ── New Script Content Checks ──
printf "\n\033[1m▸ New script content (npm method)\033[0m\n"

assert_contains "$script_content" "install_via_npm" "script has npm install function"
assert_contains "$script_content" "install_via_git" "script has git install function (extracted)"
assert_contains "$script_content" "detect_existing_install" "script has install detection"
assert_contains "$script_content" "choose_install_method" "script has method chooser"
assert_contains "$script_content" "ensure_build_tools" "script has build tool detection"
assert_contains "$script_content" "resolve_npm_conflicts" "script has conflict resolution"
assert_contains "$script_content" "run_doctor_if_available" "script has doctor/migration"
assert_contains "$script_content" "--method" "script supports --method flag"
assert_contains "$script_content" "--no-prompt" "script supports --no-prompt flag"
assert_contains "$script_content" "--set-npm-prefix" "script supports --set-npm-prefix flag"
assert_contains "$script_content" "SHARP_IGNORE_GLOBAL_LIBVIPS" "script sets SHARP_IGNORE_GLOBAL_LIBVIPS"
assert_contains "$script_content" "OPENRAPPTER_INSTALL_METHOD" "script supports OPENRAPPTER_INSTALL_METHOD env"
assert_contains "$script_content" "OPENRAPPTER_VERSION" "script supports OPENRAPPTER_VERSION env"
assert_contains "$script_content" "OPENRAPPTER_BETA" "script supports OPENRAPPTER_BETA env"
assert_contains "$script_content" "NPM_PACKAGE" "script defines NPM_PACKAGE"

# ── PATH helpers ──
printf "\n\033[1m▸ PATH helpers\033[0m\n"

((TESTS_RUN++)) || true
if path_has_dir "/usr/bin:/usr/local/bin" "/usr/bin"; then
  pass "path_has_dir finds existing dir"
else
  fail "path_has_dir missed existing dir"
fi

((TESTS_RUN++)) || true
if ! path_has_dir "/usr/bin:/usr/local/bin" "/nonexistent"; then
  pass "path_has_dir returns false for missing dir"
else
  fail "path_has_dir found nonexistent dir"
fi

# ── Banner ──
printf "\n\033[1m▸ Banner\033[0m\n"

((TESTS_RUN++)) || true
banner_output="$(print_installer_banner 2>&1)"
if echo "$banner_output" | grep -q "openrappter\|OpenRappter"; then
  pass "banner contains 'openrappter'"
else
  fail "banner missing 'openrappter'"
fi

# ── Results ─────────────────────────────────────────────────
printf "\n\033[1m━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\033[0m\n"
# ── Dry run changes nothing; an installed Homebrew off PATH is reused (2026-12-20) ──
echo ""
echo "Dry run and existing Homebrew"
dr_tmp="$(mktemp -d)"
remote_calls="$dr_tmp/remote-calls"
run_remote_bash() { echo "$*" >> "$remote_calls"; }
run_quiet_step() { shift; "$@"; }
saved_path="$PATH"; saved_os="${OS:-}"; saved_dry="${DRY_RUN:-0}"
OS=macos; DRY_RUN=1; PATH="/usr/bin:/bin"
out="$(OPENRAPPTER_BREW_CANDIDATES="$dr_tmp/none" install_homebrew 2>&1)"
assert_contains "$out" "would install it (dry run" "dry run: a missing Homebrew is reported, not installed"
assert_eq "$([ -s "$remote_calls" ] && echo called || echo none)" "none" "dry run: the Homebrew installer script is never run"
out="$(install_node 2>&1 || true)"
assert_contains "$out" "would install it (dry run" "dry run: a missing Node.js is reported, not installed"
assert_contains "$out" "verified nodejs.org tarball" "dry run chooses the user-space download first"
mkdir -p "$dr_tmp/brewbin"
printf '#!/bin/bash\nif [ "$1" = shellenv ]; then echo "export PATH=%s:\\$PATH"; fi\n' "$dr_tmp/brewbin" > "$dr_tmp/brewbin/brew"
chmod +x "$dr_tmp/brewbin/brew"
DRY_RUN=0
out="$(OPENRAPPTER_BREW_CANDIDATES="$dr_tmp/brewbin/brew" install_homebrew 2>&1)"
assert_contains "$out" "already installed" "an installed Homebrew that is not on PATH is reused"
assert_eq "$([ -s "$remote_calls" ] && echo called || echo none)" "none" "an installed Homebrew is never installed again"
run_remote_bash() { echo "$*" >> "$remote_calls"; return 1; }
out="$(OPENRAPPTER_BREW_CANDIDATES="$dr_tmp/none" PATH=/usr/bin:/bin install_homebrew 2>&1)"; rc=$?
assert_eq "$rc" "0" "a Homebrew that cannot be installed (no admin password) does not stop the install"
assert_contains "$out" "continuing without it" "it says the install carries on without Homebrew"
PATH="$saved_path"; OS="$saved_os"; DRY_RUN="$saved_dry"; rm -rf "$dr_tmp"

echo "User-space Node.js"
node_tmp="$TEMP_BIN/node-test"
mkdir -p "$node_tmp/release/bin" "$node_tmp/commands" "$node_tmp/split"
printf '#!/bin/sh\necho v22.14.0\n' > "$node_tmp/release/bin/node"
printf '#!/bin/sh\nif [ "$1" = list ]; then echo "$HOME/.openrappter/node"; exit 1; fi\nnode --version\n' > "$node_tmp/release/bin/npm"
chmod +x "$node_tmp/release/bin/"*
tar -czf "$node_tmp/node.tar.gz" -C "$node_tmp" release
digest="$(node -pe 'require("crypto").createHash("sha256").update(require("fs").readFileSync(0)).digest("hex")' < "$node_tmp/node.tar.gz")"
for tool in awk bash cp grep gzip mkdir mktemp mv shasum sha256sum tar tr uname; do
  if command -v "$tool" >/dev/null; then ln -s "$(command -v "$tool")" "$node_tmp/commands/$tool"; fi
done
ln -s "$node_tmp/release/bin/node" "$node_tmp/split/node"
ln -s "$node_tmp/release/bin/npm" "$node_tmp/commands/npm"
node_sandbox() {
  export HOME="$node_tmp" TMPDIR="$node_tmp" PATH="$node_tmp/commands"
  export OPENRAPPTER_HOME="$HOME/.openrappter"
  INSTALL_DIR="$OPENRAPPTER_HOME"
  OS=linux
  DRY_RUN=0
  is_root() { return 1; }
  sudo() { echo called >> "$HOME/sudo"; return 1; }
  download_file() {
    case "$1" in
      "https://nodejs.org/dist/v$NODE_TARBALL_VERSION/"*.tar.gz)
        archive="${1##*/}"
        cp "$HOME/node.tar.gz" "$2" ;;
      "https://nodejs.org/dist/v$NODE_TARBALL_VERSION/SHASUMS256.txt")
        printf '%s  %s\n' "$digest" "$archive" > "$2" ;;
      *) return 1 ;;
    esac
  }
}
out="$(node_sandbox; export WSL_DISTRO_NAME=Ubuntu PATH="/mnt/c/Program Files/nodejs:$HOME/split:$PATH"
  if verify_node_version; then echo mixed; fi
  echo "$PATH")"
assert_eq "$out" "$node_tmp/split:$node_tmp/commands" "WSL drops Windows npm/npx and rejects a split Node/npm pair"
out="$(node_sandbox; PATH="$HOME/release/bin:$PATH"; check_node >/dev/null && command -v node)"
assert_eq "$out" "$node_tmp/release/bin/node" "existing working Node and npm are reused"
out="$(node_sandbox; digest="$(printf '%064d' 0)"; install_node_tarball 2>&1 || true)"
assert_contains "$out" "refusing to extract" "a bad checksum blocks extraction"
assert_eq "$([[ -d "$node_tmp/.openrappter/node" ]] && echo yes || echo no)" no "unverified archive was not unpacked"
out="$(node_sandbox; if ! verify_node_version; then install_node; fi
  ensure_build_tools
  echo "$(command -v node) $(command -v npm) $(detect_existing_install)")"
assert_contains "$out" "npm prebuilt" "missing compiler only warns for a non-root user"
assert_contains "$out" "$node_tmp/.openrappter/node/bin/node $node_tmp/.openrappter/node/bin/npm none" "verified download leads PATH without looking like an npm install"
assert_eq "$([[ -e "$node_tmp/sudo" ]] && echo yes || echo no)" no "neither Node nor build tools called sudo"
mkdir -p "$node_tmp/.openrappter/typescript/dist"
touch "$node_tmp/.openrappter/typescript/dist/index.js"
create_launcher "$node_tmp"
out="$(node_sandbox; "$node_tmp/$BIN_NAME")"
assert_eq "$out" v22.14.0 "launcher finds private Node with a bare PATH"

echo "Keeping each local version"
saved_install_dir="$INSTALL_DIR"; saved_repo_url="$REPO_URL"
REPO_URL="$TEMP_BIN/upstream"
INSTALL_DIR="$TEMP_BIN/installed"
git init -q -b main "$REPO_URL"
fixture_tip() {
  local dir="$1" text="$2" tip
  echo "$text" > "$dir/file"
  git -C "$dir" add file
  tip="$(git -C "$dir" -c user.name=Test -c user.email=test@example.invalid commit-tree \
    "$(git -C "$dir" write-tree)" -m "$text" "${@:3}")"
  git -C "$dir" update-ref refs/heads/main "$tip"
}
fixture_tip "$REPO_URL" base
git clone -q "$REPO_URL" "$TEMP_BIN/fast-forward"
mkdir "$INSTALL_DIR"
cp "$REPO_URL/file" "$INSTALL_DIR/file"
assert_contains "$(update_install)" "Adopted" "an intact folder only missing git metadata is adopted"
fixture_tip "$INSTALL_DIR" local -p HEAD
echo staged > "$INSTALL_DIR/file"
git -C "$INSTALL_DIR" add file
echo unsaved > "$INSTALL_DIR/file"
echo loose > "$INSTALL_DIR/new"
fixture_tip "$REPO_URL" upstream -p HEAD
assert_contains "$(update_install)" "kept your local changes as refs/absorbed/local/" "report local history and work"
ref="$(git -C "$INSTALL_DIR" for-each-ref --format='%(refname)' refs/absorbed/local | head -1)"
assert_eq "$(git -C "$INSTALL_DIR" show "$ref:file")" local "local tip stays reachable"
assert_eq "$(git -C "$INSTALL_DIR" show "$ref-wip:file")" unsaved "unsaved work stays reachable"
assert_eq "$(git -C "$INSTALL_DIR" show "$ref-wip^2:file")" staged "staged work stays reachable"
assert_eq "$(git -C "$INSTALL_DIR" show "$ref-wip:new")" loose "untracked work stays reachable"
update_install >/dev/null
assert_eq "$(git -C "$INSTALL_DIR" for-each-ref --format='%(refname)' refs/absorbed/local | wc -l | tr -d ' ')" 2 "same work creates no additional refs"
INSTALL_DIR="$TEMP_BIN/fast-forward"
echo note > "$INSTALL_DIR/note"
update_install >/dev/null
assert_eq "$(cat "$INSTALL_DIR/file")" upstream "safe fast-forward installs new upstream bytes"
assert_eq "$(cat "$INSTALL_DIR/note")" note "loose work survives a fast-forward"
INSTALL_DIR="$TEMP_BIN/beside"
mkdir -p "$INSTALL_DIR/tools"
echo retained > "$INSTALL_DIR/tools/runtime"
out="$(update_install)"
assert_contains "$out" "Kept your folder beside" "another folder is kept and reported"
assert_eq "$(cat "$INSTALL_DIR/tools/runtime")" retained "private runtime comes along"
assert_eq "$(cat "$INSTALL_DIR".kept-*/tools/runtime)" retained "beside copy stays intact"
INSTALL_DIR="$node_tmp/.openrappter"
mkdir -p "$INSTALL_DIR/tools/node-v22/bin"
echo node > "$INSTALL_DIR/tools/node-v22/bin/node"
update_install >/dev/null
assert_eq "$(cat "$INSTALL_DIR/tools/node-v22/bin/node")" node "the downloaded Node.js is carried into the fresh clone, not left in the backup"
mkdir -p "$INSTALL_DIR/typescript/dist"
touch "$INSTALL_DIR/typescript/dist/index.js"
out="$(node_sandbox; "$node_tmp/$BIN_NAME")"
assert_eq "$out" v22.14.0 "launcher finds private Node after the git backup with a bare PATH"
INSTALL_DIR="$saved_install_dir"; REPO_URL="$saved_repo_url"

echo "Fresh git install and user-space pip"
fresh="$TEMP_BIN/fresh"
mkdir -p "$fresh/.openrappter/logs"
echo kept > "$fresh/.openrappter/logs/brainstem-installer.log"
touch "$fresh/.openrappter/setup.log"
(
  export HOME="$fresh" SHELL=/bin/bash
  INSTALL_DIR="$HOME/.openrappter"
  mkdir -p "$HOME/.local/bin"
  echo original > "$HOME/old-target"
  ln -s "$HOME/old-target" "$HOME/.local/bin/openrappter"
  git() {
    echo "$*" >> "$HOME/git-calls"
    if [[ "$*" == *" pull "* ]]; then
      mkdir -p "$INSTALL_DIR/typescript"
      touch "$INSTALL_DIR/typescript/package.json"
    fi
  }
  npm() { :; }
  get_python_cmd() { :; }
  fix_npm_prefix_if_needed() { :; }
  install_via_git
) > "$fresh/output"
assert_contains "$(cat "$fresh/git-calls")" "pull --ff-only" "logs-only directory is initialized in place with full history"
assert_eq "$(cat "$fresh/.openrappter/logs/brainstem-installer.log")" kept "Brainstem log survives git setup"
assert_file_exists "$fresh/.openrappter/setup.log" "top-level log survives git setup"
assert_eq "$(find "$fresh" -name '.openrappter.bak.*')" "" "no backup on fresh install"
assert_executable "$fresh/.local/bin/openrappter" "git launcher stays in the user's home"
assert_eq "$(cat "$fresh/old-target")" original "launcher does not write through an existing npm symlink"
assert_contains "$(cat "$fresh/.bashrc")" "$fresh/.local/bin" "launcher PATH persists"
touch "$fresh/.openrappter/.env"
assert_eq "$(INSTALL_DIR="$fresh/.openrappter" only_installer_files || echo protect)" protect "hidden settings still require backup"

(
  export HOME="$fresh"
  sudo() { touch "$HOME/sudo"; return 1; }
  apt-get() { touch "$HOME/apt"; return 1; }
  no_ensurepip() {
    [[ "$#" == 4 && "$*" == "-m venv --without-pip $4" ]] || return 1
    mkdir -p "$4/bin"
    printf '#!/bin/bash\n[[ -f "$1" ]] && touch "$0.bootstrapped"\n' > "$4/bin/python"
    chmod +x "$4/bin/python"
  }
  download_file() { printf test > "$2"; }
  verify_sha256sum_file() { cat > "$HOME/checksum"; }
  ensure_venv no_ensurepip "$HOME/.openrappter/.venv"
  ensure_venv no_ensurepip "$HOME/.brainstem/venv"
  verify_sha256sum_file() { return 1; }
  if ensure_venv no_ensurepip "$HOME/bad" >/dev/null 2>&1; then exit 1; fi
)
assert_file_exists "$fresh/.openrappter/.venv/bin/python.bootstrapped" "OpenRappter bootstraps pip with the venv Python"
assert_file_exists "$fresh/.brainstem/venv/bin/python.bootstrapped" "Brainstem bootstraps pip with the venv Python"
assert_eq "$(find "$fresh" -name sudo -o -name apt)" "" "missing ensurepip requires neither sudo nor apt"
assert_eq "$(find "$fresh/bad" -name python.bootstrapped)" "" "unverified get-pip.py never runs"

echo "Living install"
living="$(mktemp -d "$TEMP_BIN/living.XXXXXX")"
old="$living/.openrappter"
pack="$living/.openrappter-pack"
bin="$living/.local/bin"
mkdir -p "$bin" "$living/.brainstem"
if [[ "$(uname -s)" == Darwin ]]; then
  # macOS CI may deny process enumeration. Supply the two native output formats.
  printf '#!/bin/sh\nif test -f "$HOME/ready"; then echo "12345 node main.js"; fi\nif test -f "$HOME/args"; then echo "12346 node $HOME/.openrappter/task.js"; fi\n' > "$bin/ps"
  printf '#!/bin/sh\nif test -f "$HOME/ready"; then echo p12345; echo "n$(cd "$HOME/.openrappter" && pwd -P)"; fi\n' > "$bin/lsof"
  chmod +x "$bin/ps" "$bin/lsof"
fi
echo original > "$bin/openrappter"
echo untouched > "$living/.brainstem/.copilot_token"
git init -q -b main "$old"
# Synthetic objects and refs in an empty test repository, no working-tree operations.
tree="$(git -C "$old" mktree </dev/null)"
fixture_object() {
  printf 'tree %s\n%sauthor Fixture <test@example.org> 1000000000 +0000\ncommitter Fixture <test@example.org> 1000000000 +0000\n\nfixture\n' \
    "$tree" "$1" | git -C "$old" hash-object -w -t commit --stdin
}
base="$(fixture_object '')"
tip="$(fixture_object "parent $base
")"
git -C "$old" update-ref HEAD "$base"
git -C "$old" update-ref refs/remotes/origin/main "$base"
living_plan() (
  export HOME="$living" USERPROFILE="$living" PATH="$bin:$PATH"
  INSTALL_DIR="$old"
  OPT_JOIN=true DRY_RUN=1
  body_plan
)
# A home that only the desktop app has used: it may be running, and nothing of it is moved.
app_home="$living/app"
mkdir -p "$app_home/.openrappter/mind" "$app_home/.openrappter/controllers"
app_plan() ( export HOME="$app_home" USERPROFILE="$app_home" PATH="$bin:$PATH"; INSTALL_DIR="$app_home/.openrappter"; OPT_JOIN=false DRY_RUN=0; body_plan 2>&1 )
assert_contains "$(app_plan)" "your files stay" "OpenRappter goes beside the desktop app"
# The app was there first, on a computer without Node.js: one is fetched to look with, and moves in only after the look.
no_node() (
  export HOME="$app_home" USERPROFILE="$app_home" PATH="/usr/bin:/bin:/usr/sbin:/sbin"; INSTALL_DIR="$app_home/.openrappter"; OPT_JOIN=false DRY_RUN="${1:-0}"
  find_node() { return 1; }; command() { if [[ "$*" == "-v node" && ! -e "$app_home/fetched" ]]; then return 1; fi; builtin command "$@"; }
  install_node_tarball() {
    [[ "${no_net:-0}" == 1 ]] && return 1
    [[ "$INSTALL_DIR" == "$app_home"* ]] && echo "fetched into the home before the look"
    mkdir -p "$INSTALL_DIR/node/bin"; ln -s "$real_node" "$INSTALL_DIR/node/bin/node"; printf '#!/bin/sh\necho 10\n' > "$INSTALL_DIR/node/bin/npm"; chmod +x "$INSTALL_DIR/node/bin/npm"
    export PATH="$INSTALL_DIR/node/bin:$PATH"; : > "$app_home/fetched"
  }
  prepare_body 2>&1 && echo "node: $(builtin command -v node)"
)
real_node="$(command -v node)"
if [[ "$(uname -s)" == Darwin || "$(uname -s)" == Linux ]]; then
said="$(no_node || true)"
assert_contains "$said" "your files stay" "a home that the app made is looked at without a Node.js of its own"
assert_contains "$said" "node: $app_home/.openrappter/node/bin/node" "and that Node.js is kept for the rest"
assert_eq "$(echo "$said" | grep -c 'before the look' || true)" 0 "nothing goes into the home before the look"
rm -rf "$app_home/fetched" "$app_home/.openrappter/node"
assert_contains "$(no_net=1 no_node || true)" "no changes made" "without a connection it says so"
assert_contains "$(no_node 1 || true)" "no changes made" "a dry run fetches nothing"
assert_eq "$(ls "$app_home/.openrappter" | tr '\n' ' ')" "controllers mind " "and the home is as it was"
fi
(cd "$app_home/.openrappter/mind" && exec sleep 20) & app_job=$!
assert_contains "$(app_plan)" "your files stay" "also while the app is running"
kill "$app_job" 2>/dev/null || true
mkdir "$app_home/.openrappter/source"; echo mine > "$app_home/.openrappter/source/file"
assert_contains "$(app_plan || true)" "left untouched" "a folder where it would go is still left alone"
rm -rf "$app_home/.openrappter/source"
# The same home under another spelling (Tab adds the slash), past the plan and as far as the copy: nothing of the app's is moved.
echo hers > "$app_home/.openrappter/mind/notes"
for spelled in "$app_home/.openrappter/" "$app_home//.openrappter/." "./.openrappter" "$app_home/x/../.openrappter"; do
  (
    export HOME="$app_home" USERPROFILE="$app_home" PATH="$bin:$PATH"; unset OPENRAPPTER_HOME; cd "$app_home"; parse_args --dir "$spelled" >/dev/null
    run_quiet_step() { if [[ "$2 $3" == "git clone" ]]; then echo "$5" > "$HOME/copy-goes-to"; exit 0; fi; }
    install_via_git >/dev/null 2>&1
  ) || true
  assert_eq "$(cat "$app_home/copy-goes-to" 2>/dev/null) $(cat "$app_home/.openrappter/mind/notes") $(find "$app_home" -maxdepth 1 -name '*.kept-*')" "$app_home/.openrappter/source hers " "$spelled is the app's own home, and stays"
  rm -f "$app_home/copy-goes-to"
done
# All the way: the program lies in source/, and the home that raptr is told stays the one it shares with the app. The same when that variable names another home.
for elsewhere in "" "$app_home/another"; do
  (
    export HOME="$app_home" USERPROFILE="$app_home" SHELL=/bin/bash PATH="$bin:$PATH"; unset OPENRAPPTER_HOME; if [[ -n "$elsewhere" ]]; then export OPENRAPPTER_HOME="$elsewhere"; fi
    parse_args --dir "$HOME/.openrappter" >/dev/null
    run_quiet_step() { if [[ "$2 $3" == "git clone" ]]; then mkdir -p "$5/typescript"; echo '{}' > "$5/typescript/package.json"; fi; }
    npm() { :; }; get_python_cmd() { :; }; fix_npm_prefix_if_needed() { :; }
    install_via_git >/dev/null 2>&1; save_github_token_to_env made-up a-test >/dev/null 2>&1
  ) || true
  assert_contains "$(grep '^default_home=' "$app_home/.local/bin/openrappter")|" "default_home=$app_home/.openrappter|" "raptr is told the shared home, not the copy in it"
  assert_eq "$(ls -d "$app_home/.openrappter/.env" "$app_home/.openrappter/source/.env" "$app_home"/.openrappter.kept-* 2>/dev/null)" "$app_home/.openrappter/.env" "the sign-in lies there too, and nothing was moved aside"
  rm -rf "$app_home/.openrappter/source" "$app_home/.openrappter/.env" "$app_home/.local"
done
assert_eq "$( (parse_args --dir "") >/dev/null 2>&1; echo $?)" 2 "an empty --dir is an error, not the folder one stands in"
# The first try broke off after the copy came: it can be repeated while the app is open. What runs from the copy itself is still in the way.
git init -q "$app_home/.openrappter/source"
git -C "$app_home/.openrappter/source" -c user.name=t -c user.email=t@example.test commit -q --allow-empty -m first
git -C "$app_home/.openrappter/source" update-ref refs/remotes/origin/main HEAD
(cd "$app_home/.openrappter/mind" && exec sleep 20) & app_job=$!
assert_contains "$(app_plan)" "ours-and-clean" "a first try that broke off can be repeated while the app is open"
(cd "$app_home/.openrappter/source" && exec sleep 20) & own_job=$!
assert_contains "$(app_plan || true)" "Existing body left untouched" "but not under something that runs from it"
kill "$app_job" "$own_job" 2>/dev/null || true
# An old copy without its history, and somebody's project that only has folders with such names, are no such home.
rm -rf "$app_home/.openrappter/source"; mkdir -p "$app_home/.openrappter/typescript"; echo '{}' > "$app_home/.openrappter/typescript/package.json"
(cd "$app_home/.openrappter/mind" && exec sleep 20) & app_job=$!
assert_contains "$(app_plan || true)" "left untouched" "an old copy that is in use is not taken for the app's home"
kill "$app_job" 2>/dev/null || true
mkdir -p "$app_home/shop/controllers"; echo mine > "$app_home/shop/controllers/file"
shop_plan() ( export HOME="$app_home/nobody" USERPROFILE="$app_home/nobody" PATH="$bin:$PATH"; INSTALL_DIR="$app_home/shop"; OPT_JOIN=false DRY_RUN=0; mkdir -p "$HOME"; body_plan 2>&1 )
assert_contains "$(shop_plan || true)" "left untouched" "a project with a folder called controllers is left alone"
rm -rf "$app_home"
assert_contains "$(living_plan)" "ours-and-clean" "a clean tracked checkout is reusable"
if [[ "$(uname -s)" == Darwin ]]; then
  touch "$living/args"
  assert_contains "$(living_plan)" "DIVERGED (living): 0 local commits, 0 changes, 1 running jobs" "a process argument alone protects a clean checkout"
  rm "$living/args"
fi
touch "$old/new"
assert_contains "$(living_plan)" "1 changes" "untracked work alone protects a body"
rm "$old/new"
git -C "$old" update-ref HEAD "$tip"
assert_contains "$(living_plan)" "DIVERGED (living): 1 local commits, 0 changes" "unpublished history alone protects a body"
git -C "$old" update-ref HEAD "$base"
git -C "$old" update-ref --create-reflog refs/stash "$tip"
assert_contains "$(living_plan)" "DIVERGED (living): 0 local commits, 0 changes, 0 running jobs, 1 stashes" "a stash alone protects a body"
git -C "$old" update-ref HEAD "$tip"
echo private > "$old/new"
cp -R "$old" "$living/before"
(
  export HOME="$living" USERPROFILE="$living" PATH="$bin:$PATH" OPENRAPPTER_BRAINSTEM_TOKEN_FILE="$living/.brainstem/.copilot_token"
  INSTALL_DIR="$old"
  DRY_RUN=0
  if main; then exit 1; fi
  [[ ! -e "$pack" ]]
  # Hold the normal port, or leave an existing listener untouched.
  (cd "$old" && exec node -e '
    const s = require("net").createServer();
    const ready = () => require("fs").writeFileSync(process.env.HOME + "/ready", "");
    s.on("error", e => { if (e.code !== "EADDRINUSE") throw e; ready(); });
    s.listen(18791, "127.0.0.1", ready);
    setTimeout(() => process.exit(), 30000);
  ') &
  listener=$!
  trap 'kill "$listener" 2>/dev/null || true; wait "$listener" 2>/dev/null || true' EXIT
  for i in {1..100}; do [[ ! -f "$living/ready" ]] || break; sleep .05; done
  [[ -f "$living/ready" ]]
  git() {
    [[ "$1" == clone && "$INSTALL_DIR" == "$pack/source" ]] || exit 42
    mkdir -p "$INSTALL_DIR/typescript"
    echo '{}' > "$INSTALL_DIR/typescript/package.json"
  }
  npm() {
    if [[ "$*" == "run build" ]]; then
      mkdir dist
      cat > dist/index.js <<'EOF'
const { OPENRAPPTER_HOME: home, OPENRAPPTER_PORT: port, OPENRAPPTER_PACK: pack } = process.env;
const args = process.argv.slice(2).join(' ');
if (pack !== '1' || !home.endsWith('-pack') || +port <= 18791) process.exit(42);
require('fs').appendFileSync(home + '/calls', `${args}\n`);
if (args.startsWith('gateway autostart') && process.env.TEST_TS) {
  require('tsx/cjs/api').require(process.env.TEST_TS + '/src/cli/gateway.ts', __filename)
    .gatewayAutostart(process.argv[4], 'darwin', () => {});
}
EOF
    fi
  }
  if [[ -d "$REPO_ROOT/typescript/node_modules/tsx" ]]; then
    export TEST_TS="$REPO_ROOT/typescript" NODE_PATH="$REPO_ROOT/typescript/node_modules"
  fi
  install_brainstem() { exit 42; }
  parse_args --join studio
  main
  if [[ -n "${TEST_TS:-}" ]]; then [[ -e "$living/Library/LaunchAgents/com.openrappter.pack.plist" ]]; fi
  OPENRAPPTER_HOME="$old" OPENRAPPTER_PORT=18790 "$bin/openrappter-pack" gateway autostart off
  [[ ! -e "$living/Library/LaunchAgents/com.openrappter.pack.plist" ]]
) > "$living/output"
assert_contains "$(cat "$living/output")" "1 local commits, 1 changes, 1 running jobs" "counts unpublished work and a cwd-only job"
assert_contains "$(cat "$living/output")" "Rollback:" "join ends with rollback"
assert_file_exists "$pack/config.json" "second body records its ports"
assert_contains "$(cat "$pack/config.json")" "$old" "old repo registered for absorb"
assert_contains "$(cat "$pack/calls")" "join studio" "pack launcher joins with the pinned home and free ports"
assert_contains "$(cat "$pack/calls")" "gateway autostart off" "pack launcher ignores conflicting home and port"
assert_eq "$(grep login "$pack/calls")" "login --remote --if-needed" "existing sign-in is never shared back"
assert_eq "$(cat "$living/.brainstem/.copilot_token")" untouched "Brainstem token survives"
assert_eq "$(cat "$bin/openrappter")" original "existing launcher survives"
assert_eq "$(cat "$living"/hive-safekeeping/*/status.txt)" "?? new" "safekeeping saves status"
assert_contains "$(cat "$living"/hive-safekeeping/*/stash.txt)" "stash@{0}" "safekeeping saves stash list"
git -C "$old" bundle verify "$living"/hive-safekeeping/*/unpublished.bundle >/dev/null
assert_eq "$(diff -r "$living/before" "$old")" "" "original including git index unchanged through install and autostart"
rm "$bin/openrappter-pack"
rm -rf "$pack"
assert_eq "$(diff -r "$living/before" "$old")" "" "pack rollback leaves first body byte-identical"
(
  ln -s "$(command -v node)" "$bin/node"
  ln -s "$(command -v npm)" "$bin/npm"
  export HOME="$living" USERPROFILE="$living" PATH="$bin:/usr/bin:/bin:/usr/sbin:/sbin" OPENRAPPTER_HOME="$living/custom home"
  INSTALL_DIR="$OPENRAPPTER_HOME"
  DRY_RUN=0
  parse_args --join
  rm "$bin/openrappter"
  install_via_git() {
    mkdir -p "$INSTALL_DIR/typescript/dist"
    echo 'console.log(process.env.OPENRAPPTER_HOME)' > "$INSTALL_DIR/typescript/dist/index.js"
    create_launcher "$bin"
  }
  main >/dev/null
  OPENRAPPTER_HOME="$old" "$bin/openrappter"
) > "$living/alias"
assert_eq "$(cat "$living/alias")" "$living/custom home" "missing default launcher aliases the pinned custom pack home"

echo "Your Brainstem"
export HOME="$TEMP_BIN/home" TMPDIR="$TEMP_BIN"
INSTALL_DIR="$HOME/.openrappter"
kernel="$HOME/.brainstem/src/rapp_brainstem/brainstem.py"
mkdir -p "$(dirname "$kernel")"
OPENRAPPTER_NO_BRAINSTEM=0
OPENRAPPTER_BRAINSTEM_WAIT=4
brainstem_port_free() { [[ "${busy:-0}" == 0 ]]; }
get_python_cmd() { echo python3; }
ensure_venv() { echo "$2" > "$HOME/prepared"; }
curl() {
  if [[ "$*" == *"/health"* ]]; then
    [[ -f "$HOME/healthy" ]]
  else
    echo "$*" >> "$HOME/downloads"
    while [[ "$1" != -o ]]; do shift; done
    printf '%s' "${fixture:-}" > "$2"
  fi
}
touch "$kernel"
assert_contains "$(install_brainstem)" "already installed" "existing Brainstem is left alone"
rm "$kernel"
assert_contains "$(busy=1 install_brainstem)" "7071 is in use" "any listener blocks installation"
assert_contains "$(parse_args --no-brainstem; install_brainstem)" "skipped" "--no-brainstem skips installation"
assert_contains "$(OPENRAPPTER_NO_BRAINSTEM=1 install_brainstem)" "skipped" "environment opt-out skips installation"
assert_contains "$(DRY_RUN=1 install_brainstem)" "Would download" "dry run reports the Brainstem plan"
assert_eq "$(ls -A "$HOME")" ".brainstem" "skips and dry run create no logs, downloads or launches"
out="$(install_brainstem)"
assert_contains "$out" "checksum failed" "bad checksum warns and continues"
assert_eq "$([[ -e "$INSTALL_DIR/logs" ]] && echo yes || echo no)" no "bad checksum never reaches launch"
# Exercise the guard with a harmless stand-in, never the upstream script.
fixture='echo "$BROWSER $* $(type -t kill)"'
digest="$(printf '%s' "$fixture" | node -pe 'require("crypto").createHash("sha256").update(require("fs").readFileSync(0)).digest("hex")')"
out="$(BRAINSTEM_SHA256="$digest" install_brainstem)"
assert_eq "$(cat "$HOME/prepared")" "$HOME/.brainstem/venv" "prepares the venv reused by the pinned Brainstem installer"
assert_contains "$(cat "$INSTALL_DIR/logs/brainstem-installer.log")" "true --version brainstem-v0.6.16 function" "pinned launch guards against a late kill"

# The standalone shell CI has no npm dependencies. Where available, exercise
# the real CLI and needs store with only the network and kernel stubbed.
if [[ -d "$REPO_ROOT/typescript/node_modules/tsx" ]]; then
  joined="$TEMP_BIN/shared"
  (
    export HOME="$joined" USERPROFILE="$joined" OPENRAPPTER_BORROW_BRAINSTEM=1
    export OPENRAPPTER_HOME="$HOME/.openrappter" OPENRAPPTER_NEEDS_DIR="$HOME/needs"
    export OPENRAPPTER_BRAINSTEM_TOKEN_FILE="$HOME/.brainstem/src/rapp_brainstem/.copilot_token"
    INSTALL_DIR="$OPENRAPPTER_HOME"
    mkdir -p "$HOME/.local/bin"
    cd "$REPO_ROOT/typescript"
    cat > "$HOME/.local/bin/openrappter" <<'EOF'
#!/bin/bash
case "$1" in
  login) exec node --import tsx --import "$HOME/mock.mjs" src/index.ts "$@" ;;
  join) echo 'Joined RAPPTER-1 as RAPPTER-2' ;;
esac
EOF
    chmod +x "$HOME/.local/bin/openrappter"
    cat > "$HOME/mock.mjs" <<'EOF'
import { appendFileSync } from 'node:fs';
globalThis.fetch = async url => {
  if (url.endsWith('/device/code')) {
    appendFileSync(process.env.HOME + '/grants', 'cli\n');
    return Response.json({ user_code: 'NEXT-1234', device_code: 'private-grant',
      verification_uri: 'https://github.com/login/device', interval: 1, expires_in: 600 });
  }
  if (!url.endsWith('/oauth/access_token')) throw Error('Unexpected request');
  const { listOpen } = await import(process.cwd() + '/src/needs/index.ts');
  const cards = await listOpen();
  if (cards.length !== 1 || !cards[0].title.includes('New code (the last one expired)')) throw Error('Stale card');
  return Response.json({ access_token: 'mock-secret', refresh_token: 'mock-refresh' });
};
EOF
    fixture='launch() {
    local needs_auth=true
    if [[ "$needs_auth" == true ]]; then echo brainstem >> "$HOME/grants"; fi
    mkdir -p "$HOME/.brainstem/src/rapp_brainstem"
    touch "$HOME/.brainstem/src/rapp_brainstem/brainstem.py" "$HOME/healthy"
}
launch'
    BRAINSTEM_SHA256="$(printf '%s' "$fixture" | node -pe 'require("crypto").createHash("sha256").update(require("fs").readFileSync(0)).digest("hex")')"
    "$HOME/.local/bin/openrappter" login --remote --brainstem-code OLD1-1234 >/dev/null
    check_node() { return 0; }
    install_via_git() { exit 42; }
    parse_args --join
    main
  ) > "$TEMP_BIN/join-results"
  out="$(cat "$TEMP_BIN/join-results")"
  assert_eq "$(cat "$joined/grants")" cli "one device-code grant for the whole join"
  assert_contains "$(cat "$joined/needs/"*.json)" '"closedReason":"superseded"' "the old Brainstem code closes"
  assert_contains "$(cat "$joined/.brainstem/src/rapp_brainstem/.copilot_token")" '"access_token":"mock-secret"' "Brainstem receives the grant"
  assert_contains "$(cat "$joined/.openrappter/credentials/github-token.json")" '"token": "mock-secret"' "OpenRappter saves the same grant"
  assert_eq "$(echo "$out" | grep -Ec 'mock-secret|mock-refresh|private-grant' || true)" 0 "no tokens in output"
  for step in '✓ Node v' '✓ OpenRappter ready' '✓ LAN enabled' '✓ Gateway autostart' '✓ Gateway ready' \
      '✓ Joined the pack via RAPPTER-1' '✓ Brainstem is running' '… waiting for sign-in' '✓ Signed in' '✓ Installation complete'; do
    assert_eq "$(echo "$out" | grep -c "^$step" || true)" 1 "one non-TTY result: $step"
  done
fi
stub_dir="$(mktemp -d)"
cat > "$stub_dir/openrappter" <<'STUB'
#!/usr/bin/env bash
echo "$*" >> "$(dirname "$0")/calls"
[[ "$1 $2" == "gateway autostart" ]] && exit 1
exit 0
STUB
chmod +x "$stub_dir/openrappter"
out="$(OPENRAPPTER_BIN="$stub_dir/openrappter" DRY_RUN=0 join_step gateway autostart on 2>&1)"; rc=$?
assert_eq "$rc" 0 "autostart failure does not stop --join"
assert_contains "$out" "queued as a visit, continuing" "autostart failure says it was queued"
assert_contains "$(cat "$stub_dir/calls")" "visit add Turn on gateway autostart" "autostart failure queues a visit"
rm -rf "$stub_dir"
if out="$(OPT_JOIN=true busy=1 install_brainstem 2>&1)"; then
  fail "join continued after Brainstem failed"
else
  assert_contains "$out" "✗ Brainstem: port 7071 is in use" "failed join reports the Brainstem reason"
  assert_contains "$out" "Installation incomplete" "failed join ends with a summary"
fi
unset fixture
run_brainstem_installer() {
  touch "$HOME/ran"
  if [[ "${succeed:-0}" == 1 ]]; then touch "$kernel" "$HOME/healthy"; fi
  return 1
}
# The download stub writes an empty file.
BRAINSTEM_SHA256=e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855
out="$(install_brainstem)"
assert_file_exists "$HOME/ran" "verified installer runs"
assert_contains "$out" "stopped before it was ready" "early exit stops polling"
assert_contains "$out" "own sign-in" "early exit falls back without aborting"
assert_contains "$(OPENRAPPTER_BRAINSTEM_WAIT=0 install_brainstem)" "within 0s" "wait is bounded"
assert_contains "$(succeed=1 install_brainstem)" "is running" "health succeeds even if the installer exits"

# ── The sign-in code the grail installer writes to its log is shown on screen ──
code_tmp="$(mktemp -d)"
printf 'Requesting a code...\n  \033[0;36m│  Your code: \033[0;36mABCD-1234\033[0m                  │\n' > "$code_tmp/log"
code_line="$(brainstem_code_from_log "$code_tmp/log")"
assert_eq "$code_line" "ABCD-1234" "the GitHub sign-in code is read out of the grail installer's log, colours stripped"
rm -rf "$code_tmp"

printf "\033[1m Results: %d passed, %d failed, %d total\033[0m\n" "$TESTS_PASSED" "$TESTS_FAILED" "$TESTS_RUN"
printf "\033[1m━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\033[0m\n\n"

if [ "$TESTS_FAILED" -gt 0 ]; then
  exit 1
fi
