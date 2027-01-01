# Self-hosting WireStock

WireStock runs as three containers from `docker-compose.prod.yml`: `wirestock`
(server and web app, image `wirecore/wirestock`), `mariadb` and `garage` (S3
for photos and files), plus the one-shot `garage-init`. The server only
listens on `127.0.0.1:8090`; a reverse proxy on the same machine adds TLS.

## Requirements

- Linux on amd64 or arm64, about 1 GB RAM free.
- Docker Engine with Compose v2.23 or newer (the Garage config is inline).
- A domain and a reverse proxy with TLS (examples below). Cookies are only
  marked secure with an `https` `PUBLIC_URL`.

## First start

```bash
mkdir wirestock && cd wirestock
# docker-compose.prod.yml and .env.example from the repository
cp .env.example .env && chmod 600 .env
```

Fill in `.env`: `PUBLIC_URL` and every secret, each generated with the
command written above it (`openssl rand -hex 32`, the S3 key as
`GK` + `openssl rand -hex 12`). `DB_PASSWORD` must stay hex: it becomes part of
the database URL. It is set on the database's first start only; changing it
later needs `ALTER USER` in MariaDB as well. WireStock never uses MariaDB's
root account: its password is random (`MARIADB_RANDOM_ROOT_PASSWORD`) and
MariaDB prints it once to the `mariadb` container log on the first start
(`GENERATED ROOT PASSWORD: …`). Note it if you need root, and treat that log as
secret.

For production, pin a release in `WIRESTOCK_VERSION` (e.g. `1.2.3`) instead of
`latest`, so an update only happens when you change it.

```bash
docker compose -f docker-compose.prod.yml up -d
docker compose -f docker-compose.prod.yml ps
```

On every start `garage-init` sets up Garage (layout, the key from `.env`, the
bucket `wirestock`) and exits; `wirestock` runs the database migrations
(`prisma migrate deploy`) and then starts. If a migration fails it does not
start; see `docker compose -f docker-compose.prod.yml logs wirestock`.

Open `PUBLIC_URL` and register: **the first account becomes the admin**. After
that `REGISTRATION=invite` (default) only lets invited e-mail addresses sign
up; `open` lets anyone.

Tip: `export COMPOSE_FILE=docker-compose.prod.yml` saves the `-f` in the
commands below.

## Configuration

Compose passes these from `.env` (see `.env.example`):

| Variable                                                            | Meaning                                                                                                                                              |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `WIRESTOCK_VERSION`                                                 | Image tag, `latest` or a release such as `1.2.3`.                                                                                                    |
| `PUBLIC_URL`                                                        | Required. The `https` address users open; links in mails and labels, allowed origin.                                                                 |
| `WIRESTOCK_PORT`                                                    | Port on `127.0.0.1` for the reverse proxy, default `8090`.                                                                                           |
| `TRUST_PROXY`                                                       | Default `1`. See below.                                                                                                                              |
| `REGISTRATION`                                                      | `invite` (default) or `open`.                                                                                                                        |
| `BETTER_AUTH_SECRET`                                                | Required, at least 32 characters. Changing it signs everyone out.                                                                                    |
| `DB_PASSWORD`                                                       | Required, hex. Password of the database user `wirestock`.                                                                                            |
| `GARAGE_RPC_SECRET`, `GARAGE_ADMIN_TOKEN`                           | Required. Garage's internal secrets.                                                                                                                 |
| `S3_ACCESS_KEY`, `S3_SECRET_KEY`                                    | Required. The key WireStock uses; `garage-init` imports it into Garage.                                                                              |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` | Optional. Without `SMTP_HOST` no mails go out: no e-mail verification, invitations show a link to copy. Port 465 uses TLS, others STARTTLS.          |
| `WCPD_URL`                                                          | Optional product database: barcode lookups, name search and pictures.                                                                                |
| `MCP`                                                               | `off` removes the access for chat clients such as Claude. See [chat.md](chat.md).                                                                    |
| `MCP_WRITE`                                                         | `off` lets chat clients read only: nobody can allow them to book or to write on the shopping list. See [chat.md](chat.md#switching-it-off).          |
| `EXPO_PUSH`, `EXPO_ACCESS_TOKEN`                                    | `on` sends push messages to the app through Expo; off by default. See [Push messages](#push-messages).                                               |
| `REMINDERS`                                                         | `off` switches the best-before digest and the hourly clean-ups off, see below (not in `docker-compose.prod.yml`; add it to `environment` if needed). |

With SMTP, the server checks every hour (first 30 s after the start) and mails
each member or manager of a space with the expiry module one best-before
digest a day: from 7 o'clock in the time zone of their first such space, with
the rows that expire within their chosen days (default 3).

The same mail names devices handed out whose return date has passed: managers
get those of their spaces, a person with an account their own. Who has only
those gets the mail from 7 o'clock in the time zone of their first space. The
switch in the personal settings turns both off.

The same hourly run cleans up, with or without SMTP: removed automatic shopping
entries and remembered import lines after 90 days, the names of deleted accounts
in the change log, old records and expired access of chat clients, and the push
tokens of expired sign-ins. `REMINDERS=off` stops all of it; only the push tokens
are then still cleaned up at every start.

### Secrets from files

The image reads `<NAME>_FILE` for `BETTER_AUTH_SECRET`, `DATABASE_URL`,
`S3_ACCESS_KEY`, `S3_SECRET_KEY` and `SMTP_PASSWORD`: the file's content
becomes the variable (Docker secrets under `/run/secrets/…`). To use it,
replace the variable in your copy of `docker-compose.prod.yml` by its `_FILE`
form and mount the file as a secret. MariaDB reads `MARIADB_PASSWORD_FILE`
itself.

### Rotating the S3 key

`garage-init` only imports key ids Garage does not know yet. To rotate, set a
new `S3_ACCESS_KEY` id together with a new `S3_SECRET_KEY` and run `up -d`;
changing only the secret of a known id has no effect in Garage. Then delete the
old key (`docker compose -f docker-compose.prod.yml exec garage /garage key
delete --yes <old id>`).

### PUBLIC_URL and printed labels

The QR code of a printed label is a link that starts with `PUBLIC_URL`. When
the address changes, redirect the old one (`/q/*`) to the new, or print the
labels again. The A4 sheets carry dashed cut lines, which also print on
ready-made label sheets; print at 100 %, not "fit to page", so that the labels
keep their size.

### TRUST_PROXY

Mandatory behind a reverse proxy: without it every client has the proxy's
address, so all share one rate limit and sessions show the wrong address.
`1` (the compose default) trusts exactly one proxy in front, which fits a
proxy on the same machine; for more hops give their number or the proxies'
addresses/CIDRs (table in [security-notes.md](security-notes.md)). Only set it
when nothing but the proxy can reach the port, or clients can forge
`X-Forwarded-For`.

### Sign-in: local or WireCloud

`AUTH_MODE=local` is the default: WireStock keeps its own accounts, as
described above. `AUTH_MODE=wirecloud` lets people sign in through WireCloud
and takes companies, roles and plans from there; it is meant for the instances
WireCore hosts and needs an instance registered in WireCloud. The
`WIRECLOUD_*` settings are commented out in `.env.example` and
`docker-compose.prod.yml`; see [wirecloud.md](wirecloud.md).

### Push messages

The server can tell the app that somebody else changed a shopping list, or that
a product fell below its minimum stock. This is off by default, because the
messages leave your server: they go to Expo's push service (`exp.host`, in the
USA) and from there to Google or Apple. While it is off, no request is made, the
app is told not to register, and stored push tokens are deleted at the start.

What leaves the server with `EXPO_PUSH=on`: the push token of the phone, a fixed
text such as "Shopping list changed", the kind of the message and the id of the
space. Never a product, an amount, the name of a space or of a person. Whether
the person may still see the space is checked right before sending. A message
waits at most one hour for a phone that is off.

To switch it on:

1. The app must be a build whose Expo project has the push credentials of
   Google (a Firebase project with an FCM V1 key) and, for iPhones, of Apple
   (an APNs key). They belong to whoever builds the app and are stored at Expo,
   not on this server.
2. Set `EXPO_PUSH=on`. If that Expo project demands an access token for sending
   ("enhanced push security"), also set `EXPO_ACCESS_TOKEN` to
   one of its account; Expo then refuses every server without one.
3. Let the server reach `https://exp.host` (port 443) and restart it. Phones
   register when somebody switches "Nachrichten auf diesem Gerät" on in the app ("Benachrichtigungen"
   in the settings).

The tokens of expired sessions are deleted at the start and every hour;
`REMINDERS=off` stops the hourly clean-up.

A person gets at most one message per space and kind every 10 minutes, and a
last one after a burst. What is waiting is kept in memory: a restart may lose a
pending message, and the messages of several server processes would add up. If
Expo does not answer, the server tries four times within about a minute and then
drops the message; bookings never wait for it. Errors are logged as `push: …`
with Expo's code and without the token; `InvalidCredentials` and
`MismatchSenderId` mean that the credentials of step 1 are wrong.

### Never in production

`ALLOW_EXPO_REDIRECT=1` lets the connect page send sign-in codes to Expo Go
(`exp://…`). It exists for development only; the server logs a warning when it
is set. Never set it on a real instance.

## Reverse proxy

Pass every path to WireStock, `/.well-known/` and `/mcp` included: chat clients
([chat.md](chat.md)) need them.

### Caddy

```caddyfile
stock.example.com {
	reverse_proxy 127.0.0.1:8090
}
```

Caddy gets the certificate itself and sets `X-Forwarded-For`; `TRUST_PROXY=1`
fits.

### Traefik

Traefik on the host (file provider):

```yaml
http:
    routers:
        wirestock:
            rule: Host(`stock.example.com`)
            entryPoints: [websecure]
            tls:
                certResolver: letsencrypt
            service: wirestock
    services:
        wirestock:
            loadBalancer:
                servers:
                    - url: http://127.0.0.1:8090
```

Traefik in a container cannot reach the host's `127.0.0.1`. Put `wirestock` on
Traefik's network with your own override file instead and use
`COMPOSE_FILE=docker-compose.prod.yml:docker-compose.traefik.yml`. Any other
container on that network could reach `wirestock:8090` directly and forge
`X-Forwarded-For`: use a dedicated network or set `TRUST_PROXY` to Traefik's
address.

```yaml
# docker-compose.traefik.yml (yours, not part of the repository)
services:
    wirestock:
        networks: [default, traefik]
        labels:
            - traefik.enable=true
            - traefik.docker.network=traefik
            - traefik.http.routers.wirestock.rule=Host(`stock.example.com`)
            - traefik.http.routers.wirestock.tls.certresolver=letsencrypt
            - traefik.http.services.wirestock.loadbalancer.server.port=8090
networks:
    traefik:
        external: true
```

## Backups

Back up both, together: the database and Garage's data (photos and files,
referenced from the database). Volume names start with the compose project
name, by default the directory's name (`wirestock_…` below).

```bash
# Database, while running
docker compose -f docker-compose.prod.yml exec -T mariadb \
  sh -c 'mariadb-dump --single-transaction -uwirestock -p"$MARIADB_PASSWORD" wirestock' \
  > wirestock-$(date +%F).sql

# Garage: stop it briefly so its metadata is consistent
docker compose -f docker-compose.prod.yml stop wirestock garage
docker run --rm -v wirestock_garage-data:/data:ro -v "$PWD":/backup alpine \
  tar czf /backup/garage-$(date +%F).tgz -C /data .
docker compose -f docker-compose.prod.yml up -d
```

Keep `.env` with the backups: the S3 key and `BETTER_AUTH_SECRET` belong to
them.

Restore into a fresh install with the same `.env`: start only `mariadb`, load
the dump (`… exec -T mariadb sh -c 'mariadb -uwirestock -p"$MARIADB_PASSWORD"
wirestock' < wirestock-….sql`), unpack the archive into the empty
`wirestock_garage-data` volume, then `up -d`.

## Updates

```bash
# optional: pin the new release in .env (WIRESTOCK_VERSION=1.2.3)
docker compose -f docker-compose.prod.yml pull
docker compose -f docker-compose.prod.yml up -d
```

Make a backup first. Migrations run on start; there is no downgrade, restore
the backup to go back.

`docker-compose.prod.yml` belongs to a release as well: compare your copy with
the one of the new release and take over what was added. Compose passes only the
variables that are listed there, so a new setting in `.env` does nothing with an
old file, without any message.

### Updating from 0.3.x

- **Make a database backup.** Going back to 0.3.x means restoring it: the
  migrations cannot be undone.
- **A database of your own must be MariaDB 10.10 or newer**, or the update stops
  halfway and the server does not start. The MariaDB of
  `docker-compose.prod.yml` is newer.
- **Update the server before the apps.** The app of 0.4.0 refuses an older
  server. An app of 0.3.x keeps working with the new server, but it knows no
  batches or serial numbers: what it receives or counts of such products is
  marked for review.
- The new modules (batches, serial numbers, suppliers and orders, projects,
  issuing to people, valuation) are off until a manager switches them on in the
  settings of a space. Purchase prices are only shown to managers of the space
  and to owners and admins of its organization.
- Ordering sends nothing to the supplier. WireStock offers the order as a PDF,
  you send it yourself.
- With WireCloud, a plan that has `limits.modules` must also name the modules
  there were before, see [wirecloud.md](wirecloud.md#limits).
- **People can let a chat client book** and write on the shopping list, each for
  their own account and clients. Clients connected before stay read-only until
  their person changes that in the settings. To rule it out for the whole
  instance, set `MCP_WRITE=off` in `.env`. This needs the new compose file, or
  this line under `environment` of `wirestock` in your copy:

    ```yaml
    MCP_WRITE: ${MCP_WRITE:-}
    ```

    See [chat.md](chat.md#booking-from-the-chat).

### Updating from 0.2.x

- **Chat access is on by default** wherever `PUBLIC_URL` is `https`: a person can
  allow a client such as Claude to read what they can see themselves
  ([chat.md](chat.md)). Nothing is read before somebody allows it. To switch it
  off, set `MCP=off` in `.env`. This needs the new compose file, or this line
  under `environment` of `wirestock` in your copy:

    ```yaml
    MCP: ${MCP:-}
    ```

    Check it with `docker compose -f docker-compose.prod.yml config`: it has to
    show `MCP: "off"` or `MCP: 'off'`.

- If chat access stays on and your reverse proxy only passes certain paths, add
  those named in [chat.md](chat.md#reverse-proxy).
- Push messages are off by default. `EXPO_PUSH=on` needs the lines `EXPO_PUSH`
  and `EXPO_ACCESS_TOKEN` of the new compose file; see
  [Push messages](#push-messages). All other settings keep their names and
  defaults.
- **Update the apps before you give codes to units.** An app of 0.2.x books the
  code of a pack as one piece: a box of 12 counts as 1.
- Business spaces get the modules for units, minimum stock and stock counts
  switched on; each can be switched off in the settings of the space.

## Security status

Known `npm audit` findings and why they stay are listed in
[security-notes.md](security-notes.md), together with the request protection
and rate limits.
