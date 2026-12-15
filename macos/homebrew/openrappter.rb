# Homebrew Cask for OpenRappter
# Replaces the old openrappter-bar cask.
# To use: brew tap kody-w/tap && brew install --cask openrappter
#
# This file lives in the repo as a reference. To publish:
# 1. Create a repo: github.com/kody-w/homebrew-tap
# 2. Copy this file to Casks/openrappter.rb in that repo
# 3. Update the version and sha256 after each release

cask "openrappter" do
  version "1.0.0"
  sha256 :no_check # Update with actual SHA256 after first release

  url "https://github.com/kody-w/openrappter/releases/download/v#{version}-bar/OpenRappter-#{version}.dmg"
  name "OpenRappter"
  desc "OpenRappter AI agent for the macOS menu bar"
  homepage "https://github.com/kody-w/openrappter"

  depends_on macos: ">= :sonoma"

  app "OpenRappter.app"

  zap trash: [
    "~/Library/Preferences/com.openrappter.bar.plist",
    "~/.openrappter",
  ]

  caveats <<~EOS
    This app is not signed or notarized.
    On first launch, right-click the app → Open, then click "Open" in the dialog.
  EOS
end
