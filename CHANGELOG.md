# Changelog

All notable changes to WireStock. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow
[Semantic Versioning](https://semver.org).

## [0.4.0] - 2027-01-01

### Before you update

- Make a database backup. Going back to 0.3.0 needs it: the migrations of this
  version cannot be undone.
- A database of your own must be MariaDB 10.10 or newer; the supplied
  `docker-compose.prod.yml` brings a newer one.
- Update the server before the app: the app of this version needs a server of this
  version. The app of 0.3.0 goes on working with it, but knows no batches and no
  serial numbers; what it receives or counts there is marked "Bestand prüfen".
- The new modules are off, in existing and in new spaces: batches, serial numbers,
  suppliers and orders, projects, issuing to people and valuation.
- WireCloud: a plan without `limits.modules` allows all modules. A plan that has the
  list must also name the modules there were before (`expiry`, `shopping`,
  `minStock`, `units`, `inventory`), or spaces lose them. See `docs/wirecloud.md`.

See "Updating from 0.3.x" in `docs/self-hosting.md`.

### Added

- WireCloud: the plan's `limits.modules` decides which modules a space can switch
  on (missing means all). The space settings show what the plan does not contain;
  a module the plan loses is inactive and comes back with the plan.
- API: `Space.lockedModules` and `Space.pausedModules`; `updateSpace` takes
  `pausedModules`.
- Batches (module "Chargen"): a product can be tracked by batch. Receiving asks
  for the batch and its best-before date; using and moving take the oldest first
  and show from which batches, or take a batch you choose. The stock list, the
  timeline and the history show the batch, and counting asks per batch.
- The page "Chargen" lists what is in stock by best-before date or by product. The
  page of a batch shows what came in, what was used and is left, its way, where it
  is now and what it went into, with export as CSV and PDF.
- "Bestand prüfen" also marks goods booked without a batch and goods that a late
  booking may have doubled; the stock list says what to do.
- API: `lots` and `lotTrace`, `stock` takes `productId` and `lotKind` and finds
  batches by `search`; `GET /api/v1/spaces/:id/lots/:lotId/trace.csv` and
  `trace.pdf`.
- Serial numbers (module "Seriennummern"): receiving asks for one number for each
  piece, typed, pasted or scanned one after the other. Using and moving ask which
  devices, counting ticks them and names those not found before it is saved.
- The product in the catalog gets the tab "Seriennummern": where each device is, a
  new one, and numbers for goods that came in without. The page of a device shows
  its history, corrects a wrong number and prints a label with the number as a code.
- Scanning or typing a serial number opens the device, also one that is not in
  stock any more. The code of a product comes first.
- Checking off a tracked product of the shopping list asks for the batch or the
  serial numbers, or books in without.
- Handing devices out (module "Ausgabe an Personen"): the page "Ausgabe" says who
  has which device since when and until when, overdue ones first, by device or by
  person. A device goes to a member or to a free name, and comes back to the
  location it came from or another one; its history names the person. A device that
  is out counts for the total and the minimum stock, not as available. Receiving or
  moving its number is refused and offers the return, a stock count leaves it out
  and does the same. With the module off devices can still come back.
- Suppliers (module "Lieferanten und Bestellungen"): the tab "Bestellungen" has the
  page "Lieferanten" with customer number, e-mail for orders, usual lead time and the
  articles of each supplier. The product in the catalog gets the section "Einkauf":
  its suppliers with order number, net price per base unit and lead time, and the
  preferred one. Merging products moves their suppliers. A batch can name its
  supplier when it is received; the list of batches, its page, CSV and PDF show it.
  A batch keeps the supplier it has when a later receipt names another one, and the
  receipt says so; managers correct it on the page of the batch or the device.
- Orders (same module): "Neue Bestellung" proposes what is below its minimum, one
  order for each preferred supplier; amounts can be changed, articles left out or
  added. A draft can be changed freely. Ordering gives the number (`B-2026-001`,
  counted per organization or account without gaps) and keeps supplier, names,
  units, order numbers and prices as they are then; managers can cancel while
  nothing has arrived. A second try after a lost connection never orders twice. WireStock sends nothing to the supplier, it offers the order as a PDF.
- What is on order counts for the proposal and the shopping list: both show the
  amount, and an automatic entry stays away while an order covers what is missing.
  The proposal also names what is in drafts.
  An article on an open order cannot be deleted.
- Goods receipts (same module): "Wareneingang buchen" on the order books in what
  arrived, all lines or none, also in parts, with the delivery note and the day. The
  open amounts are filled in, in the unit of the order; a scanned code leads to its
  line; batches, best-before dates and serial numbers are asked for as usual, and
  batches get the supplier of the order. More than is open is booked after a question
  and noted. What is not coming any more is closed for one line or for all, and can be
  expected again; the proposal and the shopping list follow. An order of which nothing
  arrived is cancelled instead. The order lists its receipts, and its course shows
  them and what was closed; history, batches, change log and exports name supplier and delivery note.
  Goods on open orders can be received with the module off.
- Projects (module "Projekte"): the tab "Projekte" lists jobs with number, customer
  and state. A withdrawal can name a project; the last one chosen is offered, never
  set by itself. The page of a project shows its material over all spaces one may
  read, with who took it last, says when there is more in other spaces, and exports
  it as CSV and PDF. "Zurück ins Lager" brings back what is left over, with its batch
  and best-before date, into any space one books in. A closed project takes no more
  material; a withdrawal made before and sent late still counts. Devices handed out
  for a project are listed there, not as material. History, batches and change log
  name the project, and "Wohin sie ging" groups by it. What was booked stays readable
  with the module off.
- Stock value (module "Bewertung"): each article has a moving average price per space.
  A receipt with a price changes it, from an order or entered when receiving;
  withdrawals, moves, counts and receipts without a price do not. The tab "Lagerwert"
  shows managers what the stock is worth today or at the end of a past day, by
  location and category, which articles have no price yet, and exports it as CSV and
  PDF. The price history of an article says how its average came about; there
  managers set a price for stock that has none and correct a wrong one with a
  reason. The product in the catalog names the last purchase price. Projects show
  the value of their material at the prices of the withdrawal, less what came back.
  Averages go on being kept with the module off. Stock of earlier versions starts
  without a price.
- Custom fields: managers add their own fields to the articles of a catalog, of the
  type choice, text, number, date or yes/no, for all categories or some, required or
  not. The way there is in the settings of a space, of an organization and of the
  account. The article in the catalog shows them and the catalog can be filtered by
  one of them. The article shows when the value of a required field is missing; one
  that is set cannot be cleared in the web, everything else is saved without asking.
  The export of products has a column for each field, the import fills empty ones.
  Merging fills what the kept article lacks, the preview says so, also what its
  category will hide. The history names changes of fields and values.
- History: filters by kind, item, location, person, project, day and by what the
  reference says (order, delivery note, supplier, project, person, batch or serial
  number). They stand in the address, so a view can be reloaded and shared. The
  column "Verweis" links to order, project, batch and stock count; "Auswahl als CSV"
  exports exactly what is shown. Older bookings can be loaded, the list no longer
  ends after 50.
- Import of batches, serial numbers and purchase prices, with checks per line before
  anything is booked; the export of stock has the average price for those who see
  prices and can be imported again. A line that sets devices names the others at the
  location, and the person decides whether they are booked out. Lines that set the
  same stock are all marked and none is imported; goods without a number can be set
  beside batches or devices only when the file names all of those. New items are tracked
  by their numbers only when a manager switches it on. See `docs/import.md`.
- Prices are shown only to managers of a space of the catalog and to owners and
  admins of the organization; nobody else can read, export or set them.
- Booking from the chat: a connected chat client such as Claude can book goods in, out
  and to another place, and put things on the shopping list, when the person allows
  that as well. It is a choice of its own when connecting and off at first; clients
  connected before stay read-only until "Lesen und buchen" is chosen in the
  settings. A client may do no more than the person, each change is made once even
  if the call is repeated, and what is unclear is asked back instead of booked.
  History, export and shopping list say "über" and the client; "Letzte Aufrufe" shows
  what was changed or refused. `MCP_WRITE=off` rules it out for an instance, see
  "Updating from 0.3.x" in `docs/self-hosting.md`.
- App: the offline copy also has the batches, serial numbers, custom fields, projects
  and devices that are out. It is loaded anew once after the update; bookings that
  wait are kept and sent. Prices are never stored on the phone.
- App: the tab "Mehr" lists the pages of the modules that are on in a space, first the
  stock count with how many run. Private spaces with the stock count alone keep the
  button on the stock page and get no tab.
- App: the product page shows the custom fields, and "Artikel bearbeiten" changes them,
  also offline. Each field is settled on its own when somebody else changed the article
  meanwhile; a field or choice that is gone can be left out and the rest is sent. A
  required field without a value is marked and stops nobody. How an article is tracked
  is shown, it is changed in the web.
- App: batches. Receiving, the scan mode and the check-off of the shopping list ask for
  the batch; a known one brings its date. The stock shows batch and date. Using lists
  from which batches the amount is taken, the oldest first, also without a network, or
  takes the batch you choose. Stock counts ask per batch and name those left out.
- App: projects under "Mehr", with search and state. A withdrawal can name a project;
  the last one is offered, never set by itself. The page of a project shows its material
  (online) and takes material for it or brings it back. Projects are created in the web.
- App: devices with serial numbers. Scanning or typing the number opens the page of the
  device, also without a network: where it is or who has it, since and until when.
  Receiving, the scan mode and the check-off of the shopping list ask for a number for
  each device, scanned one after the other; using and moving tick the devices, and
  counting ticks those that are there and names the others before it is saved.
- App: the page "Ausgabe" under "Mehr" says who has which device ("Bei mir", "Alle"),
  overdue ones first. Handing out to a member or a free name, with return date and
  project, and returning also work without a network. What the server refuses
  afterwards says why under "Prüfen" and offers a way on.
- App: a booking the server refuses because of its batch or project says why under
  "Prüfen" and can be sent without it or with another one; the amount stays.
- App: the shopping list says "über" and the client for what a chat client added.
- App: when the space that was open last does not exist any more, another one opens with
  a note instead of an error.
- App: orders and goods receipts. "Mehr" has the page "Bestellungen" with what is
  expected next, later and overdue. An order books in what arrived, all lines or none:
  the open amounts are filled in, a scanned article leads to its line, batch, date and
  serial numbers are asked for as usual. What was entered stays on the phone until it
  is booked, also when the app is closed, and a lost answer never books twice. More
  than is open needs a second press that names the amounts. It needs a network, works
  with the module off while orders are open, and shows no prices. Orders are made and
  leftovers closed in the web.
- The daily e-mail also names devices whose return date has passed: managers get
  those of their spaces, a person with an account their own.
- API: `assignments`, `assignmentPersons`, `assignees`, `issueDevice` and
  `returnDevice`; bookings of the types `issue` and `return` with
  `Movement.assignment`, `Device.assignment`, the device status `issued`,
  `LotTrace.handedOut`, and the export `assignments.csv`. `issueDevice` takes
  `occurredAt` for a device handed out offline.
- API: `suppliers`, `supplier`, `supplierProducts` and the mutations to create, change
  and delete a supplier, to assign, remove and prefer it for a product;
  `Space.canSeePrices`, `Space.hasSuppliers`, `Lot.supplier`, `BookingInput.supplierId`,
  `BookingResult.keptSuppliers`, `ShoppingItem.keptSuppliers`, `setLotSupplier`,
  `MergePreview.sharedSuppliers` and `batchSuppliers`, and the export
  `suppliers.csv`, also with the module off.
- API: `orders`, `order`, `createOrder`, `updateOrder`, `deleteOrder` and
  `cancelOrder`; `Space.hasOrders`, `LowStock.onOrder` and `preferredSupplier`,
  `ShoppingItem.onOrder`; `GET /api/v1/spaces/:id/orders/:orderId/order.pdf` and the
  export `orders.csv` with one line per article, both also with the module off.
  `LowStock.suggestedQuantity` leaves out what is on order, `LowStock.inDrafts`
  names what is in drafts, and `removeShoppingItem` takes `ordered`.
- API: `receiveOrder` and `closeOrderLines`; `PurchaseOrder.receipts`
  and `closings`, `PurchaseOrderLine.open`, `stockUnit`, `tracking`, `shelfLifeDays` and
  `suggestedLocationId`, `Movement.receipt` and `Movement.unitPrice` (null without
  `Space.canSeePrices`). `movements.csv` gets the columns order, supplier and delivery
  note once a space has receipts, for those who see prices also the net price;
  `trace.csv` gets order, delivered by and delivery note.
- API: `projects`, `project`, `projectMaterial`, `projectParts`, `projectDevices`,
  `createProject`, `updateProject`, `setProjectClosed` and `deleteProject`;
  `BookingInput.projectId` for withdrawals and returns and `takenFromSpaceId` for
  returns, `Movement.project`, `Assignment.project`, `Space.hasProjects`;
  `GET /api/v1/spaces/:id/projects/:projectId/material.csv` and `material.pdf`, and
  the export `projects.csv`. `movements.csv`, `assignments.csv` and `trace.csv` get
  the column project once there is one.
- API: `stockValue`, `productPrices`, `setStartingPrice` and `correctPrice`;
  `BookingInput.unitPrice`, `Project.materialValue`, `ProjectMaterial.averagePrice`,
  `value` and `valueIncomplete`; `GET /api/v1/spaces/:id/value.csv` and `value.pdf`.
  `projects.csv` and the material list of a project get average price and value for
  those who see prices while the module is on.
- API: `customFields`, `customFieldUsage`, `productCategories`, `createCustomField`,
  `updateCustomField`, `deleteCustomField` and `moveCustomField`;
  `Product.customFields`, `UpdateProductInput.customFields` (only the fields it names
  change), the filter `customField` of `products`, `ImportRowInput.customFields`,
  `MergePreview.customFieldsFilled` and `customFieldsKept`, `Changes.customFields`
  and `deletedCustomFieldIds`. Chat clients see the fields that are set.
- API: `changes` also has `projects`, `deletedProjectIds`, `assignments` (devices that
  are out) and `returnedAssignmentIds`.
- API: the MCP tools `book_movement` and `add_to_shopping_list` with the scope
  `stock:write`; `Movement.clientName` and `ShoppingItem.clientName`;
  `PATCH /api/v1/chat-clients/:id` takes `write`, `GET /api/v1/chat-clients` has
  `canWrite`, `write` of each client and `details` of each call. `movements.csv` gets
  the column chat client once there is one. `get_stock` and `list_expiring` name the
  id of the place.
- API: `movements` takes `kinds`, `projectId`, `reference`, `from` and `to`, and so
  does `movements.csv`; `movementProducts` and `movementProjects` are the choices.
  `ImportRowInput` takes `batch`, `serials`, `price` and `removes`, the import
  `trackNew`; `ImportPreview` has `leftover`, `pricesIgnored` and `needs`. A line with
  mode `set` that names no batch is refused where batches or devices lie, unless the
  import has named all of them before (`LOT_NEEDED`).
- The export of the stock has one line for each product, location, batch, opening day
  and best-before date, and leaves empty rows of a batch out.
- API: `devices`, `device` and `renameDevice`; `BookingInput.lotIds` withdraws or
  moves several devices at once, the booking `identify` gives numbers to goods in
  stock, `CodeLookup.device`, and labels of the kind `device`.
- API: batches and serial numbers in the stock. `Product.tracking` says what a
  receipt asks for; `BookingInput` takes `lotCode`, `lotCodes` and `lotId`, stock
  rows, bookings, counts and `changes` carry the lot, and `withdrawalPlan` shows what a withdrawal would take from which batch.
  `lookupCode` finds serial numbers. A receipt without its number (older apps) is
  accepted and marked for review. So is a count that names no batch or device (a sum,
  or dates without `lotId`) where closing it changes the stock. `apiRevision` is 4.
- API: `CountRowInput.unopenedOfLot` counts all unopened goods of a batch at a
  location as one amount, in whatever rows they are booked.
- Exports of stock and bookings get the columns batch and serial number once there
  are any. Chat clients see them with the stock.

### Changed

- `Space.modules` lists the active modules; `updateSpace` refuses to add unknown
  names and `assignments` without `serials`.
- The app needs a server of this version (`apiRevision` 4) and says so to an older one.
- The stock list on a phone gives the location the whole width.

### Fixed

- App on Android: signing in again shortly after signing out opened the page of the
  last sign-in, which could not connect the app.
- "Is empty" or a correction by hand that a phone sends later no longer removes what
  was booked there in the meantime. Where more was taken since than it leaves, the
  stock is 0 and marked for review.
- A booking that arrives after a stock count was closed is no longer taken back
  where the count only reported its difference and booked nothing. What lies there
  is marked for review where nobody can tell. A device returned before such a count
  stays in stock.
- A stock count that cannot book a difference because somebody counted the stock by
  hand afterwards no longer says that it is booked. The question before closing, the
  page of the count and the PDF name it and ask to count again there, and marks for
  review stay. API: `CountLine.withheld`. The app names these lines before a count is
  handed in.

## [0.3.0] - 2026-12-30

### Before you update

- Take over the new `docker-compose.prod.yml` as well: an old copy does not pass
  the new settings to the server.
- Chat access is on by default on `https` instances; nobody's stock is read before
  that person allows it. `MCP=off` switches it off, but only with the new compose
  file.
- Update the apps before you give codes to units: an app of 0.2.x books the code
  of a box of 12 as 1 piece.

See "Updating from 0.2.x" in `docs/self-hosting.md`.

### Added

- Web: "Passwort vergessen?" on the sign-in page sends a reset link (local
  accounts, on instances with e-mail).
- Web: a location photo can be removed; `setLocationImage` accepts
  `fileId: null`.
- Web: the two-factor backup codes can be copied and downloaded.
- Units with conversion (module "Einheiten mit Umrechnung"): a product can have
  further units such as pack or box, each with its own code. Receiving, using,
  moving, counting and checking off take a quantity in any of them; stock stays
  in the base unit, the history names both.
- Minimum stock (module "Mindestbestand"): per space a minimum, a reorder
  amount and a default location for each product. Products below the minimum go
  on the shopping list by themselves and leave it once enough is in stock; the
  shopping list shows them as a table to order from, with CSV export.
- The shopping list marks automatic entries and says why they are there.
- Opened packs (part of the best-before dates): "Als geöffnet markieren" in the
  stock list keeps the opened amount apart, with the day it was opened and the
  earlier of the old best-before date and the days it keeps after opening. The
  days can be stored with the product. Opened amounts are used first; the
  timeline and the reminder mail follow the new date.
- Catalog care for managers: two products can be merged (stock, codes, units,
  history, shopping entries and settings of one move to the other; bookings that
  arrive late for the merged product still count), and a product can be linked to
  the product database, which adds its code and fills an empty manufacturer and
  picture; an existing link is replaced only after a question.
- Web: stock rows can be ticked to move them together, to set category, tags and
  manufacturer of their products, or to put them on the shopping list. Without
  best-before dates the stock list shows the category.
- Scanning the code of a pack whose product is hidden from you books that pack
  instead of a single piece.
- CSV import ("Importieren" in a space): products and stock from a file with up
  to 5,000 lines, also from the own exports. Columns are matched by their names,
  missing locations can be created, and an overview shows what every line would
  do before anything is written. Each line can be added, set or skipped; lines
  with errors can be downloaded with the reason. An interrupted import goes on
  without booking anything twice. The number format is found from the file or
  asked for, and opened packs of a stock export stay opened.
- QR labels for locations and products ("Etiketten" in a space, on a location,
  in the catalog and for ticked stock rows): a PDF for A4 sheets with 2 columns of
  7 labels or for label printers with 62 mm tape, with names in any script. The
  phone's camera opens the location or product in the web app, after the sign-in
  if needed. The label of a merged product opens the kept one.
- App: the scanner opens printed labels, also without a network: a location with its
  stock, a product directly. A movable container is moved by scanning it and then
  its new location.
- App: scan mode to store many items at once: choose a location, scan one item
  after the other and book them together. The same code again counts up, the code of
  a pack counts packs. The list survives closing the app and works offline for
  known codes.
- Stock counts (module "Inventur", new tab): a manager starts a count for some
  locations, members count together at the desk, in base units or a unit, as a
  sum or per best-before date, also for a date that is not in stock, and a
  manager checks the differences and closes it. Stock can be booked meanwhile: a difference is taken against the stock at
  the moment of the count, and bookings that arrive late are allowed for.
  Closing books the differences as corrections, which the history shows as
  "Inventur" with a link; the result can be saved as a PDF. While a count is
  open, its locations and counted products cannot be deleted, and products
  counted in it cannot be merged. Counting per date again starts with empty
  fields and needs every date that was counted before.
- App: stock counts at the shelf. The open counts of a space with their progress;
  scan the next product or tap it and enter the amount, in a unit or per
  best-before date, also for a date that is not in stock. Works offline, the counts
  are sent later. A summary shows the
  differences and what was not counted before the count is handed in for checking.
- Members of a space see, count and book the products they created themselves, also
  before there is any stock of them (products created from this version on).
- Change log for managers ("Änderungen" in the history of a space): who changed
  products, codes, units, minimum stock, locations, stock counts, permissions,
  invitations, imports and the settings of the space, and from what to what. It
  can be filtered by area, person and period and saved as CSV. Changes to the
  shared catalog show in every space of its owner; a manager sees only products
  they may see, and no names from spaces they cannot open. Changes are recorded
  from this version on and kept; the names of deleted accounts are removed.
- Stock in the chat: a chat client such as Claude can be connected as a
  connector (`<PUBLIC_URL>/mcp`) and answers questions about stock, places,
  best-before dates, minimum stock and the shopping list, read only and with
  exactly what the person may see. The person allows each client on a page that
  names it and its host, and sees and revokes it in the settings, next to the
  last queries (tool, client and time). Needs a public `https` address; `MCP=off`
  switches it off. See `docs/chat.md`.
- Push messages from the server, switched off by default (`EXPO_PUSH=on`): when
  someone else adds to or checks off the shopping list, and when a product falls
  below its minimum stock, for people who may book there. At most one message per
  person, space and kind every 10 minutes, without product, amount, space or
  person. See `docs/self-hosting.md`.
- App: offline copy. The app keeps the spaces you open completely on the device,
  with products, places, stock and small pictures: search, scan and look things
  up without a network. "Offline-Kopie" in the settings shows the state and the
  storage used, and adds or removes spaces. Signing out deletes the copy.
- App: "Benachrichtigungen" in the settings, with the best-before reminder of the
  device and the messages of the server (shopping list changed, below minimum
  stock). Each device is switched on by itself, which asks for the permission; the
  two kinds apply to the account. A tap opens
  the shopping list or the new page "Unter Mindestbestand" of the space. Needs a
  server that sends messages and an app build with an Expo project, see
  `docs/mobile.md`.
- App: quantities in any unit of a product (module "Einheiten mit Umrechnung"),
  with the amount in the base unit on the button. The code of a pack starts with
  its unit, and a receipt with the default location of the product.
- App: "Geöffnet" marks an amount as opened, with the day and the days it keeps.
  Opened amounts have a row of their own, also offline.
- App: "Fast leer" on the product page puts a product on the shopping list and
  can be taken back for a few seconds. It replaces the button "Einkaufsliste"
  there.
- App: managers can create a location where one is picked ("Neuer Ort", online
  only).
- App: managers can edit a product (name, category, shelf life, days after
  opening, minimum stock in the space), also without a network. When someone else
  changed the product meanwhile, both changes are merged field by field; only for
  a field changed differently on both sides the app asks which value applies, and
  says who changed it and when. An edit of a product that was deleted or merged
  waits under "Prüfen" and is never dropped silently.
- API: `productChanges`, for managers: who gave the fields of a product their
  values and when, and the product a merged one went into.
- API: `occurredAt` and `sentAt` in the receipt of a check-off, and
  `ShoppingItem.bookedStockItems` in its answer: a check-off that arrives late is
  allowed for in a stock count.
- API: `changes(movements: false)` leaves the history out, and `reload` tells that
  the visible catalog differs from the last call.
- API: `registerPushToken`, `unregisterPushToken`, `myPushPreferences`, `updatePushPreferences` and
  `push` in `GET /api/v1/instance`.
- API: `auditLog` and `GET /api/v1/spaces/:id/changes.csv`.
- API: `sentAt` when booking and counting, so that a wrong clock of a device does
  no harm.
- API: `countSessions`, `countSession`, `startCount`, `countLine`, `submitCount`,
  `reopenCount`, `closeCount`, `cancelCount`, `lines(countedOnly: true)` of a
  count, `Movement.countSessionId` and
  `GET /api/v1/counts/:id/protocol.pdf`.
- API: `GET /api/v1/chat-clients`, `DELETE /api/v1/chat-clients/:id`,
  `GET /api/v1/chat-clients/name`, and `mcpUrl` in `GET /api/v1/instance`.
- API: `labels`, `labelTarget` and `POST /api/v1/spaces/:id/labels.pdf`.
- API: `importPreview` and `importRows`.
- API: `mergePreview`, `mergeProducts`, `linkProductToWcpd`, `updateProducts`,
  `moveStock`, `searchProductDatabase(includeKnown)`; `lookupCode` names the
  unit of a hidden product.
- API: `Product.units`, `productSetting`, `lowStock`, `markAlmostEmpty`,
  `unitId` and `unitFactor` when booking, the booking type `open` with `openedOn`,
  `StockItem.openedOn`, `Product.openedLifeDays`; `apiRevision` is 3.
- The CSV exports have new columns at the end: units, minimum stock and default
  location of products, the days after opening, the entered unit and quantity of
  movements, the opening day of stock.

### Changed

- The products export writes `\`, `;` and `=` in the names of units with a
  backslash in front, so that the column can be read again.
- `/graphql` accepts requests up to 4 MB from signed-in callers, for the import;
  others stay at 1 MB and have to announce the size. A query text may have at most
  1,000 tokens.
- Large `/graphql` answers to the app are compressed.
- App: a 401 page of a proxy or hotspot no longer signs out.
- App: needs a server of version 0.3.0 or newer. Bookings made before the server is
  updated wait and are sent afterwards.
- App: a booking counts from the moment it is confirmed, not from opening the
  sheet, and a wrong clock of the phone is corrected.
- App: Android no longer puts the data of the app into cloud backups.
- The last manager grant of a space can no longer be removed or downgraded,
  except by the space's owner; the server enforces it (`LAST_MANAGER`).
- Existing business spaces get the modules for units, minimum stock and stock
  counts switched on; households switch them on in the settings of the space.
- Web: on phones the stock list and the history show each row as a card instead
  of a table to scroll sideways.
- Web: on phones the tabs of a space scroll inside their strip; the page no
  longer scrolls sideways.

### Fixed

- Several sign-ins through WireCloud at the same moment, of one person or of
  people of one company, no longer end in an error.
- Two people who change or delete the same thing in a space at the same moment
  get "changed meanwhile" or "not found" instead of an internal error.
- `/graphql` no longer accepts WebSocket connections: nothing used them, and they
  had neither the sign-in nor the limits of the other requests.
- App: the answer to a scan no longer opens a product after you left the scan
  page.
- Web: the buttons of the confirm dialogs are large enough for fingers on
  phones, and German texts say "Artikel" throughout.
- A GraphQL request may ask for at most four of the fields that read a whole space
  (`stock`, `changes`, `countSession` and the like; `VALIDATION` / `TOO_MANY`), so
  that one request cannot stop the server for seconds.

## [0.2.4] - 2026-12-29

### Changed

- Web: the sign-in pages show conveyors that deliver parcels into the logo.
  They glow while signing in and stand still when the system asks for reduced
  motion.

## [0.2.3] - 2026-12-29

### Added

- Web: "Einlagern" is one search dialog. It lists items of the catalog first,
  then products of the product database by name, and offers creating a new item
  and scanning. Quantity, location and the other fields follow the choice.
- Pictures from the product database (WCPD) appear in the search. An item
  created with a code the database knows takes over its picture and
  manufacturer.
- WireCloud mode: the avatar menu and the organisation's member list show the
  WireCloud profile picture, taken over at each sign-in.

### Changed

- Web: switching between Persönlich and an organisation goes to the start page
  instead of keeping a space of the other one open.
- Web: all dialogs show their title in the row of the close button.

## [0.2.2] - 2026-12-23

### Added

- `GET /api/v1/instance` reports `apiRevision` (2). The app needs at least
  revision 2 and shows "Der Server ist zu alt" for an older server instead of
  failing on the shopping list.

## [0.2.1] - 2026-12-23

### Changed

- Web: "Neuer Bereich" is a button that opens the form in a dialog.
- Connecting the app with WireCloud goes straight to the WireCloud sign-in,
  without the WireStock login page.

### Fixed

- Web: a barcode typed into the product search, when it is not in the
  catalog, offers "Code nachschlagen" in the product database instead of
  showing nothing.
- Names and manufacturers from the product database are trimmed.
- A code the product database does not know is no longer remembered, so a
  product added there shows up at the next lookup (hits are kept for a day).
- Web: the "Suchen" and "Code" labels in the booking drawer are centred.
- App: screens and sheets keep clear of the Android navigation bar (three
  buttons), so nothing at the bottom is hidden behind it.

## [0.2.0] - 2026-12-23

### Changed

The web app and the mobile app follow the new design:

- Web shell: header with the Persönlich / organisation switch, sidebar with
  spaces and the location tree, avatar menu with settings and sign-out, accent
  "Scannen" action.
- Web space pages: tabs per space, a location page with breadcrumb, the
  "Läuft bald ab" timeline for the next 14 days and the stock table with
  best-before badges and "Bestand prüfen" for negative stock.
- Web bookings as a drawer and dialogs (search, code with camera, new name;
  consume, move, count, empty); new dialogs for creating, editing, moving and
  deleting locations, including a location photo.
- Web shopping list with the check-off card, history with filters and an
  export menu, catalog with codes as chips and scanning.
- Web account, organisations, teams, administration, connect and invitation
  pages, and the sign-in, registration, password and two-factor pages with the
  two-column layout.
- App navigation with a header, the place picker and a bottom bar; stock in
  sections ("Läuft bald ab" / "Weiterer Bestand"); booking, check-off and
  calendar as bottom sheets; restyled scan, new product, connect and settings
  screens; dark mode backgrounds on every screen.

### Added

- Unit on free-text shopping items (web, app and API).
- Checking off a free-text item with a unit creates the product with that unit.

### Fixed

- The confirm checkbox of the two-factor setup did not work.
- The teams panel of an organisation failed when the viewer was not in every
  team.
- WireLayer texts in the web app were English instead of German.
- Revoking or demoting yourself, removing yourself from an organisation and
  signing a device out now ask first or are blocked.
- Expired invitations are named as such; connected devices show a readable
  browser or device name.

## [0.1.0] - 2026-12-22

Release 1: the server and web app, the WireCloud mode and the mobile app.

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
- WireCloud mode (`AUTH_MODE=wirecloud`, default stays `local`): sign-in
  through WireCloud (OIDC), companies, teams and roles from its contract,
  WireCloud's events (`/wc/v1/events`) and the tool descriptor, plan limits
  (`WC-LIM`), read-only suspended companies and personal spaces without
  private access (`WC-SUS`), and the matching sign-in and read-only states in
  the web app. See [`docs/wirecloud.md`](docs/wirecloud.md).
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
