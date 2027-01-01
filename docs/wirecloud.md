# WireStock with WireCloud

In WireCloud mode (`AUTH_MODE=wirecloud`) people sign in through WireCloud
(OpenID Connect) and WireCloud decides who belongs to which company, with
which role, and which plan applies. WireStock mirrors that and follows
WireCloud's events. It is meant for the instances WireCore hosts. A
self-hosted WireStock stays in the default `local` mode with its own accounts
([`self-hosting.md`](self-hosting.md)).

## Register WireStock in WireCloud

A WireCloud platform admin sets up, in WireCloud's admin area or through its
admin API (`/v1/admin/…`):

1. **Tool** `wirestock` (once per WireCloud).
2. **Instance** of the tool for this WireStock:
    - audience: an id that is unique in WireCloud, normally `PUBLIC_URL`
      (`https://stock.example.com`). WireStock checks it in WireCloud's admin
      tokens (`WIRECLOUD_AUDIENCE`).
    - base URL: `PUBLIC_URL`.
    - admin API URL: `PUBLIC_URL/wc/v1` (WireCloud posts the events to
      `…/wc/v1/events`).
    - roles, from the highest: `owner`, `admin`, `member`.
    - contract version `1`.
3. **OIDC client** for the instance (type `web`; `native` only for `http://localhost` in development; scopes `openid profile
email`) with the redirect URI `PUBLIC_URL/api/auth/sso/callback/wirecloud`,
   linked to the instance (`oidcClientId`). Only the ID tokens of this client
   carry the contract claim `wc`. The client secret is shown once, when the
   client is created.
4. **Plans** with WireStock's limits (below), subscriptions of the companies
   (which books the instance) and access grants: a company grant gives its
   members a role, an account grant in a company a higher role for one person.
5. **Private access** for people who may keep personal spaces: a personal
   plan or an account grant without a company.

## Environment

| Variable                                                      | Meaning                                                                                                                         |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `AUTH_MODE`                                                   | `local` (default) or `wirecloud`.                                                                                               |
| `PUBLIC_URL`                                                  | The address users open; the callback and the allowed origin derive from it.                                                     |
| `WIRECLOUD_ISSUER`                                            | The OIDC issuer, e.g. `https://cloud.example.com/api/auth`; discovery is read from `<issuer>/.well-known/openid-configuration`. |
| `WIRECLOUD_CLIENT_ID`                                         | The OIDC client of step 3.                                                                                                      |
| `WIRECLOUD_CLIENT_SECRET` (or `WIRECLOUD_CLIENT_SECRET_FILE`) | Its secret; `_FILE` reads it from a file (Docker secrets).                                                                      |
| `WIRECLOUD_AUDIENCE`                                          | The instance's audience of step 2.                                                                                              |
| `WIRECLOUD_TOOL_ISSUER`                                       | The `iss` of WireCloud's admin tokens (WireCloud's own `WIRECLOUD_ISSUER`, not the OIDC issuer).                                |
| `WIRECLOUD_JWKS_URL`                                          | The keys of those tokens, `<tool issuer>/.well-known/jwks.json`.                                                                |
| `WIRECLOUD_PUBLIC_URL`                                        | Optional. Where people manage companies and teams; the web app links there.                                                     |
| `WIRECLOUD_PLAN_LIMITS`                                       | `0` ignores the plan limits (an own instance without plans); on by default.                                                     |
| `TRUST_PROXY`                                                 | As in local mode; behind a proxy the events' rate limit (300 per minute and address) needs the real address.                    |

All `WIRECLOUD_*` values except `WIRECLOUD_PUBLIC_URL` and
`WIRECLOUD_PLAN_LIMITS` are required in WireCloud mode; the server does not
start without them. In local mode they are ignored.
`docker-compose.prod.yml` and `.env.example` list them commented out.

## What WireStock takes from WireCloud

- **Sign-in:** only through WireCloud ("Mit WireCloud anmelden"). Password,
  sign-up, password reset, two-factor and passkey endpoints of WireStock
  answer `403 A-FORBIDDEN` with reason `WIRECLOUD`; WireCloud asks for the
  second factor. A person is found by the WireCloud account id (`sub`) only,
  never by e-mail.
- **Companies and teams** become organisations and teams in WireStock, kept in
  step on every sign-in. The tool role becomes the organisation role. Owners
  and admins manage the organisation's spaces; members see the spaces shared
  with them or their teams. Organisations, members and teams are managed in
  WireCloud only; WireStock's web hides those controls.
- **Sessions** use the cookie prefix `wirestock`, so a WireCloud session on the
  same host (e.g. `localhost`) is not overwritten.

## Events

WireCloud posts its events to `POST /wc/v1/events` with a short-lived admin
token (`typ wc-admin`, EdDSA, scope `events:write`, audience
`WIRECLOUD_AUDIENCE`, issuer `WIRECLOUD_TOOL_ISSUER`). WireStock applies them
in order and only once (event id, sequence per company or account) and
answers `{ applied, ignored, rejected }`. Events take access, never data:
spaces, products, stock and files stay.

| Event                                      | Effect                                                                                                                                                               |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `membership.revoked`                       | Membership, team memberships and direct grants on the company's spaces are removed; with no membership and no private access left, every session (web and app) ends. |
| `membership.role_changed`                  | The organisation role changes.                                                                                                                                       |
| `team.member_added`, `team.member_removed` | Team membership (the team is created or renamed as needed).                                                                                                          |
| `team.deleted`                             | The team loses all members; its grants then grant nothing.                                                                                                           |
| `org.deleted`                              | Everyone loses the organisation; the organisation and its data stay.                                                                                                 |
| `org.suspended`, `org.resumed`             | Read-only and back (company, or an account's private access).                                                                                                        |
| `account.suspended`, `account.deleted`     | The person loses all WireCloud memberships and every session.                                                                                                        |
| `membership.snapshot`                      | The target state (daily, or on "resync"): memberships and roles of the named companies are aligned, plans and private access are updated.                            |

`GET /.well-known/wirecloud-tool.json` describes the tool (contract version,
roles, capabilities `teams`, `events`, `limits`, the event types). Both
endpoints answer `404` in local mode.

## Limits

The plan's `limits` (JSON per tool in WireCloud) are enforced per owner (a
company, or a person's private plan). A missing key means unlimited; unknown
keys are ignored. At the limit a write answers `409 WC-LIM` with
`extensions.limit` (the key) and `extensions.max`.

| Key          | Counts                                                                                                                             |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| `spaces`     | Spaces of the owner.                                                                                                               |
| `products`   | Products in the owner's catalog, including those a free-text booking creates.                                                      |
| `members`    | Different people plus teams with a grant on the owner's spaces. The owner and open invitations do not count; a team counts as one. |
| `storage_mb` | All stored originals (photos and files) of the owner; previews do not count.                                                       |

`limits.modules` is a list instead of a number: the modules the owner's spaces
may switch on. **Missing means all**; an empty list means none; unknown names
are ignored. A list has to name every module the plan contains, also those
older than the list itself (`expiry`, `shopping`, `minStock`, `units` and
`inventory`): what it leaves out stops working in the spaces of the plan. The
keys are:

| Module        | What it is                                            |
| ------------- | ----------------------------------------------------- |
| `expiry`      | Best-before dates and reminders                       |
| `shopping`    | Shopping list                                         |
| `minStock`    | Minimum stock                                         |
| `units`       | Units with conversion                                 |
| `inventory`   | Stock counts                                          |
| `batches`     | Batches                                               |
| `serials`     | Serial numbers                                        |
| `orders`      | Suppliers and orders                                  |
| `projects`    | Projects                                              |
| `assignments` | Issuing to people; works only together with `serials` |
| `valuation`   | Valuation                                             |

```json
{ "spaces": 10, "modules": ["expiry", "shopping", "minStock", "units"] }
```

Switching on a module the plan lacks answers `409 WC-LIM` with
`extensions.limit` `modules` and `extensions.module`. A module that is on when
the plan loses it stops working in the space but stays switched on, so it is
back as soon as the plan contains it again; its data is kept.

## Suspension and private access

- A suspended company (`org.suspended`, or a subscription that ended) is
  read-only: reading and the CSV export work, every write answers
  `409 WC-SUS` with reason `SUSPENDED`. `org.resumed` lifts it, and so does a
  sign-in or a `membership.snapshot` that lists the company again (a lost
  `org.resumed`). WireCloud leaves a suspended company out of the ID token;
  its members keep their membership and grants at sign-in.
- **Personal spaces need private access** in WireCloud. A person without it
  (an account that only has access through a company) cannot create a
  personal space: the web hides the button, the server answers
  `403 A-FORBIDDEN` with reason `PRIVATE_ACCESS`. Personal spaces that exist
  already stay readable and exportable but are read-only (`409 WC-SUS`,
  reason `PRIVATE_ACCESS`) until private access returns.
- A person who has **only** private access (no company) cannot sign in at all
  once it ends: WireCloud refuses the sign-in (`no_grant`). Read-only access
  and the export then last only while a current session lives, so such a
  person should export their personal spaces before private access ends.
- The same holds for a person whose **only** company stops booking: WireCloud
  refuses the sign-in (`no_grant`) and every session ends, so the kept
  read-only membership is reachable only for people who still have another
  booking company or private access. Export before the booking ends.

## Troubleshooting

A refused sign-in returns to `/login?sso_error=<reason>`; the web app shows a
text for these reasons and a generic one for anything else:

| `sso_error`             | Meaning                                                                                                                                                                               |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `no_grant`              | The account has no role in a booking company and no private access.                                                                                                                   |
| `subscription_required` | The instance needs a subscription the company does not have.                                                                                                                          |
| `mfa_required`          | WireCloud requires a second factor for this instance; set it up in WireCloud and sign in again.                                                                                       |
| `app_not_available`     | The tool is not released for this account or company.                                                                                                                                 |
| `account_suspended`     | The WireCloud account is suspended.                                                                                                                                                   |
| `unknown_audience`      | WireCloud does not know the instance, or it is disabled.                                                                                                                              |
| `email_conflict`        | A local account with the same e-mail exists and is not linked to this WireCloud account (logged as `WC-EC`). Accounts are never merged by e-mail; rename or remove the local account. |
| `invalid_contract`      | The ID token's `wc` claim is missing or not contract version 1.                                                                                                                       |

`mfa_required`, `unknown_audience` and `invalid_contract` refuse only this
sign-in; memberships and other sessions stay. `no_grant`,
`subscription_required`, `app_not_available` and `account_suspended` take a
known person's WireCloud memberships and private access (never data) and end
all their sessions.

- Events do not arrive: WireCloud's outbox (`/v1/admin/outbox`) shows the last
  error per instance. `401 invalid_token` means audience, tool issuer or JWKS
  URL do not match WireCloud; check that WireCloud reaches the admin API URL.
  After a fix, WireCloud retries with back-off (up to 5 minutes); "resync"
  (`POST /v1/admin/tool-instances/:id/resync`) sends the target state at once.
- An unknown tool role in the contract is skipped and logged as `WC-UR`
  (company id only).
- Sign-in fails before WireCloud's page opens: the server fetches discovery,
  token and keys only from `WIRECLOUD_ISSUER`'s origin; it must be reachable
  from the server under the same address as from the browser.
