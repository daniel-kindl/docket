#!/bin/sh
# Starts Docker and a registry, and runs a command as a user that may use Docker.
set -eu
dind dockerd --group node > /var/log/docker.log 2>&1 &
tries=0
until docker version > /dev/null 2>&1; do
  tries=$((tries + 1))
  if [ "$tries" -gt 60 ]; then
    tail -30 /var/log/docker.log
    exit 1
  fi
  sleep 0.5
done
docker load --quiet --input /image.tar
export REGISTRY_STORAGE_FILESYSTEM_ROOTDIRECTORY=/var/lib/docker/registry REGISTRY_HTTP_ADDR=127.0.0.1:5000 OTEL_TRACES_EXPORTER=none
registry serve /dev/stdin > /var/log/registry.log 2>&1 << 'CONFIG' &
version: 0.1
storage:
  filesystem:
    rootdirectory: /var/lib/docker/registry
http:
  addr: 127.0.0.1:5000
CONFIG
export HOME=/home/node
exec setpriv --reuid node --regid node --init-groups "$@"
