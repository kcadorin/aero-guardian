#!/usr/bin/env bash
# Runs ON the instance (through SSM). Pulls the staged files and the given API
# image, then brings the stack up.
#   deploy.sh <artifacts bucket> <api image> <domain> [region]
set -euo pipefail

bucket="${1:?artifacts bucket}"
image="${2:?api image}"
domain="${3:?domain}"
region="${4:-sa-east-1}"
root=/opt/aero

mkdir -p "$root/compose" "$root/pilot" "$root/web"
aws s3 sync "s3://${bucket}/pilot" "$root/pilot" --delete --only-show-errors
aws s3 sync "s3://${bucket}/compose" "$root/compose" --exclude ".env" --only-show-errors
chmod +x "$root/compose/gen-env.sh" "$root/compose/deploy.sh"

cd "$root/compose"
# Secrets are generated once and never overwritten. The PWA is served by CloudFront.
[[ -f .env ]] || ./gen-env.sh "$domain" cdn

aws ecr get-login-password --region "$region" |
  docker login --username AWS --password-stdin "${image%%/*}" >/dev/null

export API_IMAGE="$image" PILOT_DIST="$root/pilot" WEB_DIST="$root/web"
docker compose pull --quiet --ignore-buildable
docker compose up -d --no-build --remove-orphans
# The proxy does not notice an edited Caddyfile on its own.
docker compose restart caddy
docker image prune -f >/dev/null
docker compose ps --format 'table {{.Service}}\t{{.Status}}'
