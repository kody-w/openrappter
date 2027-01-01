# Set up OpenRappter for this person

You are an AI helping a person set up OpenRappter on their own computer. OpenRappter is a free app. It lives on the
computer, answers in plain words, and keeps its files in the person's home folder (`~/.openrappter`).

Follow the steps in order. After each step, do the check. If a check fails, do what the step says, then try the step
once more. If it fails again, stop and tell the person in one plain sentence what happened.

Rules for you:
1. Ask the person before every download. Say the file name and its size.
2. Never type a password. Nothing here needs one.
3. Never touch an OpenRappter that is already installed. If one is there, stop at step 1 and tell the person.
4. Get files only from `https://github.com/kody-w/openrappter/releases`.
5. Use plain words with the person. Say "helper", not technical names.

## Step 1. Find out which computer this is

Run one of these:
- Mac or Linux: `uname -s` (Mac says `Darwin`, Linux says `Linux`).
- Windows (PowerShell): `$env:OS` (says `Windows_NT`).

Then look for an install that is already there:
- Mac: `ls ~/Applications/OpenRappter.app /Applications/OpenRappter.app`
- Windows: `Test-Path "$env:LOCALAPPDATA\OpenRappter\openrappter.exe"`

Check: you know the system, and no install is there.
If an install is there: stop. Tell the person "OpenRappter is already on this computer."

## Step 2. Find the latest release

Read `https://api.github.com/repos/kody-w/openrappter/releases/latest`. Each entry in `assets` has a `name`, a `size`,
a `browser_download_url` and a `digest` (the file's SHA-256 fingerprint).

Pick the file:
- Mac: the one that ends in `.dmg`.
- Windows: `openrappter-windows-x64.zip`.
- Linux: there is no Linux download yet. Tell the person so. If they agree, build it from the source with
  `git clone -b one https://github.com/kody-w/openrappter` and `cargo build --release` (this needs Rust), then go to step 5
  with `target/release/openrappter`.

Check: you have one URL, its size and its digest.
Ask the person: "May I download OpenRappter (NAME, about N MB) from its official page?" Go on only after a yes.

## Step 3. Download it and check it

- Mac or Linux: `curl -fL -o FILE URL`, then `shasum -a 256 FILE`.
- Windows: `Invoke-WebRequest URL -OutFile FILE`, then `(Get-FileHash FILE -Algorithm SHA256).Hash`.

Check: the fingerprint you got is the same as the `digest` (ignore the `sha256:` prefix and letter case).
If they differ: delete the file, tell the person, and stop. Never install a file that does not match.

## Step 4. Install it (no password)

- Mac:
  1. `hdiutil attach -nobrowse -readonly FILE.dmg` and note the folder it prints under `/Volumes/`.
  2. `mkdir -p ~/Applications && cp -R "/Volumes/<that folder>/OpenRappter.app" ~/Applications/`
  3. `hdiutil detach "/Volumes/<that folder>"`
- Windows:
  1. `New-Item -ItemType Directory -Force "$env:LOCALAPPDATA\OpenRappter"`
  2. `Expand-Archive FILE -DestinationPath "$env:LOCALAPPDATA\OpenRappter" -Force`

Check: the program is there.
- Mac: `~/Applications/OpenRappter.app/Contents/MacOS/openrappter --version` prints a version.
- Windows: `& "$env:LOCALAPPDATA\OpenRappter\openrappter.exe" --version` prints a version.

If it does not run on a Mac because the system blocked it, tell the person to open it once from Finder with a
right-click and Open. Then do the check again.

## Step 5. First start and proof

Ask the app one real question from the command line. It answers the time with no account and no sign-in:

- Mac: `~/Applications/OpenRappter.app/Contents/MacOS/openrappter --say "What time is it?"`
- Windows: `& "$env:LOCALAPPDATA\OpenRappter\openrappter.exe" --say "What time is it?"`

Check: it prints the time, and the folder `~/.openrappter/controllers` now holds `find`, `tidy`, `record`, `switch`
and `teach`. That folder is made on the first start.
If no answer comes: run the same command once more. The first start can take up to a minute.

## Step 6. Hand over to the person

Open the app (Mac: `open ~/Applications/OpenRappter.app`; Windows: run `openrappter.exe`). Then tell the person,
in these words or close to them:

"OpenRappter is ready. Ask it: Fit yourself to how I use this computer. It asks you one yes first, and nothing leaves
your computer. Each change it suggests waits for your yes, and you can undo it in one step."

You are done when the person sees the app answer them.
