#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"

if ! command -v node >/dev/null 2>&1; then
    printf '%s\n' 'Node.js 22 or later is required. Install it from https://nodejs.org/ and make sure node is on PATH.' >&2
    exit 1
fi

if ! version="$(node --version)" || [[ ! "$version" =~ ^v([0-9]+)\. ]] || (( BASH_REMATCH[1] < 22 )); then
    printf '%s\n' 'Node.js 22 or later is required. Upgrade Node.js at https://nodejs.org/ and check node --version.' >&2
    exit 1
fi

if (( $# == 0 )); then
    set -- install
fi

exec node "$SCRIPT_DIR/bin/cli.mjs" "$@"
