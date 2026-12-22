# Changelog

All notable changes to WireStock. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/). There is no version
tag yet.

## [Unreleased]

Release 1a: server and web app (plans 1a-1 to 1a-3). Release 1b: WireCloud
mode and the migration to WireCloud accounts (plan 1b). Release 1c: the
mobile app (plan 1c).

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
- WireCloud mode (`AUTH_MODE=wirecloud`, default stays `local`): sign-in
  through WireCloud (OIDC), companies, teams and roles from its contract,
  WireCloud's events (`/wc/v1/events`) and the tool descriptor, plan limits
  (`WC-LIM`), read-only suspended companies and personal spaces without
  private access (`WC-SUS`), and the matching sign-in and read-only states in
  the web app. See [`docs/wirecloud.md`](docs/wirecloud.md).
- The migration maps Myventory accounts and organisations to WireCloud
  accounts and companies.
- A local WireCloud for development and a browser test of the WireCloud mode,
  see [`docs/wirecloud-dev.md`](docs/wirecloud-dev.md).
- Mobile app (Expo, Android and iOS, German and English): connect through
  the web app, choose a space, scan or type a code, find or create a product,
  receive, consume and move, search the stock, check off the shopping list
  (optionally booking the purchase in), best-before reminders on the device,
  and an offline queue that sends bookings when the server is reachable
  again. Checked on the Android emulator with Expo Go; iOS is configured but
  unverified. Store builds are prepared (EAS profiles, icons) but never run
  from the repository. See
  [`docs/mobile.md`](docs/mobile.md).

### Changed

- Session cookies are named `wirestock.*` instead of `better-auth.*`, so they
  do not clash with WireCloud's cookies on the same host. **Updating signs
  existing web sessions out once**; everyone signs in again. Connected apps
  (bearer tokens) are not affected.

### Fixed

- A failing password-reset mail no longer writes the recipient to the log.

### Notes

- Products are created by booking (name or scan); no pre-create form in R1.
