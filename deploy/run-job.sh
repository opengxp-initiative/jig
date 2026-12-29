#!/bin/sh
set -eu
if [ "$#" -ne 1 ]; then echo "Usage: $0 LOCAL_IMAGE" >&2; exit 2; fi
case "$1" in ''|-*) echo 'Expected a local image' >&2; exit 2 ;; esac

exec docker run --rm --init --pull=never --network=none --read-only \
  --user=1000:1000 --cap-drop=ALL --security-opt=no-new-privileges=true \
  --tmpfs /tmp:rw,noexec,nosuid,nodev,size=512m,mode=1777 \
  --pids-limit=384 --memory=2g --memory-swap=2g --cpus=2 "$1"
