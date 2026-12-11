# Prepared, not submitted. Homebrew needs 75 stars (or 30 forks/watchers) before a self-submitted cask is accepted.
cask "openrappter" do
  version "3.7.0"
  sha256 "6d447d84c28ed059bc847e845792ee092bce227b71ab1ba693327183f6f27c11"

  url "https://github.com/kody-w/openrappter/releases/download/v#{version}/OpenRappter-#{version}.dmg"
  name "OpenRappter"
  desc "Small dinosaur in the menu bar that finds your AI tools, maps your disk and keeps a record"
  homepage "https://kody-w.github.io/openrappter/"

  livecheck do
    url :url
    strategy :github_latest
  end

  app "OpenRappter.app"

  zap trash: "~/.openrappter"
end
