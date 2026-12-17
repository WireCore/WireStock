#!/bin/sh
# Image entrypoint: read secrets from `<NAME>_FILE`, migrate the database, then
# start the server. Any other command (e.g. `node garage-init.mjs`) runs as is.
set -eu

cd /app

# Docker secrets: `<NAME>_FILE` points at a file holding the value of <NAME>.
for name in BETTER_AUTH_SECRET DATABASE_URL S3_ACCESS_KEY S3_SECRET_KEY SMTP_PASSWORD; do
	file=$(printenv "${name}_FILE" || true)
	if [ -n "$file" ]; then
		value=$(cat "$file")
		export "$name=$value"
	fi
done

case "${1:-}" in
'' | -*) ;;
*) exec "$@" ;;
esac

# The config is only found from the server's directory.
(cd apps/server && npx prisma migrate deploy) >&2 || {
	echo "wirestock: migration failed, not starting the server" >&2
	exit 1
}

exec node apps/server/dist/index.js "$@"
