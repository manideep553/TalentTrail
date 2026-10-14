#!/bin/sh
set -eu
: "${AI_DOMAIN:?Set the AI gateway domain}"
: "${AI_GATEWAY_TOKEN:?Set the AI gateway token from your secret store}"
if [ "${#AI_GATEWAY_TOKEN}" -lt 32 ]; then
  printf '%s\n' 'AI_GATEWAY_TOKEN must be at least 32 characters.' >&2
  exit 1
fi
exec caddy run --config "$(dirname "$0")/Caddyfile" --adapter caddyfile
