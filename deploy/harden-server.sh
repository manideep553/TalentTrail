#!/usr/bin/env bash
# Baseline hardening for a fresh Ubuntu 22.04 / 24.04 server that will run TalentTrail.
# Run once as root:  sudo bash deploy/harden-server.sh
# It is safe to run again. It will not turn off password logins over SSH unless a key is
# already installed, so it cannot lock you out.
set -euo pipefail
[ "$(id -u)" -eq 0 ] || { echo "Run this with sudo."; exit 1; }
export DEBIAN_FRONTEND=noninteractive

echo "1/6 Updates: install security patches now and automatically from here on"
apt-get update -y
apt-get upgrade -y
apt-get install -y unattended-upgrades ufw fail2ban
cat > /etc/apt/apt.conf.d/20auto-upgrades <<'CONF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
CONF

echo "2/6 Firewall: allow SSH and the website, refuse everything else"
ufw default deny incoming
ufw default allow outgoing
ufw limit OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable

echo "3/6 SSH: keys only, when a key is present"
has_key=0
for file in /root/.ssh/authorized_keys /home/*/.ssh/authorized_keys; do
  [ -s "$file" ] && grep -Eq '^(ssh-|ecdsa-|sk-)' "$file" && has_key=1
done
if [ "$has_key" -eq 1 ]; then
  cat > /etc/ssh/sshd_config.d/60-talenttrail.conf <<'CONF'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin prohibit-password
MaxAuthTries 3
LoginGraceTime 30
X11Forwarding no
CONF
  sshd -t && systemctl reload ssh 2>/dev/null || systemctl reload sshd
  echo "    Password logins over SSH are off."
else
  echo "    SKIPPED: no SSH key is installed. Add your key, then run this script again."
fi

echo "4/6 fail2ban: block addresses that keep failing SSH logins"
cat > /etc/fail2ban/jail.d/sshd.local <<'CONF'
[sshd]
enabled = true
maxretry = 5
findtime = 10m
bantime = 1h
CONF
systemctl enable --now fail2ban
systemctl restart fail2ban

echo "5/6 App account: an unprivileged user with no login shell"
id talenttrail >/dev/null 2>&1 || useradd --system --home-dir /opt/talenttrail --shell /usr/sbin/nologin talenttrail
install -d -o root -g talenttrail -m 0750 /opt/talenttrail
install -d -o talenttrail -g talenttrail -m 0700 /var/lib/talenttrail
install -d -o root -g root -m 0700 /etc/talenttrail

echo "6/6 Kernel network settings"
cat > /etc/sysctl.d/60-talenttrail.conf <<'CONF'
net.ipv4.tcp_syncookies = 1
net.ipv4.conf.all.rp_filter = 1
net.ipv4.conf.all.accept_redirects = 0
net.ipv6.conf.all.accept_redirects = 0
net.ipv4.conf.all.send_redirects = 0
net.ipv4.conf.all.accept_source_route = 0
kernel.kptr_restrict = 2
kernel.dmesg_restrict = 1
CONF
sysctl --system >/dev/null

echo
echo "Done. Firewall status:"
ufw status verbose
