#!/bin/sh
# Builds the production image (this machine's arch only) and checks it with
# docker-compose.prod.yml under a throwaway project and test secrets. Removes
# the stack and its volumes at the end, also on failure.
#   sh scripts/prod-smoke.sh        (SMOKE_PORT, default 18090; KEEP_IMAGE=1)
set -eu
cd "$(dirname "$0")/.."

project=wirestock-smoke
port=${SMOKE_PORT:-18090}
base=http://127.0.0.1:$port
envfile=$(mktemp)

# Test-only values, not secrets.
cat >"$envfile" <<EOF
WIRESTOCK_VERSION=smoke
WIRESTOCK_PORT=$port
PUBLIC_URL=http://localhost:$port
BETTER_AUTH_SECRET=smoke-only-secret-0123456789abcdefghij
DB_PASSWORD=0123456789abcdef
GARAGE_RPC_SECRET=00000000000000000000000000000000000000000000000000000000000000aa
GARAGE_ADMIN_TOKEN=smoke-only-admin-token
S3_ACCESS_KEY=GK0123456789abcdef01234567
S3_SECRET_KEY=00000000000000000000000000000000000000000000000000000000000000bb
EOF

dc() { docker compose -p "$project" -f docker-compose.prod.yml --env-file "$envfile" "$@"; }
cleanup() {
	status=$?
	if [ "$status" -ne 0 ]; then dc logs --tail 60 >&2 || true; fi
	dc down -v --remove-orphans >/dev/null 2>&1 || true
	rm -f "$envfile"
	if [ "${KEEP_IMAGE:-}" != 1 ]; then docker rmi wirecore/wirestock:smoke >/dev/null 2>&1 || true; fi
	echo "prod smoke: $([ "$status" -eq 0 ] && echo PASS || echo FAIL)"
}
trap cleanup EXIT
trap 'exit 1' INT TERM

fail() {
	echo "FAIL: $*" >&2
	exit 1
}
# check <name> <haystack> <needle>
check() {
	case "$2" in
	*"$3"*) echo "ok: $1" ;;
	*) fail "$1: expected '$3' in: $(printf '%s' "$2" | head -c 300)" ;;
	esac
}

docker build -f .docker/prod/Dockerfile -t wirecore/wirestock:smoke .
echo "image size: $(docker image inspect -f '{{.Size}}' wirecore/wirestock:smoke | awk '{printf "%.0f MB", $1 / 1e6}')"

dc up -d
i=0
until [ "$(docker inspect -f '{{.State.Health.Status}}' "$(dc ps -q wirestock)" 2>/dev/null)" = healthy ]; do
	i=$((i + 1))
	[ "$i" -le 90 ] || fail "wirestock did not become healthy"
	sleep 2
done
echo "ok: healthy"

check 'mcp asks for a sign-in' "$(curl -si "$base/mcp")" 'oauth-protected-resource/mcp'
check 'mcp metadata' "$(curl -s "$base/.well-known/oauth-authorization-server/api/auth")" '"token_endpoint"'
check 'no foreign frames' "$(curl -si -H 'Accept: text/html' "$base/connect-chat")" "frame-ancestors 'self'"
check 'chat consent page' "$(curl -s -H 'Accept: text/html' "$base/connect-chat")" '<div id="app"'
check /health "$(curl -fsS "$base/health")" '{"status":"ok"}'
index=$(curl -fsS -D - -H 'Accept: text/html' "$base/")
check 'web index' "$index" '<div id="app">'
check 'CSP allows wasm' "$index" "'wasm-unsafe-eval'"
check 'deep link' "$(curl -fsS -H 'Accept: text/html' "$base/spaces/abc")" '<div id="app">'
check 'instance (migrated, first user)' "$(curl -fsS "$base/api/v1/instance")" '"registration":"first"'
check 'graphql without session' "$(curl -sS -H 'content-type: application/json' \
	-d '{"query":"{ me { id } }"}' "$base/graphql")" '"code":"A-AUTH"'
check 'unknown api route' "$(curl -sS "$base/api/v1/nope")" '"code":"NOT_FOUND"'

wasm=$(dc exec -T wirestock sh -c 'ls web/assets | grep "\.wasm$" | head -1') || fail 'no wasm in web/assets'
check 'zxing wasm' "$(curl -fsS -o /dev/null -D - "$base/assets/$wasm")" 'application/wasm'
check 'runs as node' "$(dc exec -T wirestock id -un)" node
check 'sharp loads' "$(dc exec -T wirestock node -e "import('sharp').then(s => console.log('sharp', s.default.versions.sharp))")" sharp
check 's3 on garage' "$(dc exec -T wirestock node --input-type=module <scripts/s3-smoke.mjs)" 's3 smoke ok'
check 'garage-init again' "$(dc run --rm -T garage-init)" 'garage ready'

# SIGTERM must end the server cleanly, well before Docker's 10 s SIGKILL.
start=$(date +%s)
dc stop wirestock 2>/dev/null
took=$(($(date +%s) - start))
[ "$took" -lt 5 ] || fail "stop took ${took}s"
code=$(docker inspect -f '{{.State.ExitCode}}' "$(dc ps -aq wirestock)")
[ "$code" = 0 ] || fail "stop: exit code $code"
echo "ok: stopped in ${took}s with exit code 0"
