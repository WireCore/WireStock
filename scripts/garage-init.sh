#!/bin/sh
# Prepares a fresh single-node Garage for WireStock. Safe to run again.
# Run from the repository root on the host (the image has no shell):
#   docker compose --profile garage up -d wirestock_garage && sh scripts/garage-init.sh
set -eu

g() { docker compose exec -T -e RUST_LOG=warn wirestock_garage /garage "$@"; }

# Garage needs a moment after start before the CLI can reach the RPC port.
i=0
until g status >/dev/null 2>&1; do
	i=$((i + 1))
	[ "$i" -le 30 ] || { echo "garage did not become ready" >&2; exit 1; }
	sleep 1
done

# Layout: one node, 1 GB, zone dc1. Skipped when the node already has a role.
node=$(g node id -q | cut -d@ -f1)
if ! g layout show | grep -q "$(echo "$node" | cut -c1-16)"; then
	g layout assign -z dc1 -c 1G "$node"
	g layout apply --version 1
fi

g key info wirestock >/dev/null 2>&1 || g key create wirestock >/dev/null
g bucket info wirestock >/dev/null 2>&1 || g bucket create wirestock >/dev/null
g bucket allow --read --write --owner wirestock --key wirestock >/dev/null

# `key info --show-secret` prints "Key ID: ..." and "Secret key: ...".
info=$(g key info wirestock --show-secret)
echo "S3_ACCESS_KEY=$(echo "$info" | sed -n 's/^Key ID: *//p')"
echo "S3_SECRET_KEY=$(echo "$info" | sed -n 's/^Secret key: *//p')"
