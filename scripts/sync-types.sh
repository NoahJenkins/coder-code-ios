#!/usr/bin/env bash
# Copies the generated Coder API types from a coder-code commit.
# Usage: scripts/sync-types.sh [<commit>]  (default: the commit in CODER_CODE_COMMIT)
# CODER_CODE_DIR overrides the coder-code clone (default: ../coder-code).
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
repo="${CODER_CODE_DIR:-$root/../coder-code}"
commit="${1:-$(cat "$root/CODER_CODE_COMMIT")}"
git -C "$repo" fetch --quiet origin
full="$(git -C "$repo" rev-parse --verify "$commit^{commit}")"
{
	echo "// Copied from coder-code site/src/api/typesGenerated.ts at $full."
	echo "// Do not edit. Run scripts/sync-types.sh to update."
	git -C "$repo" show "$full:site/src/api/typesGenerated.ts"
} > "$root/src/api/typesGenerated.ts"
echo "$full" > "$root/CODER_CODE_COMMIT"
echo "Synced types from $full"
