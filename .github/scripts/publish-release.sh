#!/usr/bin/env bash
#
# Publish the draft and report what shipped. Point of no return: the release is
# immutable from here, so every matrix job must already have uploaded.

set -euo pipefail

# Verify both architecture ZIPs are attached before sealing the release.
expected="Frost-darwin-arm64-${TAG#vfrost-}.zip"
expected_intel="Frost-darwin-x64-${TAG#vfrost-}.zip"
gh release view "${TAG}" --json isDraft,targetCommitish,assets |
    jq -e --arg arm "$expected" --arg intel "$expected_intel" '
        .isDraft and .targetCommitish == "develop" and (([.assets[].name] | sort) == ([$arm, $intel] | sort))
    ' > /dev/null

gh release edit "${TAG}" --target "${SHA}" --draft=false
