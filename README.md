<p align="center">
    <img src="assets/wirestock.svg" alt="" width="160" height="160" />
</p>

<h1 align="center">WireStock</h1>

<p align="center">
    Know what you have and where it is – from the fridge at home to the stock of a business.<br />
    Web app, mobile app with barcode scanner and offline mode, self-hosted or signed in with WireCloud.<br />
    Fastify · GraphQL · Prisma on MariaDB · Vue · Expo · Docker image for amd64 and arm64
</p>

<p align="center">
    <a href="#wirecloud-mode"><b>With WireCloud</b></a> ·
    <a href="#self-hosting">Self-hosting</a> ·
    <a href="#mobile-app">Mobile app</a> ·
    <a href="#documentation">Documentation</a> ·
    <a href="CONTRIBUTING.md">Contributing</a> ·
    <a href="SECURITY.md">Security</a>
</p>

<p align="center">
    <a href="https://hub.docker.com/r/wirecore/wirestock"><img alt="Docker image" src="https://img.shields.io/docker/v/wirecore/wirestock?sort=semver&label=docker" /></a>
    <a href="https://github.com/WireCore/WireStock/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/WireCore/WireStock/actions/workflows/ci.yml/badge.svg?branch=main" /></a>
    <img alt="Languages: English, German" src="https://img.shields.io/badge/languages-EN%20%7C%20DE-blue" />
    <a href="LICENSE"><img alt="License: AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-green" /></a>
</p>

## About

WireStock records what is stored where and how much of it is left. A household
keeps track of the fridge, the freezer and the cellar; a business keeps track
of its material, its tools and the stock in its vans. Both use the same app:
a household sees name, amount, place and best-before date, a business adds
what it needs on top.

**Most people never run it themselves.** WireStock signs in with
[WireCloud](https://cloud.wirecore.net), WireCore's platform for accounts,
companies and teams, and WireCore hosts it at
[wirestock.wirecore.net](https://wirestock.wirecore.net). With one WireCloud
account you keep your own spaces and work in your company's, and who belongs
to a company or team is managed in WireCloud.

This repository is for running WireStock yourself — with WireCloud as the
sign-in ([WireCloud mode](#wirecloud-mode)) or with accounts of its own (local
mode) — and for working on it.

### Why WireStock

- **One tool from the fridge to the warehouse.** Food, material, household
  goods and devices share one data model; there is no second product to switch
  to when the needs grow.
- **Spaces, people and roles from the start.** Several households or companies,
  shared spaces with viewer, member and manager roles, organizations and teams.
- **Scan instead of type.** Barcodes in the browser and in the app; a product
  database fills in name and details where it knows the code.
- **Works in the cellar.** The mobile app keeps the last data and queues
  bookings while there is no network, without losing or doubling one.
- **Hosted by WireCore or on your own server**, from the same open-source code.

## Contents

- [Features](#features)
- [WireCloud mode](#wirecloud-mode)
- [Mobile app](#mobile-app)
- [Development](#development)
- [Tests](#tests)
- [Self-hosting](#self-hosting)
- [Documentation](#documentation)
- [Contributing](#contributing)
- [License](#license)

## Features

- **Spaces** – private or belonging to an organization, each with its own
  members and roles (viewer, member, manager).
- **Locations as a tree** (house → kitchen → fridge, warehouse → shelf →
  box), including movable containers such as a toolbox that takes its content
  along.
- **One catalog per owner**: a product exists once and is stocked in any of
  the owner's spaces; create it by name or by scanning its code.
- **Stock with best-before dates** and bookings — receive, consume, move,
  count, empty — with a full history. An opened pack is kept apart with its
  own, earlier date.
- **Shopping list**: emptied products land on it; checking one off can book
  the purchase straight into stock.
- **Best-before reminders** by e-mail and on the phone.
- **For businesses, as modules each space switches on**: batches with tracing,
  serial numbers, devices handed out to people, suppliers with orders and goods
  receipts, material per project, and the stock value at average prices, which
  only managers see.
- **Photos and files** in S3-compatible storage.
- **CSV export** of stock, movements and products, and **CSV import** of
  products and stock (up to 5,000 lines) with a preview and a choice per line:
  add, set or skip. The exports of products and stock can be imported as they
  are, with batches, serial numbers and prices.
- **Sign-in** with accounts of its own (two-factor login, invitations) or
  through WireCloud.
- **German and English** in the web app, the mobile app and the mails.

## WireCloud mode

With `AUTH_MODE=wirecloud`, people sign in through WireCloud (OpenID Connect)
and WireCloud decides who belongs to which company, with which role, and
which plan applies. WireStock mirrors that, follows WireCloud's events and
enforces the plan's limits; a suspended company stays readable. This is how
the hosted instance runs. Registering an instance in WireCloud, the variables
and the limits are described in [docs/wirecloud.md](docs/wirecloud.md).

A self-hosted WireStock stays in the default `local` mode with accounts of its
own: the first account becomes the admin, further people sign up by
invitation (or freely, with `REGISTRATION=open`).

## Mobile app

The app (Android and iOS, built with Expo) connects to a WireStock server
through its web app: sign in there, confirm the device, and the app is
connected — to the hosted instance or to your own server. It chooses a space,
scans a code or lets you type it, finds or creates the product, books receipts,
consumption and moves, searches the stock, checks off the shopping list and
reminds of best-before dates on the device. Without a network it shows the
last data and sends queued bookings once the server is reachable again.

Details, the hand check on a phone or emulator and the store builds:
[docs/mobile.md](docs/mobile.md).

## Development

Everything runs in Docker; nothing needs Node on the host.

```bash
docker compose up -d --build
docker compose exec wirestock_dev sh -c 'cd /workspace && npm install'
docker compose exec wirestock_dev sh -c 'cd /workspace/apps/server && npx prisma migrate deploy'
docker compose exec -d wirestock_dev sh -c 'cd /workspace && npm run dev -w @wirestock/server'
docker compose exec -d wirestock_dev sh -c 'cd /workspace && npm run dev -w @wirestock/web'
```

The web app is then at http://localhost:8094 and proxies `/api` to the
server. `docker compose up` also starts MariaDB, S3 (LocalStack) and a mail
catcher:

| Port | Service                   |
| ---- | ------------------------- |
| 8090 | server                    |
| 8091 | phpMyAdmin                |
| 8092 | maildev UI (SMTP on 1026) |
| 8093 | s3manager                 |
| 8094 | Vite (web app)            |
| 8095 | Metro (mobile app)        |

| Folder               | Content                                                             |
| -------------------- | ------------------------------------------------------------------- |
| `apps/server`        | Fastify server: GraphQL API, auth, files, WireCloud mode            |
| `apps/web`           | Vue web app with [WireLayer](https://github.com/WireCore/WireLayer) |
| `apps/mobile`        | Expo app (Android, iOS) with WireLayer native                       |
| `packages/client`    | Code shared by web and app (quantities, ids)                        |
| `packages/api-types` | GraphQL types and typed queries, generated with codegen             |

Schema changes become Prisma migrations, created in the container:
`cd apps/server && npx prisma migrate dev --name <change>`.

## Tests

```bash
docker compose exec wirestock_dev sh -c 'cd /workspace && npm test'
docker compose exec wirestock_dev sh -c 'cd /workspace && npm run lint && npm run typecheck && npm run format:check'
```

The server tests run against their own database (`wirestock_test`). The
browser tests (Playwright) run the web app against the server and a throwaway
database in a container of their own:

```bash
docker compose --profile e2e run --rm wirestock_e2e sh -c 'cd /workspace && npm run e2e -w @wirestock/web'
```

## Self-hosting

Every release is published as a container image:

- `wirecore/wirestock` on Docker Hub
- `ghcr.io/wirecore/wirestock`

for amd64 and arm64. One image serves the web app and the API under the same
address, runs as the unprivileged user `node` and applies the database
migrations on start. [`docker-compose.prod.yml`](docker-compose.prod.yml) runs
it with MariaDB and [Garage](https://garagehq.deuxfleurs.fr) as S3 storage;
the setup, the variables, a reverse proxy, backups and updates are in
[docs/self-hosting.md](docs/self-hosting.md).

## Documentation

| Document                                         | Content                                                  |
| ------------------------------------------------ | -------------------------------------------------------- |
| [docs/self-hosting.md](docs/self-hosting.md)     | Running your own instance with Docker Compose            |
| [docs/wirecloud.md](docs/wirecloud.md)           | WireCloud mode: registration, variables, events, limits  |
| [docs/chat.md](docs/chat.md)                     | Stock in the chat: connecting Claude, what it sees       |
| [docs/import.md](docs/import.md)                 | The CSV import: columns, batches, serial numbers, prices |
| [docs/mobile.md](docs/mobile.md)                 | The mobile app: connecting, offline queue, store builds  |
| [docs/security-notes.md](docs/security-notes.md) | Reverse proxy, request protection, dependency audit      |
| [CHANGELOG.md](CHANGELOG.md)                     | What changed in each release                             |

## Contributing

Issues and pull requests are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md).
Please report security vulnerabilities privately as described in
[SECURITY.md](SECURITY.md), not in a public issue.

## License

[AGPL-3.0-only](LICENSE). Whoever runs a modified version of WireStock for
others has to offer them its source code.

The fonts in `apps/server/src/fonts` (for printed labels) are third-party work:
Noto Sans and Nanum Gothic under the [SIL Open Font License 1.1](apps/server/src/fonts/OFL.txt),
Droid Sans Fallback under the [Apache License 2.0](apps/server/src/fonts/APACHE-2.0.txt).
