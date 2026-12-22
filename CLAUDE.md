# Working instructions

## Formatting

Every file you edit or create is formatted with Prettier (`.prettierrc`,
exceptions in `.prettierignore`). Before a task is finished,
`npm run format:check` and `npm run lint` must pass.

## Line endings

All text files use LF, see `.gitattributes`.

## Environment

Everything runs in the dev container, never on the host (the host has an older Node):

```bash
docker compose exec wirestock_dev sh -c 'cd /workspace && npm test'
```

## Ports

Chosen so that WireVault can run in parallel. Never use 8080, 8081, 8082, 1025.

| Port | Service      |
| ---- | ------------ |
| 8090 | server       |
| 8091 | phpMyAdmin   |
| 8092 | maildev UI   |
| 1026 | maildev SMTP |
| 8093 | s3manager    |
| 8094 | Vite         |
| 8095 | Metro        |

## Database

`docker compose up -d` also starts MariaDB (`wirestock_db`), phpMyAdmin, maildev
and S3 (LocalStack, `http://wirestock_s3:4566`). Migrations run in the
container, never on the host:

```bash
docker compose exec wirestock_dev sh -c 'cd /workspace/apps/server && npx prisma migrate dev --name <change>'
```

`.docker/db/init.sql` creates the test and probe databases and the
shadow-database grant for `prisma migrate dev`; it runs only when `db-data/`
is empty.

## Browser test (e2e)

Playwright runs the web app against the server and a throwaway database
(`wirestock_e2e_db`, tmpfs) in its own container, without published ports. Not
started by `docker compose up`; never run it next to heavy jobs (little RAM):

```bash
docker compose --profile e2e run --rm wirestock_e2e sh -c 'cd /workspace && npm run e2e -w @wirestock/web'
docker compose --profile e2e stop wirestock_e2e_db && docker rm wirestock_e2e_db
```

The `@playwright/test` version must match `PLAYWRIGHT_VERSION` in
`.docker/e2e/Dockerfile`.

## Local WireCloud

For the WireCloud mode, WireCloud runs from `../WireCloud` (read-only, never
edit it) on 8200 (API), 5173 (login) and 8202 (its maildev); guide in
`docs/wirecloud-dev.md`. `up` checks RAM and recreates `wirestock_dev`;
`register` writes `tmp/wirecloud-dev.env` (client secret, gitignored). Never
next to vitest, e2e, a Docker build or `expo export`; `down` when done:

```bash
sh scripts/wirecloud-dev.sh up && sh scripts/wirecloud-dev.sh register
sh scripts/wirecloud-dev.sh down
```

The one exception is the WireCloud browser test, which needs it (nothing else
heavy next to it): `sh scripts/wirecloud-e2e.sh`, then `down`.

## Production image

`.docker/prod/Dockerfile` builds the server with the web app (`WEB_DIST`);
`docker-compose.prod.yml` runs it with MariaDB and Garage, guide in
`docs/self-hosting.md`. The smoke test builds the image (amd64 only) and runs
the stack under the throwaway project `wirestock-smoke` on `127.0.0.1:18090`,
then removes it with its volumes. It runs on the host Docker; never next to
vitest, `expo export` or e2e:

```bash
sh scripts/prod-smoke.sh
```

`.github/workflows/release.yml` publishes on a tag `X.Y.Z` (skipped while the
repository is private); never push images or log in to registries by hand.

## Rules

- No data from the Myventory dump (names, e-mails) in git. Dump, probe output
  and `migration-map*.json` live under the gitignored `tmp/`.
- Package scope `@wirestock/*`, license `AGPL-3.0-only`, author `WireCore GmbH`.
- Install `@wirecore/wirelayer-*@latest`, never copy versions from other projects.
- Commits: short lowercase English sentences, signed off (`git commit -s`).
- Gaps in WireLayer go into `WIRELAYER-LUECKEN.md` (local, not committed).
- Code, identifiers and docs are English; the local `BAUPLAN.md` (not in git)
  stays German.

## Low RAM (WSL)

The WSL machine has about 11 GiB RAM.

- Start agents one at a time, never several in parallel.
- vitest `--maxWorkers=2`; never run `expo export`, vitest and a Docker build at
  the same time. Stop containers that are no longer needed.
- The dev container has `mem_limit: 4g`. Check `free -h` before heavy steps.
