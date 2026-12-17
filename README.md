# WireStock

Open-source inventory management for homes and businesses (AGPL-3.0-only).
Monorepo: `apps/server`, `apps/web`, `apps/mobile`, `packages/*`.

## Development

Everything runs in the dev container:

```bash
docker compose up -d --build
docker compose exec wirestock_dev sh -c 'cd /workspace && npm install'
```

| Port | Service                   |
| ---- | ------------------------- |
| 8090 | server                    |
| 8091 | phpMyAdmin                |
| 8092 | maildev UI (SMTP on 1026) |
| 8093 | s3manager                 |
| 8094 | Vite                      |
| 8095 | Metro                     |

## Self-hosting

Docker image `wirecore/wirestock` with `docker-compose.prod.yml` (WireStock,
MariaDB, Garage): see [docs/self-hosting.md](docs/self-hosting.md).

The plan is in `BAUPLAN.md` (German).
