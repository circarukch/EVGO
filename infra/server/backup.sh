#!/usr/bin/env bash
# Runs in the backup container. A file ending in .part is a copy that did not finish.
umask 077
while true; do
  file="/backups/evgo-$(date -u +%Y%m%d-%H%M%S).dump"
  if pg_dump -h db -U evgo -Fc evgo > "$file.part"; then
    mv "$file.part" "$file"
    echo "saved $file"
    sleep 86400
  else
    echo "BACKUP FAILED, trying again in 5 minutes"
    sleep 300
  fi
done
