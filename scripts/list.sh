#!/usr/bin/env bash
#
# list.sh - list the instances that currently exist.
#
# A wrapper around `atum list`: the console reads the cluster, so there is one
# source of truth for what is running and what it answers on.
#
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
exec "${SCRIPT_DIR}/../atum" list "$@"
