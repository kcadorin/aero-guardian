#!/usr/bin/env bash
# Writes infra/compose/.env with fresh secrets.
#   ./gen-env.sh aeroguardian.com.br     production-like, HTTPS, PWA served by Caddy
#   ./gen-env.sh aeroguardian.com.br cdn same, but the PWA is served by CloudFront
#   ./gen-env.sh localhost               local run over HTTP on *.localhost
#   ./gen-env.sh lan 192.168.1.50        HTTP on the local network, reachable from a
#                                        phone or the DJI controller on the same Wi-Fi
#                                        (names like app.192.168.1.50.nip.io)
set -euo pipefail
cd "$(dirname "$0")"

domain="${1:?usage: gen-env.sh <domain>}"
if [[ -e .env ]]; then
  echo ".env already exists; refusing to overwrite it (CPF_ENC_KEY must not be lost)" >&2
  exit 1
fi

rand() { openssl rand -hex "${1:-24}"; }

if [[ "$domain" == "localhost" ]]; then
  scheme=http; secure=false; mqtt="ws://mqtt.localhost"; media_host=127.0.0.1
elif [[ "$domain" == "lan" ]]; then
  ip="${2:?usage: gen-env.sh lan <ip of this machine on the network>}"
  # nip.io answers <anything>.<ip>.nip.io with <ip>; no DNS setup needed.
  domain="${ip}.nip.io"
  scheme=http; secure=false; mqtt="ws://mqtt.${domain}"; media_host="$ip"
else
  scheme=https; secure=true; mqtt="wss://mqtt.${domain}"; media_host="media.${domain}"
  if [[ "${2:-}" == "cdn" ]]; then app_site="http://app.internal:8081"; fi
fi

umask 077
cat > .env <<ENV
DOMAIN=${domain}
SITE_SCHEME=${scheme}
COOKIE_SECURE=${secure}
ACME_EMAIL=admin@${domain}
MEDIA_PUBLIC_HOST=${media_host}
MQTT_PUBLIC_URL=${mqtt}
POSTGRES_PASSWORD=$(rand)
APP_DB_PASSWORD=$(rand)
MQTT_API_PASSWORD=$(rand)
CPF_ENC_KEY=$(rand 32)
TOKEN_HMAC_KEY=$(rand 32)
DJI_APP_ID=
DJI_APP_KEY=
DJI_APP_LICENSE=
ENV
if [[ -n "${app_site:-}" ]]; then echo "APP_SITE=${app_site}" >> .env; fi
echo "wrote $(pwd)/.env"
