#!/usr/bin/env bash
# Use the version selected by release-drafter for develop.
set -euo pipefail

TAG="$(gh api --paginate 'repos/{owner}/{repo}/releases' |
    jq -sr --arg wanted "${WANTED:-}" '
        add | map(select(.draft and .target_commitish == "develop" and
            (.tag_name | startswith("vfrost-")) and
            ($wanted == "" or .tag_name == $wanted))) | first | .tag_name // empty
    ')"

if [[ ! "$TAG" =~ ^vfrost-[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]]; then
    echo "::error::No valid version tag found in a develop draft release"
    exit 1
fi

{
    echo "tag=${TAG}"
    echo "version=${TAG#vfrost-}"
} >> "$GITHUB_OUTPUT"
