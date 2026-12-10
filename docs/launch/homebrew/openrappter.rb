# Prepared, not submitted. Homebrew needs 75 stars (or 30 forks/watchers) before a self-submitted cask is accepted.
cask "openrappter" do
  version "3.6.6"
  sha256 "a03835ffb8dfcc635823f27e60d424083e456fe42eeb1af2c33af28fa9b3d46d"

  url "https://github.com/kody-w/openrappter/releases/download/v#{version}/OpenRappter-#{version}.dmg"
  name "OpenRappter"
  desc "Small dinosaur in the menu bar that finds, tidies and records your AI tools"
  homepage "https://kody-w.github.io/openrappter/"

  livecheck do
    url :url
    strategy :github_latest
  end

  app "OpenRappter.app"

  zap trash: "~/.openrappter"
end
