#!/usr/bin/env bash
# Makes a license key. Usage: ./make-license.sh "Buyer name" [days] [sites]
#   ./make-license.sh "Cool Server"          never expires, 1 website
#   ./make-license.sh "Cool Server" 30 2     30 days, 2 websites
cd "$(dirname "$0")" || exit 1
NAME="$1"; DAYS="$2"; SITES="${3:-1}"
[ -z "$NAME" ] && { echo 'Usage: ./make-license.sh "Buyer name" [days] [sites]'; exit 1; }
case "$NAME" in *[!A-Za-z0-9\ _.@#-]*) echo "Name may only use letters, numbers, space and _ . @ # -"; exit 1;; esac
get() { grep -E "^$1=" .env 2>/dev/null | head -1 | cut -d= -f2- | tr -d '\r"'; }
TOKEN="$(get ADMIN_TOKEN)"; PORT="$(get PORT)"; PORT="${PORT:-8787}"
URL="${LICENSE_URL:-http://127.0.0.1:$PORT}"
[ -z "$TOKEN" ] && { echo "No ADMIN_TOKEN in .env. Run ./setup.sh first."; exit 1; }
JSON="{\"name\":\"$NAME\",\"instances\":$SITES"
[ -n "$DAYS" ] && JSON="$JSON,\"days\":$DAYS"
JSON="$JSON}"
OUT="$(curl -s -S -X POST "$URL/admin/create" -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d "$JSON")" || { echo "Could not reach the license server at $URL (is it running? start.sh)"; exit 1; }
KEY="$(printf '%s' "$OUT" | sed -n 's/.*"key": *"\([^"]*\)".*/\1/p' | head -1)"
if [ -z "$KEY" ]; then echo "The server said: $OUT"; exit 1; fi
echo; echo "License for $NAME:"; echo "  $KEY"; if [ -n "$DAYS" ]; then echo "(sites: $SITES, expires in $DAYS days)"; else echo "(sites: $SITES, never expires)"; fi
