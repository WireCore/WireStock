# Mobile app

## Connect the app

The app signs in through the web app with a custom-scheme deep link and PKCE
(S256), after WireVault's desktop connect.

1. The app makes a verifier (32 random bytes, base64url), its challenge
   (base64url SHA-256, 43 characters) and a random `state`, and opens
   `<server>/connect-mobile?challenge=…&state=…&redirect=…` in the system
   browser (`WebBrowser.openAuthSessionAsync`).
2. The web page (`apps/web/src/views/ConnectMobileView.vue`) needs a signed-in
   user; signed out it goes to the login and comes back. On "App verbinden"
   it sends `POST /api/v1/mobile/codes` `{ challenge, state, redirect }`
   (cookie, same origin) and gets `{ redirectTo }` = `redirect?code=…&state=…`,
   which it opens.
3. The app checks `state` and sends `POST /api/v1/mobile/token`
   `{ code, verifier, label }` without cookies. The answer `{ token }` is the
   signed bearer token (`Authorization: Bearer …`), kept in
   `expo-secure-store`.

Rules (`apps/server/src/services/MobileSessionService.ts`):

- `challenge` is exactly 43 base64url characters, `state` 1 to 128
  characters, `label` at most 64; otherwise 400 `VALIDATION`.
- `redirect` must be `wirestock://connect`; Expo Go's
  `exp://<host>[:port]/--/connect` only with `ALLOW_EXPO_REDIRECT=1`
  (development). Otherwise 400 `VALIDATION`/`REDIRECT`.
- A code is 32 random bytes, valid 60 s, single use; only its SHA-256 is
  stored (`MobileConnectCode`). Any exchange removes it, so a wrong verifier
  burns it. Unknown, expired, used and wrong all answer 400
  `VALIDATION`/`CODE`.
- The token is a better-auth session with `clientKind = 'mobile'` and the
  device label. At most 10 app sessions per account: the eleventh ends the
  oldest; web sessions do not count.
- An app session cannot request codes (403): a stolen app token cannot mint
  further ones.
- `POST /api/v1/mobile/token` is rate limited per address (10 per minute),
  `POST /api/v1/mobile/codes` per user.

Covered by `apps/server/test/mobile-connect.test.ts`.

Residual risks and limits:

- Custom-scheme interception: another app on the phone that registers
  `wirestock://` could receive the code after the user confirmed "App
  verbinden". PKCE stops it from exchanging the code without the verifier, but
  the user would see no connected app. Verified App Links / Universal Links
  come in Release 1c.
- App sessions expire after 7 days without use (better-auth's default
  session lifetime; each use extends it, at most once a day). The app then has
  to connect again.

## Connected devices

`GET /api/v1/sessions` lists the user's own live sessions (`id`, `kind`
`web`/`mobile`, `label`: device name or browser, `createdAt`, `lastUsedAt`,
`current`), never their tokens. `DELETE /api/v1/sessions/:id` ends one of
them; another user's session answers 404 `NOT_FOUND`. The web settings show
them under "Verbundene Geräte" (`apps/web/src/components/settings/Sessions.vue`);
the current session has no sign-out button there.

## Server address

For now the app uses `EXPO_PUBLIC_SERVER_URL` (the server choice comes in
Release 1c); without it the connect screen shows an error.

## Hand check on a phone or emulator

The server must be reachable from the phone (LAN IP, port 8090 is published;
set `REACT_NATIVE_PACKAGER_HOSTNAME` as in `docs/spikes/phase0.md`; these
commands are not verified yet). In
development the web app runs on Vite (8094) and proxies `/api`, so the app
points at it:

```bash
docker compose exec -e ALLOW_EXPO_REDIRECT=1 -e PUBLIC_URL=http://<PC LAN IP>:8094 wirestock_dev sh -c 'cd /workspace/apps/server && npm run dev'
docker compose exec wirestock_dev sh -c 'cd /workspace && npm run dev -w @wirestock/web'
docker compose exec -e REACT_NATIVE_PACKAGER_HOSTNAME=<PC LAN IP> -e EXPO_PUBLIC_SERVER_URL=http://<PC LAN IP>:8094 wirestock_dev sh -c 'cd /workspace && npm run start -w @wirestock/mobile -- --lan'
```

Open the app in Expo Go, tap "Verbinden" twice, sign in in the browser if
asked, tap "App verbinden". Expected: back in the app, "Verbunden"; the device
appears in the web settings under "Verbundene Geräte".

Android emulator on the Windows host (WSL): use `localhost` instead of the LAN
IP and forward the ports with the Windows `adb.exe`:
`adb.exe reverse tcp:8094 tcp:8094` and the same for 8095 and 8090. Expo Go
for SDK 58 is the `androidClientUrl` of `https://api.expo.dev/v2/versions/latest`.

Result 2026-12-22 (emulator, Android 16, Expo Go 58.0.7): connected; Chrome
returns to the app on its own, the device is listed as a mobile session. Expo
Go 58 reports a bare execution environment, so `Linking.createURL` gave
`wirestock://connect` there; `connect.tsx` now builds the `exp://` URL itself
when `isRunningInExpoGo()`. A real phone and an installed build
(`wirestock://`) are still unchecked.
