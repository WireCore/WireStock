# Security notes

## Running behind a reverse proxy

Set `TRUST_PROXY` (Fastify `trustProxy`) when the server sits behind a reverse
proxy, otherwise every client has the proxy's address and shares one rate
limit:

| Value                    | Meaning                                                       |
| ------------------------ | ------------------------------------------------------------- |
| unset / `false`          | no proxy, `X-Forwarded-For` is ignored                        |
| `true`                   | trust every proxy (only if nothing else can reach the server) |
| `1`, `2`, …              | number of proxies in front of the server                      |
| `10.0.0.0/8,192.168.1.2` | addresses/CIDRs of the trusted proxies                        |

## Request protection

- Cookie sessions: every state-changing request (`POST` …) with a session
  cookie must carry an `Origin` (or `Referer`) equal to `PUBLIC_URL`, else 403
  `A-FORBIDDEN` / `ORIGIN`, also when it carries a bearer token as well.
  Routes under `/api/auth/` (matched on the routed, decoded path) are checked
  by better-auth's own origin check. Clients without the cookie (mobile,
  bearer only) are not affected.
- Rate limits (in memory, one counter per instance): sign-in, sign-up and
  password reset 10/min per address; invitations (`shareSpace`, admin and
  organisation invites) 30/h per user; uploads 30/min per user; `lookupCode`
  60/min per user; CSV exports 20/min per user;
  previews of a CSV import 20/min per user; connecting the app
  10/min (per user for the code, per address for the exchange); the public invitation lookup 20/min per
  address. Over the limit: 429 `RATE_LIMIT`. Several instances need a
  shared store (Redis) for `@fastify/rate-limit`.
- One GraphQL request may ask for at most four of the fields that read a whole
  space (`stock`, `changes`, `countSession` and the like), else `VALIDATION` /
  `TOO_MANY`: under aliases a small request could otherwise stop the server for
  seconds.
- Chat clients ([chat.md](chat.md)): WireStock is an OAuth authorization server
  for `/mcp` only. Authorization code with PKCE, public clients that identify
  themselves with a metadata document (no dynamic registration), redirects only
  to the client's own host, loopback or an app's own scheme, and a question to
  the person every time. Tokens are random, stored as SHA-256 hashes, bound to
  `<PUBLIC_URL>/mcp` and looked up on every call: 15 minutes for access, 30 days
  for a refresh token that changes with each use. Repeating a refresh within 30
  seconds gives the same answer again, which is kept encrypted for that; using
  an old token later ends the client's access. They open nothing but `/mcp`. The server fetches metadata
  documents only over HTTPS from public addresses and only for signed-in people
  or for a client one of them was asked about.
  Errors before the question are shown on WireStock's own page, never by a
  redirect to the client. Limits: 120 calls/min per user and client, 64 KiB per
  call, 10 questions/min per user, 600/min per address for unknown callers.
- Writing from a chat is a right of its own (`stock:write`), off until the
  person ticks it or switches it on in the web app's settings; an app session or
  the client itself cannot. The stored permission decides on every call, not
  what the token was once given, and it is read again once the body of the
  request has arrived, so taking it back works for issued tokens at once. The
  tools use the policies and services of the web app. They need a key for each
  change, so a repeated call books once. The limit is 30 calls/min per user over
  all clients, refused ones included. Names and notes reach the client as data,
  never inside the sentences of WireStock, and prices not at all. WireStock can
  only ask a client to check with the person before it books; it cannot see
  whether that happens.
- Production (`NODE_ENV=production`): no GraphiQL, no introspection for
  anonymous requests, security headers (helmet) with a CSP that allows
  `'wasm-unsafe-eval'` for the barcode scanner.

## `npm audit --omit=dev` (2026-12-17)

No finding has a fix without a breaking change; `npm audit fix` changes
nothing. The remaining findings:

| Package                                                 | Severity | Path                                                                                                | Why it stays                                                                                                                                                                                     |
| ------------------------------------------------------- | -------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `effect` ≤ 3.22.0 (ReDoS in `Schema.TemplateLiteral`)   | high     | `prisma` → `@prisma/config` (pins `effect@3.20.0`)                                                  | Only parses our own `prisma.config.ts` when the Prisma CLI starts; no request data reaches it. The suggested fix downgrades Prisma to 6.12. Goes away with a Prisma release that bumps `effect`. |
| `css-what` ≤ 8.0.0 (selector injection, stack overflow) | moderate | `react-native-svg` → `css-select` (mobile app, also via WireLayer native and `lucide-react-native`) | Parses the CSS of the SVGs bundled with the app, never user input. `css-select` has no release with a fixed `css-what` yet.                                                                      |
| `minimatch` 7.0.0–11.0.7 (globparts DoS, `escape()`)    | moderate | `expo` → `@expo/fingerprint`                                                                        | Build tooling of the mobile app with our own patterns; the fix offered downgrades Expo to 52.                                                                                                    |
