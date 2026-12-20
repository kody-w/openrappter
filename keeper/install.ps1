# Your AI lives on. RarKeeper: everything in its place.
# One line: irm https://kody-w.github.io/rar-keeper/install.ps1 | iex
$ErrorActionPreference = 'Stop'
$repo = 'kody-w/rar-keeper'
$version = if ($env:RAR_KEEPER_VERSION) { $env:RAR_KEEPER_VERSION } else { 'latest' }
$binDir = if ($env:RAR_KEEPER_BIN_DIR) { $env:RAR_KEEPER_BIN_DIR } else { Join-Path $HOME '.rar-keeper\bin' }
$base = if ($version -eq 'latest') { "https://github.com/$repo/releases/latest/download" } else { "https://github.com/$repo/releases/download/$version" }
$asset = 'rar-keeper-x86_64-pc-windows-msvc.zip'
$work = Join-Path $HOME '.rar-keeper\cache\install'
New-Item -ItemType Directory -Force -Path $work, $binDir | Out-Null
Invoke-WebRequest "$base/$asset" -OutFile (Join-Path $work $asset)
Invoke-WebRequest "$base/$asset.sha256" -OutFile (Join-Path $work "$asset.sha256")
$want = ((Get-Content (Join-Path $work "$asset.sha256")) -split ' ')[0].ToLower()
$got = (Get-FileHash (Join-Path $work $asset) -Algorithm SHA256).Hash.ToLower()
if ($want -ne $got) { throw "RarKeeper couldn't be installed: the download's checksum doesn't match" }
Expand-Archive (Join-Path $work $asset) -DestinationPath $binDir -Force
Remove-Item -Recurse -Force $work
if (-not (($env:PATH -split ';') -contains $binDir)) {
  [Environment]::SetEnvironmentVariable('PATH', "$([Environment]::GetEnvironmentVariable('PATH','User'));$binDir", 'User')
  $env:PATH = "$env:PATH;$binDir"
}
if (-not $env:RAR_KEEPER_NO_INIT) { & (Join-Path $binDir 'rar-keeper.exe') init }
