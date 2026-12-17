# Changelog

All notable changes to WireStock. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/). There is no version
tag yet.

## [Unreleased]

Release 1a: server and web app (plans 1a-1 to 1a-3).

### Added

- Local sign-up and sign-in with registration rules, two-factor login (TOTP)
  and invitations by e-mail.
- Spaces (private or organisation) with member roles viewer, member and
  manager; organisations and teams.
- Locations as a tree, including movable containers; one catalog per owner
  with product search by code.
- Stock with best-before dates and bookings (receive, consume, move, count,
  empty) with a history; barcode scan in the browser; photos and files in S3.
- Shopping list: put emptied products on it and check them off, optionally
  booking the purchase into stock.
- Best-before digest by e-mail (only when SMTP is configured).
- CSV export of stock, movements and products.
- Connecting the mobile app through the web app, see
  [`docs/mobile.md`](docs/mobile.md).
- Self-hosting with one Docker image and `docker-compose.prod.yml`, see
  [`docs/self-hosting.md`](docs/self-hosting.md).
- Migration script for Myventory data, see
  [`docs/migration.md`](docs/migration.md).

### Notes

- Products are created by booking (name or scan); no pre-create form in R1.
