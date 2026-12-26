#!/usr/bin/env bash
# Attaches the packages of a build to the draft release of the version in
# package.json. Called by .github/workflows/ci.yml for every build on main:
#
#   * there is no such release yet: creates a draft
#   * there is a draft: replaces its packages and keeps its notes
#   * the version is published already: does nothing
#
# It never publishes a release. That stays a manual step.
#
# Usage: draft-release.sh <directory with the packages> <commit they are built from>
set -euo pipefail

directory=$1
commit=$2
version=$(jq -r .version package.json)
tag="v$version"

# Prints true for a draft, false for a published release and nothing if there is
# none. Any other failure must not look like a missing release.
draft_state() {
  local output
  if output=$(gh release view "$tag" --json isDraft --jq .isDraft 2>&1); then
    echo "$output"
  elif [[ $output != *'release not found'* ]]; then
    echo "$output" >&2
    return 1
  fi
}

state=$(draft_state)
if [[ $state == false ]]; then
  echo "$tag is published already, nothing to do."
  exit 0
fi

# Two builds can overtake each other. Only the latest one may fill the draft.
if [[ $(gh api "repos/{owner}/{repo}/commits/main" --jq .sha) != "$commit" ]]; then
  echo "main has moved on, the build of the latest commit takes care of $tag."
  exit 0
fi

# Prints the path of the only file with this name.
find_package() {
  local files
  files=$(find "$directory" -type f -name "$1")
  if [[ -z $files || $files == *$'\n'* ]]; then
    echo "Expected one file for '$1', found: ${files:-none}" >&2
    return 1
  fi
  echo "$files"
}

# The id of the key in a minisign public key or signature, as Tauri stores them.
key_id() {
  base64 --decode | sed -n 2p | base64 --decode | od -An -tx1 -j2 -N8 | tr -d ' \n'
}
public_key_id=$(jq -r .plugins.updater.pubkey src-tauri/tauri.conf.json | key_id)

# Prints the signature of a package. Installed apps reject packages that are
# signed with another key than the one they know.
signature_of() {
  local signature
  signature=$(cat "$1.sig")
  if [[ $(key_id <<<"$signature") != "$public_key_id" ]]; then
    echo "$1 is not signed with the key in tauri.conf.json." >&2
    return 1
  fi
  echo "$signature"
}

windows=$(find_package "*_${version}_x64-setup.exe")
dmg=$(find_package "*_${version}_aarch64.dmg")
deb=$(find_package "*_${version}_amd64.deb")
rpm=$(find_package "*-${version}-*.x86_64.rpm")

# The installed app replaces itself with this archive, whose name has no version.
archive=$(find_package "*.app.tar.gz")
macos="$directory/$(basename "$dmg" .dmg).app.tar.gz"
mv "$archive" "$macos"
mv "$archive.sig" "$macos.sig"

windows_signature=$(signature_of "$windows")
macos_signature=$(signature_of "$macos")
linux_signature=$(signature_of "$deb")

# The apps find the update through this file, see plugins.updater in
# tauri.conf.json. On Linux they only read the version.
manifest="$directory/latest.json"
jq -n \
  --arg version "$version" \
  --arg url "https://github.com/$GH_REPO/releases/download/$tag" \
  --arg windows "$(basename "$windows")" --arg windows_signature "$windows_signature" \
  --arg macos "$(basename "$macos")" --arg macos_signature "$macos_signature" \
  --arg linux "$(basename "$deb")" --arg linux_signature "$linux_signature" \
  '{
    version: $version,
    platforms: {
      "windows-x86_64": { url: "\($url)/\($windows)", signature: $windows_signature },
      "darwin-aarch64": { url: "\($url)/\($macos)", signature: $macos_signature },
      "linux-x86_64": { url: "\($url)/\($linux)", signature: $linux_signature }
    }
  }' >"$manifest"

# The tag is only created when the release is published. It has to point to the
# commit the packages are built from, whatever main looks like by then.
if [[ $state == true ]]; then
  gh release edit "$tag" --target "$commit"
else
  gh release create "$tag" --draft --title "$tag" --target "$commit" --generate-notes
fi
gh release upload "$tag" "$windows" "$dmg" "$macos" "$deb" "$rpm" "$manifest" --clobber
echo "The draft of $tag contains the packages of $commit."
