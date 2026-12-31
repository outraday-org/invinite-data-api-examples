#!/bin/sh
# Regenerates (or with --check compares) every pinned Data API contract from one API commit:
#   scripts/generate-contracts.sh --api <data-api checkout> --commit <sha> [--check]
# Prints the SHA-256 of each file; portfolio-agent/README.md names one of them.
set -eu
root=$(dirname "$0")/..
node "$root/research-data/scripts/generate-text-filing-contract.ts" "$@"
node "$root/portfolio-agent/scripts/generate-financial-contract.ts" "$@"
