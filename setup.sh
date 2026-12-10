#!/usr/bin/env bash
# First-time setup. Usage: ./setup.sh https://license.yourdomain.com
cd "$(dirname "$0")" || exit 1
command -v node >/dev/null || { echo "Node.js 20 or newer is needed: https://nodejs.org"; exit 1; }
if [ -n "$1" ]; then node tools/setup.mjs --url "$1"; else node tools/setup.mjs; fi
