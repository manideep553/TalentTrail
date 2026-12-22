#!/usr/bin/env bash
# Copies TalentTrail's encrypted backups to storage outside this server.
# One-time setup:  sudo apt-get install -y rclone && sudo rclone config   (create a remote, for example "offsite")
# Then run nightly as root:  echo '15 3 * * * root /opt/talenttrail/deploy/backup-offsite.sh offsite:talenttrail-backups' | sudo tee /etc/cron.d/talenttrail-backup
set -euo pipefail
remote="${1:?Usage: backup-offsite.sh <rclone-remote:path>}"
source_dir="${BACKUP_DIR:-/var/lib/talenttrail/backups}"
# Refuse to send readable database copies off the server.
if find "$source_dir" -maxdepth 1 -name 'accounts-*.sqlite' | grep -q .; then
  echo "Unencrypted backups found in $source_dir. Set BACKUP_PASSPHRASE in /etc/talenttrail/talenttrail.env, restart the app, and remove the old .sqlite files." >&2
  exit 1
fi
rclone copy "$source_dir" "$remote" --include 'accounts-*.sqlite.enc' --max-age 3d --transfers 2
# Keep 90 days off-site.
rclone delete "$remote" --include 'accounts-*.sqlite.enc' --min-age 90d
echo "Off-site backup finished: $(date -u +%FT%TZ)"
