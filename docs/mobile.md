# Mobile app

## Connect the app

The app signs in through the web app with a custom-scheme deep link and PKCE
(S256), after WireVault's desktop connect.

1. The app makes a verifier (32 random bytes, base64url), its challenge
   (base64url SHA-256, 43 characters) and a random `state`, and opens
   `<server>/connect-mobile?challenge=…&state=…&redirect=…` in the system
   browser (`WebBrowser.openAuthSessionAsync`).
2. The web page (`apps/web/src/views/ConnectMobileView.vue`) needs a signed-in
   user; signed out it goes to the login and comes back. In WireCloud mode
   the login page goes straight on to WireCloud, once per link and browser tab
   (`apps/web/src/lib/connectSignIn.ts`), so Back or a lost cookie shows the
   button instead of a loop. The "App verbinden" click stays: another app on
   the phone that registers `wirestock://` could open the same link. On
   "App verbinden" it sends `POST /api/v1/mobile/codes` `{ challenge, state, redirect }`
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
  are an open item until the app's domain is fixed (see "Links into the
  app").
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

The app uses the server chosen in its settings (kept in the `expo-sqlite`
kv-store), else `EXPO_PUBLIC_SERVER_URL` of the build; without either the
connect screen asks for one. The settings accept `https://` addresses;
`http://` only for `localhost` and private IPv4 addresses (127/8, 10/8,
172.16/12, 192.168/16) in development builds. Changing the server signs the
app out at the old one. `EXPO_PUBLIC_SERVER_URL` is not validated: a release
build must set an `https://` address.

`GET /api/v1/instance` carries `apiVersion` (now 1) and `apiRevision` (now
4). The app knows the highest version it speaks (`API_VERSION` in
`apps/mobile/src/lib/config.ts`) and shows "Bitte aktualisiere die App" when
the server answers a higher one. It also needs at least `MIN_API_REVISION`
(4: batches, devices, custom fields and projects, server 0.4.0) and shows "Der Server ist zu
alt" below that; a server without `apiRevision` (0.2.1 and older) counts as 1.
From either notice only the settings (other server, sign-out) stay
reachable. Bookings are sent and copies loaded only after the server answered
once in this run of the app and is new enough (asked every 30 s until then), so
waiting bookings survive an app update that comes before the server's.

## Signed in

- Every request sends `Authorization: Bearer <token>` and
  `credentials: 'omit'` (the server's origin guard only exempts bearer
  requests without a session cookie). The token stays in `expo-secure-store`;
  it is never logged, cached or persisted elsewhere.
- `A-AUTH` (e.g. the device was signed out under "Verbundene Geräte")
  forgets the token and the cached data; the app shows the connect screen.
- Sign-out in the settings ends the app's own session on the server
  (`GET /api/v1/sessions` → `DELETE /api/v1/sessions/:id` of the `current`
  one; best effort, also offline) and then forgets the token and the cache.
- The React Query cache of selected queries (`me`, spaces, shopping list,
  settings) is kept in the kv-store for 7 days; its buster is the account
  id plus `API_VERSION`, so another account never sees it. The persisted cache
  (including name and e-mail from `me`) lives unencrypted in the app's
  kv-store for up to 7 days; sign-out removes it, and a write still pending
  from the throttle is dropped.
- Sign-out, another account and another server also delete the offline copy with
  its thumbnails (see "Offline copy").
- Sign-out waits at most 5 s for the server, then signs out locally anyway.
- The language follows the account (`me.locale`), else the device; German
  otherwise.
- Hermes has no Web Crypto: the root layout fills `crypto.getRandomValues`
  from `expo-crypto` for `newMovementId` (`@wirestock/client`).

## Screens and navigation

- "Bereiche" lists the spaces (own and shared, with the context switch
  Persönlich / organisation). Inside a space the header shows the space and
  the current place; tapping it opens the picker sheet "Bereich und Ort" to
  switch the space or filter the stock by a location.
- The app opens the last space again (`src/lib/lostSpace.ts`). When the
  server says that this space is gone, it is forgotten and another one opens with a note, or
  the empty list; offline it stays. What waits for it is in the settings.
- A bottom bar with "Bestand", "Scannen" (the accent-coloured centre action,
  opens the full-screen scanner) and "Einkauf" sits under the stock and the
  shopping list. Scan, new product and the product page have no bar. The fourth item
  "Mehr" shows once a module of the space has a page in the app: the list is `MORE` in
  `src/lib/more.ts`, the only place a module's page is named. A private space with the
  stock count alone has no "Mehr"; its open counts are a button on the stock page.
- The modules of a space come from `useSpace`: the newer of the server's answer and the
  offline copy wins (`activeModules`). A module that goes off hides its pages with the
  next sync and leaves waiting bookings alone. Every page of a module is wrapped in
  `ModulePage` (`src/components/nav/ModulePage.tsx`): an open one says that the module
  is off and leads back to the stock. While one of its sheets (`components/ui/Sheet.tsx`)
  is open it waits until that is saved or closed, so nothing typed is lost.
- The best-before date of a row is its own, else the one of its batch: `expiryOf` in
  `src/lib/stock.ts`, as on the server. `expiresOn` alone is only the key of the row
  for bookings and counts.
- The stock is split into "Läuft bald ab" (expired and due within the
  account's `expiryDays`, default 3) and "Weiterer Bestand"; a space without
  the expiry module shows one list without best-before badges. Negative stock
  shows "Bestand prüfen". Empty, no-match and offline-never-loaded states have
  their own texts.
- Bookings (Zugang, Verbrauch, Umlagern, „Ist leer“) and the check-off of a
  shopping item open as bottom sheets; the best-before date is picked in a
  calendar sheet with "Übernehmen" and "Kein Datum".
- A free-text shopping item can carry a unit (Stück, Packung, kg, g, l, ml,
  m; "Keine Einheit" by default); the list shows "Mandarinen 1,5 kg".
- Light and dark mode follow the device; every screen background is themed.

## Offline copy

The app keeps a copy of whole spaces in its own SQLite database
(`src/lib/copy.ts`): products with codes, units and custom fields, locations,
stock with batches and serial numbers, the settings of the products, the definitions of the
custom fields, the projects that are not closed, the devices that are out and the
active modules. There are no prices in it, nor in the cache or the queue
(`noPrices.test.ts`). Opening a space keeps it; the page "Offline-Kopie" in
the settings adds others and removes them. A space removed there stays away
until it is switched on again.

- **Reading.** Once a space arrived completely, the app reads stock, places,
  products and codes from the copy, also online. Until then it asks the server.
  The shown stock (`src/lib/shownStock.ts`) is the copy plus the bookings that
  still wait; those in „Prüfen“ do not count. The search covers the same fields
  as the server's and ignores case and accents.
- **Sync** (`src/lib/copySync.ts`) through `changes(spaceId, since, movements:
false)`: at the start, when the app comes to the foreground, when the network
  is back, after sending the queue, when a space opens, with "Jetzt abgleichen"
  and every 5 minutes while the app is open. The rows of a page and its cursor
  are written in one transaction. Once a week, and when the server answers
  `reload`, a space is loaded from the start and swapped in one step.
- **Never counted twice.** Every sync sends the queue first. While a booking of the
  space was sent without a clear answer, no page is stored, as it could contain
  that booking; after 24 hours without an answer the sync goes on.
- **Lost access.** `NOT_FOUND` and `A-FORBIDDEN` for a space delete its copy at
  once; no network, `RATE_LIMIT`, server errors and `WC-SUS` never do.
- **Pictures** (`src/lib/thumbs.ts`): the thumbnails of the kept spaces, up to
  100 MB; over that the oldest go. The image component itself only caches what
  was on screen.
- **Backups.** The copy is not encrypted. Android backs up nothing of the app
  (`allowBackup: false`); on iOS the copy lies in the caches directory, which
  iCloud leaves out and which the system may empty: then it loads again.
- **Changing the tables** means raising `VERSION` in `copy.ts`: a copy of another
  version is dropped and loaded again.

## Bookings and the offline queue

- Every booking (Zugang, Verbrauch, Umlagern, „Ist leer“) gets a movement id
  when its sheet opens and goes into a queue in the kv-store
  (`src/lib/queue.ts`), bound to the account, the server and the space. The
  shown stock has it at once; the rows of the server's answer replace it in the
  step that removes the entry, so the amount does not jump.
- Shopping list changes (add an item, check one off, optionally with
  „Einbuchen“) go through the same queue with a client id; the list shows them
  at once, and after sending the list and the stock are loaded again.
- The queue is sent one entry at a time, in order (the server gives a booking
  5 s), after every booking, when the network comes back, when the app comes
  to the foreground and when the account signs in. A request without answer
  for 20 s, no network, `RATE_LIMIT` or a server error keeps the entry and
  stops; it is sent again with the same id (the server books it once) after
  5 s, 15 s, 60 s, then every 5 min.
- `VALIDATION`, `NOT_FOUND`, `A-FORBIDDEN`, `WC-SUS`, `WC-LIM` and `CONFLICT` (for
  edits see "Editing products"),
  and the fifth server error (`INTERNAL`, also a proxy's 5xx page) move the
  entry to „Prüfen“ on the space and product screens with the reason: send
  again (same id) or discard. The entries after it are still sent. No network,
  timeouts and `RATE_LIMIT` never move an entry there.
- The sheet fixes the movement id when it opens; a second submit of the same
  booking is ignored. The booking time (`occurredAt`) is the moment of
  confirming and is stored with the entry. `sentAt` is the phone's clock at each
  attempt, so the server can correct a wrong one. The receipt of a check-off
  carries both too, and its answer brings the changed rows.
- A refused token (`A-AUTH`) keeps the entries; only the account that queued them
  sends them, on the same server. Sign-out and a server change keep them too,
  but hide them: online the app sends the queue first, and if entries are
  still unsent (pending or „Prüfen“) it asks before signing out or changing
  the server ("Noch nicht gesendet: N").
- A stored queue that cannot be read counts as empty and is replaced.

- A batch or project the server refuses (`LOT_DATE`, `NOT_TRACKED`, `MODULE_OFF`,
  `PROJECT_CLOSED`, `PROJECT_GONE`, `NOT_ON_PROJECT`) has its own text and ways on in
  `src/lib/refusals.ts`: send without it, take the date of the batch, or change it. A
  refused return can only be stored without the project, as a receipt.
  The entry keeps its id, time and amount (`retryAs`).

## Batches

- With the module "batches" a product tracked by batch asks for batch and best-before
  date in the receive sheet, the scan mode and the check-off (`useLot` and `LotFields`).
  A known batch brings its date; another one is explained before sending where the
  copy knows the batch. Without a batch the amount is marked for review. A new batch
  has a placeholder id (`pending-…`, `waitingLotId`) until its receipt was answered; a
  booking never names it. Codes are compared as the server does (`foldCode`): no case,
  but accents.
- Using shows "Wird entnommen aus" (`forecast` in `src/lib/booking.ts`): the shown stock
  in the order of the server, worked out anew with every amount. It is a forecast, the
  server's answer counts. The booking names no row for "Älteste zuerst", else the batch
  (`lotId`) or the row. A tapped row that would not go first is the choice
  (`firstTake` in `src/lib/lots.ts`). A chosen batch is never replaced: gone it has to
  be chosen again, too little is said.
- Batches and projects are chosen in `components/ui/Picker.tsx`: a tall sheet with the
  search at its top, so that the first choices are above the keyboard. A new batch that
  was typed counts as well when the sheet is closed.
- In the scan mode a line with a batch takes no further scans; the next pack starts a
  line of its own.
- Managers can switch on the tracking by batch for a new product. For an existing one
  this is done in the web.

## Devices with serial numbers

- A device is found by its number in the copy (`findDevice` in `src/lib/devices.ts`),
  else on the server; the code of a product comes first. Its page (`/device`) shows the
  copy with what waits (`deviceOf`). Only the server knows who had it last and whether
  it is in another space, which the page adds while there is a network.
- Receiving asks for one number for each piece (`useSerials`, `SerialFields`). Numbers
  twice on the list, in stock or handed out are named before sending, as the server
  takes all or none. "Ohne Seriennummer einlagern" books an amount that is marked for
  review. In the scan mode a line waits until each of its pieces has a number.
- A field that takes one entry after the other uses `useEntry` (`src/lib/entry.ts`), as a
  hand scanner is faster than the app: what was entered stays in the field and is cut
  off from the texts that follow, and the field is emptied once nothing came for 300 ms.
  Nothing else may write into such a field.
- One scan is one number, only typed or pasted text is split. Typed ones are refused
  only for a code of the article itself (`typedSerials`). The field is emptied also when
  the number was refused, as a hand scanner types the next one right behind it. A number
  refused because of the copy starts a sync.
- The camera for a sheet is a view of its own over the whole screen (`ScanView`):
  Android draws the preview beyond a frame inside of a sheet. There is one camera at a
  time, so the page below takes its own away meanwhile.
- A sheet with `unsaved` asks before back, X or a tap outside closes it.
- A device that waits for its receipt has the id `pending-<product>/<number>`
  (`waitingLotId`), as two products can have the same number.
- After the answer to a return the queue asks for the device in the same step
  (`deviceNow`), so the copy has it where the server put it. Without an answer to that
  the return stays in the queue and is sent again, which books it once.
- Using and moving name the devices (`lotIds`, at most 200), which are ticked
  (`useDevicePick`). Ticks go by the number, so they stay when a receipt that waited is
  sent and the device gets its own id. The queue puts that id in before it sends, and
  holds back a booking whose device the server does not know.
- Counting ticks what is there (`DeviceCountSheet`); nothing is ticked before except the
  device that was scanned. Those not ticked are named before they count as missing. One
  that is handed out cannot be counted, one that lies elsewhere can be moved here.
  Scanning in the sheet adds up. Ticked ones that left the place meanwhile are named and
  need another press (`lostTicks`), and 0 is never saved without a question.
- A hand-out has the id of its assignment, so a return can wait behind it. Sending a
  refused hand-out again takes its return along, behind it (`retryAs`). A free name
  that is also the name of a member is asked about, never changed by itself. The
  members are kept on the phone once they were loaded.
- The copy never takes an older state of an assignment: a page of `changes` that was
  asked for before a return does not bring the device back (`updatedAt`).
- With the module "assignments" off, "Ausgabe" stays while something is out: it can
  come back, nothing new goes out.

## Orders and goods receipts

- "Mehr" lists the orders that are on their way (`src/lib/orders.ts`): "Als Nächstes"
  has the overdue ones and those of the next day something is expected, "Später" the
  others, those without a date last. They come from the server and are not kept. Orders
  are made, and leftovers closed, in the web.
- With the module "orders" off the entry stays while the space has open orders or a
  receipt is started, as the goods come all the same.
- The receipt (`/receipt`, `src/lib/receipts.ts`) books all lines or none and never goes
  into the queue. The open amounts are filled in; 0 or an empty field did not come.
- The amounts a person saw when the page opened stay until they change them. A line that
  is open again meanwhile is added without an amount.
- What was entered is on the phone from the first change on, per account, until it is
  booked or discarded. Leaving the page asks nothing, signing out does. The serial
  numbers of an open line sheet are kept as they come; closing it without "Übernehmen"
  puts the old ones back.
- The id of a receipt is made when the form opens and stays over retries and a restart.
  The request is stored before it goes out. Without an answer the page says that it is
  not certain, and the same request is sent again, which books it once. If the order
  lists the receipt meanwhile, the page says it is booked. A form that was changed after
  it was sent keeps the id: the server then says that the first one is booked. After two
  different ones without an answer the page says that it does not know which it is.
  Only a refusal with the code `VALIDATION` and a reason proves that nothing was booked.
- When somebody else booked meanwhile, the page names what is open now and needs another
  press. More than is open needs a button of its own that names the amounts.
- A scan leads to the line and changes no amount, as in the web. On the list it opens the
  order that waits for the article, or shows those that do.
- A refusal of a line is shown at the line, with what helps in its sheet.
- A line takes one batch and one date. A delivery in two batches is two receipts.

## Projects

- "Mehr" lists the projects (`src/lib/projects.ts`), planned and running ones from the
  copy. What is on a project comes from the server and is not kept (`useMaterial`,
  `useParts`): the page says so offline, and only withdrawing works then.
- A withdrawal carries `projectId`, a return also `takenFromSpaceId` and exactly the
  batch and dates it was taken with (`returnOf`). The server decides by `occurredAt`
  whether a project that was closed meanwhile still takes it.
- The last project is kept per account and space and offered by a button
  (`lastProject`).

## Units, opened packs and "Fast leer"

- **Units.** With the module "units" the sheets offer the units of the product. A
  booking carries `unitId`, the quantity in that unit and `unitFactor` as it was
  shown; the server books with that factor even if the unit changed or went
  meanwhile, and the shown stock counts the same way. The code of a pack opens
  the product page with its unit (`unitId` in the route), which names the pack
  and starts the booking sheets with it; "Geöffnet" starts in the base unit. A code looked up online brings its product into
  the copy.
- **Default place.** With the module "minStock" a receipt, also one of a check-off,
  starts with the product's `defaultLocationId`.
- **Opened packs** (module "expiry"): "Geöffnet" books `open` with the row, the day
  and the new date, which is never later than the row's. The latest day is today
  in the space's time zone. In the shown stock (`applyBookings` in
  `src/lib/booking.ts`) rows match by product, place, date and `openedOn`, also
  the named row of a booking once it is used up and not listed any more, and
  what an unopened row lacks comes from the opened ones, as on the server. A row
  that only a waiting booking made has no actions until it was sent.
- **"Fast leer"** goes through the queue (`markAlmostEmpty`). The server picks the id
  of the line, so the app asks for the open lines right before it sends the mark:
  only a line that was not there before is removed by "Rückgängig" (8 seconds,
  `undoMark` in `queue.ts`). A mark that never left the phone is dropped; one
  that may have arrived is sent again and its line then removed. Right before a
  removal the app asks for the open lines again: a line that was edited since
  (`source`, `revision`) stays, and an undo that waited longer than 10 minutes
  is dropped. Until the mark is sent the shopping list shows it without a
  check-off; a line whose removal waits is left out.
- **"Neuer Ort"** (managers, writable space) is online only and not in the queue: the
  server has no id that makes a repeated request harmless.

## Labels and moving containers

- The scanner and its code entry take the same: a code, or the link of a printed
  label (`<server>/q/l/<code>` for a location, `/q/p/<code>` for a product;
  `readScan` in `src/lib/labels.ts`). The origin has to be the one the app is
  connected to and the path has to match exactly. A label of another origin is
  named as such; it and any other link or text is never requested or opened, and
  never becomes the code of a new product. A text that the copy knows as the code
  of a product still opens it. The rule for texts is for QR codes only: a
  one-dimensional barcode is always a code, and typed text with spaces is one too.
  The entry is emptied after a hit and keeps its text after a miss.
- Labels carry `PUBLIC_URL` of the server. An app connected to the same server
  under another address (e.g. its LAN IP) takes them for labels of another server.
- The codes of the labels are part of the offline copy (`labelCode`), so labels
  open without a network. Making a code changes `updatedAt` of the row, not its
  `revision`: the phones load that row once more. One the copies do not know is
  asked for with `labelTarget`; offline the app says so instead of "unknown".
- A location opens a sheet with its path, stock, "Bestand öffnen", "Einlagern hier"
  and, for a movable one, "umziehen". One in another space switches the scanner to
  that space and says so. A product that the open space does not have offers the
  spaces that do.
- **Moving a container**: after "umziehen" the next label is the target. The app
  asks the server where both are now (`resolveLabel` with `fresh`). It refuses only
  the container itself and another space (`moveProblem` in `src/lib/places.ts`);
  the rest is up to the server, whose refusal is shown in words. Members and
  managers, online only; the movement id belongs to the confirmation, so trying
  again after a missing answer moves once.

## Scan mode

- "Scan-Modus" on the scan page, or "Einlagern hier" on a location: one place, then
  one scan after the other (`src/lib/scanList.ts`). The same code again adds one, the
  code of a pack one pack, in a line of its own. Tapping a line changes amount,
  unit and date or removes it.
- `codeGuard` counts a code once while the camera sees it, and again after it was
  out of the picture for 1.5 s. A counted scan vibrates once and shows its name and
  amount, a refused one vibrates twice.
- An unknown code becomes a line that needs a name (with the suggestion of the
  product database); as long as one has none, nothing is booked. Offline only codes
  and labels of the copy count, others are left out with a message.
- When the list opens and before booking, every line is compared with its product
  in the copy, else on the server (`checkLines`). Names and packs are taken over, a
  merged product becomes the kept one. A line whose unit changed or whose product
  was deleted is marked and stops the booking until it was corrected or removed.
- "Buchen" puts a receipt per line into the queue in one write, all or none, each
  with the id the line got when it was scanned. The list is empty after that, so a
  second press books nothing. The booked lines are kept beside the list until they
  are in the queue, so an app killed in between finishes them on its next start.
- The list is kept in the kv-store per space, for one account on one server
  (`scanKey`). It survives closing the app and an expired session; leaving with
  lines asks whether to keep or discard them. Signing out by hand and changing the
  server delete it, the settings ask before. Another account never sees it.

## Stock counts

- With the module "Inventur" the stock page leads to the open counts of the space
  ("Offene Inventuren") while there are any. Starting, closing and booking them
  stays in the web app. Members and managers of a writable space count and hand in,
  viewers only look.
- The open counts belong to the offline copy: every sync loads them after the
  changes (`src/lib/countData.ts`), the pages again every 30 s while open. If only
  the counts do not load, the stock is up to date all the same. Only counted lines
  are asked for (`lines(countedOnly: true)`) and stored. The open ones are what the shown stock, with the
  waiting bookings, has at the places of the count (`shownCount` in
  `src/lib/counts.ts`).
- The next product is scanned (code, pack code or label) or tapped. The label of a
  location makes it the place of what follows. A product that is not on the list is
  found by its code or the search and counted at a location of the count, an
  unknown code can be created first (online). The list does not tell what is
  expected before a line was counted. The location is preset only where it is clear
  (`presetPlace`), otherwise saving asks for it. The answer of a scan that comes
  while a sheet is open is dropped.
- An amount goes in as a sum or, with several dates or opened packs, row by row, in
  a unit of the product. 0 is a count, an empty field is none. "Anderes MHD" adds a
  row for a date that is not in stock.
- Batches are counted one by one, without a sum: the unopened goods of a batch as one
  amount (`unopenedOfLot`), opened packs and goods without a batch by their exact row.
  A batch that is not in stock there can be added if it is known. Batches left out are
  named before saving and stay as they are (`countsByLot`, `rowsToCount`). What was
  typed for a batch that only waits goes on under its own id once the copy has it
  (`withKnownLots`), and the rows keep their order (`inPlace`).
- A recount starts with empty fields; the earlier amount is only a hint, since
  stock may have been booked in between. Row by row every row counted before is
  needed again, as the new count replaces the whole old one; rows nobody counted
  may stay empty (`typedRows`).
- A count goes into the queue (`countLine`) with its id, `countedAt` stored once and
  `sentAt` new per attempt, and with the line as it makes it: the amount expected is
  the stock at that moment, so later bookings do not change it. It changes no stock
  and does not hold up the sync. The server's line replaces it with the answer.
- When several people count a line, the latest count is the valid one; the one
  before stays visible.
- "Zählung abschließen" names the differences and the lines nobody counted. "Zur
  Prüfung geben" (`submitCount`) sends the waiting counts first and works only
  online. While a count of this session waits or is in „Prüfen“, it is not handed
  in.
- A count the server refuses for good (count closed, cancelled or handed in before,
  location not part of it, product merged, deleted or not visible, the stock of a batch
  changed) goes to „Prüfen“
  with what happened to the amount. Only one that came after the hand-in can be sent again,
  for when a manager reopens the count.

## Editing products

- The pencil on the product page shows for managers of a writable space, whom the
  server lets change the product and its setting in the space. The page has name,
  category, shelf life, days after opening (module for best-before dates) and
  minimum stock (module "Mindestbestand").
- An edit goes into the queue with the changed fields, their values before and the
  revision it is based on (`src/lib/productEdit.ts`, `enqueueEdit` in
  `queue.ts`). The product and its setting are two entries, as each has a
  revision of its own. Another edit of the same product joins the one that
  waits; one made while a request is on its way becomes the next entry and goes
  out with the revision of the answer. The app shows the new values at once.
- `CONFLICT` brings the product as the server has it, and every field is compared:
  changed only here is sent again, the same on both sides is done (also an edit
  whose answer got lost), changed differently on both sides goes to „Prüfen“.
  There "Abgleichen" opens a page with both values per field; nothing is chosen in
  advance. Until the decision the server's value shows.
- Custom fields (`src/lib/customFields.ts`) are fields of their own here
  (`custom:<id>`): only the changed ones are sent, so the server keeps all others, also
  those the category hides. `FIELD_GONE` and `FIELD_VALUE` name the field in „Prüfen“,
  where the rest can be sent without it; a conflict about a deleted field is no
  question either. A number is read as the app shows it: "12.500" is 12500 in German
  and 12.5 in English. Where that is not clear, the field says so. A text has up to
  six lines on the screen; like in the web, line breaks cannot be typed.
- Who changed a field and when comes from `productChanges`, which follows the rules
  of the change log for names. Without a network or an entry the page says "Auf
  dem Server".
- For a deleted or merged product, or without the rights, the edit stays in
  „Prüfen“ with its values and the reason; after a merge a button opens the kept
  product.
- An edit without an answer does not hold up the sync as a booking does: it sets a
  value, so nothing can count twice.
- An open conflict follows the server: later answers and syncs bring its values up
  to date, and a field that was sent anew or is the same by now is no longer asked.
- Before a minimum is sent the app asks for the product's base unit. If it is not
  the one the minimum was entered in, the entry goes to „Prüfen“.
- Entries of a space that is no longer listed (e.g. after losing access) show in the
  settings, where they can be discarded.

## Best-before reminders

- Local notifications on the device, no push: at most one per day at 08:00
  for the next 7 days, listing what is expired or expires within the
  account's `expiryDays` of that day.
- Only spaces with the expiry module where the account is member or manager
  count.
- The app asks once after sign-in (with an explanation); "Bald ablaufende
  Artikel" under Einstellungen > Benachrichtigungen switches them on or off. Sign-out cancels
  them. They are planned from the offline copy, for spaces without one from
  the server, again when the app starts or comes to the foreground and after
  bookings and syncs.
- A reminder also shows while the app is open (notification handler in the
  root layout).

## Messages from the server

Off until somebody sets it up: the server needs `EXPO_PUSH=on` (see
[self-hosting.md](self-hosting.md)), the app a build with an Expo project. Until
then Einstellungen > Benachrichtigungen says that this server does not send
notifications, and the app asks Expo for nothing. Expo Go never receives them.

- "Nachrichten auf diesem Gerät" belongs to the device. Switching it on asks for the
  permission and registers the device; it shows on only when that worked. Switching
  it off removes the token of this session on the server (`unregisterPushToken`);
  other devices stay as they are.
- "Einkaufsliste geändert" and "Mindestbestand unterschritten" belong to the account
  and apply to all its devices, also while this device is switched off.
- The device registers again at every start, after signing in with the same account
  and when the token changes. What failed is tried again when the network is back or
  the app comes to the foreground. None of this asks for the permission.
- A device remembers one account and server. On a shared phone the switch is off
  again for the first person once a second one has switched it on.
- Signing out ends the session on the server and the push token with it. When the
  server cannot be reached, the app signs out all the same and invalidates the
  token on the phone; if that fails too, it tries again later, until somebody
  registers the phone again.
- Changing the server signs out at the old one first. If the old one cannot be
  reached, it keeps the token until the session ends (7 days without use). Expo
  may give the phone the same token again, so after switching messages on at the
  new server, neutral messages of the old one can still arrive.
- While the app is open, it shows a server message only when the signed-in account
  has them switched on here. When another account switches them on, all messages
  except the reminders leave the tray.
- A message carries only its kind and the id of a space. A tap opens the shopping
  list or "Unter Mindestbestand" of that space, after the server confirmed that the
  person may see it; offline only a space the phone knows. A tap counts once. While
  signed out it waits for the sign-in. A message for another account or server, an unknown space
  or lost access lead to the start page; anything else in a message is ignored.
- Android has two channels, "Mindesthaltbarkeit" (`expiry`) for the reminders and
  "Nachrichten vom Server" for these messages, named in the language of the app. The
  server names no channel, so the second one has the id that `expo-notifications`
  falls back to (`SERVER_CHANNEL` in `src/lib/reminders.ts`; also `defaultChannel`
  in `app.json`; a test compares it with the library). It makes no sound, as on
  iPhones.

### What has to be created

No key and no `google-services.json` belongs in this repository (`.gitignore` has
it). A fork needs its
own of everything.

1. **Expo project**: `npx eas-cli init` (see "Steps (once)") writes
   `extra.eas.projectId` into `app.json`. The id is not secret, but it ties a build to
   that project.
2. **Firebase project** (Android) with an Android app `net.wirecore.wirestock`:
    - Its `google-services.json` goes to the Expo project: on expo.dev under Project
      settings > Environment variables, as the secret file variable
      `GOOGLE_SERVICES_JSON`, for each environment that is built. The build finds
      it through `android.googleServicesFile`; for that add an `app.config.js` next to
      `app.json`:

    ```js
    module.exports = ({ config }) => ({
    	...config,
    	android: {
    		...config.android,
    		googleServicesFile: process.env.GOOGLE_SERVICES_JSON,
    	},
    });
    ```

    - The FCM V1 key (Firebase > Project settings > Service accounts > Generate new
      private key) is a real secret: upload it with `npx eas-cli credentials` (Android >
      production > Google Service Account > Push Notifications (FCM V1)), then delete
      the local file.

3. **Apple key** (iPhone): a paid Apple Developer account; `npx eas-cli credentials`
   (iOS > Push Notifications) creates the APNs key and stores it at Expo.
4. Build again; the files are part of the build, not of an update.

Without the project id the app shows no switches. With it but without
`google-services.json`, switching on fails with a notice and everything else works.

In development the page has two "test" buttons: ten seconds later a local message
with the same data as the server's appears for the last opened space. The
notification permission must be there, so switch the best-before reminder on first.

## Hand check on a phone or emulator

The server must be reachable from the phone (LAN IP, port 8090 is published;
start Metro with `REACT_NATIVE_PACKAGER_HOSTNAME=<PC LAN IP>` and `--lan`; verified
on the emulator with `localhost`, see below). In
development the web app runs on Vite (8094) and proxies `/api`, so the app
points at it:

```bash
docker compose exec -e ALLOW_EXPO_REDIRECT=1 -e PUBLIC_URL=http://<PC LAN IP>:8094 wirestock_dev sh -c 'cd /workspace/apps/server && npm run dev'
docker compose exec wirestock_dev sh -c 'cd /workspace && npm run dev -w @wirestock/web'
docker compose exec -e REACT_NATIVE_PACKAGER_HOSTNAME=<PC LAN IP> -e EXPO_PUBLIC_SERVER_URL=http://<PC LAN IP>:8094 wirestock_dev sh -c 'cd /workspace && npm run start -w @wirestock/mobile -- --lan'
```

Open the app in Expo Go, tap "Verbinden", sign in in the browser if asked,
tap "App verbinden". Expected: back in the app on "Bereiche"; the device
appears in the web settings under "Verbundene Geräte". The settings (gear
icon) show the account; "Abmelden" returns to the connect screen.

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

## Feature check (emulator run-through)

Run 2026-12-22 on the Android emulator (Pixel 9 Pro, Android 16, Expo Go
58.0.7) against the local server (local mode) and the migrated dev data, with
the commands above (server, Vite and Metro in the dev container).

| Feature                                                              | Result |
| -------------------------------------------------------------------- | ------ |
| Connect through the web app (PKCE, Chrome tab, back to the app)      | ok     |
| Spaces: private/company switch, company tab without spaces           | ok     |
| Space screen: stock list, best-before badge                          | ok     |
| Space screen: search, location filter (Task 2 check, not this run)   | ok     |
| Manual code entry, known code → product → consume                    | ok     |
| Move to another location                                             | ok     |
| Unknown code → create form with the code → receive (with MHD)        | ok     |
| Offline booking (airplane mode, server unreachable) → queue banner   | ok     |
| Queue flush after the network and the server are back                | ok     |
| Shopping list: add from stock, check off with „Einbuchen“            | ok     |
| Reminders: switch on, `wirestock-expiry-*` notifications scheduled   | ok     |
| Reminders cancelled on sign-out (no alarms left in `dumpsys alarm`)  | ok     |
| Restart of the app keeps the session and the data                    | ok     |
| Device revoked under „Verbundene Geräte“ → connect screen            | ok     |
| UI language: account (German) after sign-in, device (English) before | ok     |
| Dates in the sheets are `dd.mm.yyyy`, Monday-first calendar          | ok     |

Not checked in this run:

- A real phone, a real barcode through the camera (only the manual entry),
  iOS, and any store or EAS build (`wirestock://`, App Links).
- The connect through WireCloud mode (the local WireCloud stack was not
  started; web and server cover that sign-in).
- The read-only banner for a space without private access, the offline text
  of a screen that was never loaded, and the "update the app" screen.
- A notification actually firing at 08:00.

Seen on the way:

- Pressing Back at the root of the app leaves Expo Go and shows the old
  Chrome tab of the connect ("Verbunden. Kehre zur App zurück."); closing it
  returns to Expo Go. Harmless, an Expo Go and custom-tab effect.
- The `planned:` line under Benachrichtigungen is a development-only debug
  line (English, `__DEV__`); it does not show in a release build.

## Store builds (EAS)

Prepared, never run from this repository: the builds need your Expo and store
accounts. App id `net.wirecore.wirestock` (Android `package`, iOS
`bundleIdentifier`), version `0.1.0` (`apps/mobile/app.json`), `versionCode` 1
and `buildNumber` "1" (EAS raises them per production build,
`autoIncrement` in `apps/mobile/eas.json`). Icons live in `apps/mobile/assets/`
and are rendered by `scripts/generate-app-icons.mjs` from the logo in
`assets/wirestock.svg`; run it again after the logo changes.

The `EXPO_PUBLIC_SERVER_URL` per profile in `eas.json` is the server the app
starts with: `https://wirestock.wirecore.net` for `production` and `preview`
(must be `https://`), a LAN address for `development`. A fork builds against
its own server by changing it. The value is baked into the build and is only
the default, the settings screen can pick another server (see "Server
address").

| Profile       | Use                                              | Output          |
| ------------- | ------------------------------------------------ | --------------- |
| `development` | dev client, internal, server on the LAN (`http`) | APK / simulator |
| `preview`     | internal test build against a real server        | APK, iOS ad-hoc |
| `production`  | store build                                      | AAB / IPA       |

The `development` profile needs `npx expo install expo-dev-client` first (not
installed, so Expo Go keeps working); on iOS it builds for the simulator.

Before the first store build:

- `autoIncrement` writes the raised `versionCode` / `buildNumber` into
  `apps/mobile/app.json` (`appVersionSource: local`); commit that change after
  each production build.
- An iOS `preview` (ad-hoc) build only installs on registered devices:
  register them first with `npx eas-cli device:create`.
- `RECEIVE_BOOT_COMPLETED` in the merged Android manifest comes from
  `expo-notifications` (scheduled reminders survive a reboot); it is expected.

### Steps (once)

```bash
cd apps/mobile
npx eas-cli login
npx eas-cli init                    # creates the project, writes extra.eas.projectId + owner into app.json
```

### Build and submit

```bash
npx eas-cli build -p android --profile preview      # APK for a quick device test
npx eas-cli build -p android --profile production   # AAB for Google Play
npx eas-cli build -p ios --profile production       # IPA for App Store Connect
npx eas-cli submit -p android --profile production  # Play Console
npx eas-cli submit -p ios --profile production      # App Store Connect
```

- Google Play: create the app with the id above, upload the first AAB by hand
  once (or use a service-account key in `eas.json` `submit`), then roll out via
  the internal test track (Testing > Internal testing, add testers by e-mail).
- iOS: needs an Apple Developer account; `eas build` creates the certificates
  and profile. After `eas submit`, the build shows up in TestFlight (App Store
  Connect > TestFlight) once processed; add internal testers there.
- The camera text (German) and the Android permissions are set in `app.json`:
  `CAMERA`, `POST_NOTIFICATIONS`, `VIBRATE`; no microphone (`RECORD_AUDIO`
  blocked, `microphonePermission: false` for iOS), no location, no photo
  library.

### Links into the app

For now only the custom scheme `wirestock://` works. Verified App Links
(Android) and Universal Links (iOS) need the app's domain, an
`/.well-known/assetlinks.json` and an `/.well-known/apple-app-site-association`
served by it, plus `android.intentFilters` / `ios.associatedDomains` in
`app.json`. Open item until the domain is fixed.
