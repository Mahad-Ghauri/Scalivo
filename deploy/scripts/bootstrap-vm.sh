#!/usr/bin/env bash
# One-time preparation of a fresh Ubuntu 22.04/24.04 VM (Oracle Cloud Ampere A1
# or any other VPS). Run as the default user with sudo rights:
#
#   curl -fsSL <raw-url-of-this-file> | bash      # or: bash bootstrap-vm.sh
#
# Installs Docker Engine + compose plugin, opens 80/443 in the HOST firewall,
# adds swap, enables unattended security upgrades. Safe to re-run.
set -euo pipefail

if [[ $(id -u) -eq 0 ]]; then SUDO=""; else SUDO="sudo"; fi

echo "==> packages"
$SUDO apt-get update -y
$SUDO apt-get install -y ca-certificates curl gnupg git openssl unattended-upgrades \
  iptables-persistent netfilter-persistent rclone

echo "==> docker"
if ! command -v docker >/dev/null; then
  $SUDO install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg | $SUDO gpg --dearmor --yes -o /etc/apt/keyrings/docker.gpg
  $SUDO chmod a+r /etc/apt/keyrings/docker.gpg
  # shellcheck disable=SC1091
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" |
    $SUDO tee /etc/apt/sources.list.d/docker.list >/dev/null
  $SUDO apt-get update -y
  $SUDO apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi
$SUDO systemctl enable --now docker
$SUDO usermod -aG docker "${SUDO_USER:-$USER}" || true

echo "==> firewall (host)"
# ORACLE QUIRK: Oracle's Ubuntu images ship an iptables INPUT chain that ends in
# a REJECT rule, so opening 80/443 in the VCN security list alone is not enough;
# traffic is still refused on the VM. Insert ACCEPT rules ahead of that REJECT
# and persist them. (Do not install ufw alongside this; it fights these rules.)
for port in 80 443; do
  for proto in tcp udp; do
    [[ $proto == udp && $port == 80 ]] && continue # HTTP/3 needs only 443/udp
    if ! $SUDO iptables -C INPUT -p "$proto" -m state --state NEW --dport "$port" -j ACCEPT 2>/dev/null; then
      $SUDO iptables -I INPUT 6 -p "$proto" -m state --state NEW --dport "$port" -j ACCEPT 2>/dev/null ||
        $SUDO iptables -I INPUT -p "$proto" -m state --state NEW --dport "$port" -j ACCEPT
    fi
  done
done
$SUDO netfilter-persistent save

echo "==> swap"
# Headroom for OpenWA's Chromium start-up spikes and for building images on the VM.
if ! grep -q /swapfile /proc/swaps; then
  $SUDO fallocate -l 4G /swapfile
  $SUDO chmod 600 /swapfile
  $SUDO mkswap /swapfile
  $SUDO swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' | $SUDO tee -a /etc/fstab >/dev/null
fi
echo 'vm.swappiness=10' | $SUDO tee /etc/sysctl.d/99-scalivo.conf >/dev/null
$SUDO sysctl --system >/dev/null

echo "==> unattended security upgrades"
$SUDO dpkg-reconfigure -f noninteractive unattended-upgrades

echo "==> backup folder"
$SUDO mkdir -p /var/backups/scalivo
$SUDO chown "${SUDO_USER:-$USER}" /var/backups/scalivo

echo
echo "Done. Log out and back in (docker group), then follow docs/DEPLOYMENT.md §5."
