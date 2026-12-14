#!/bin/bash
# First-boot setup for the Aero Guardian instance (Amazon Linux 2023, arm64).
set -euxo pipefail

dnf install -y docker
systemctl enable --now docker

# Compose v2 as a Docker CLI plugin.
mkdir -p /usr/local/lib/docker/cli-plugins
curl -fsSL "https://github.com/docker/compose/releases/download/v2.39.4/docker-compose-linux-aarch64" \
  -o /usr/local/lib/docker/cli-plugins/docker-compose
chmod +x /usr/local/lib/docker/cli-plugins/docker-compose

# 2 GB of swap: headroom for the 2 GB instance during image pulls and ffmpeg runs.
if [ ! -f /swapfile ]; then
  dd if=/dev/zero of=/swapfile bs=1M count=2048
  chmod 600 /swapfile
  mkswap /swapfile
  echo "/swapfile none swap sw 0 0" >> /etc/fstab
  swapon /swapfile
fi

mkdir -p /opt/aero/pilot
