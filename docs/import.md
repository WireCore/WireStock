# Importing a CSV file

A manager or member of a space opens "Importieren" ("Import") in the
space, matches the columns, checks the preview and starts. Nothing is
booked before that. The exports of products and stock can be imported as they
are.

## The file

- CSV with `;`, `,` or tab, the first row holds the column names. UTF-8 or
  Windows-1252, at most 10 MiB and 5,000 lines.
- Numbers as `1.234,5` or `1,234.5`; the page finds out which, or asks.
- Days as `2027-03-31` or `31.03.2027`.

## The columns

Names are recognised in German and English, letters only; everything can be
matched by hand. A line needs a name or a code. A product is found by one of its
codes, else by its exact name. Values a product already has are never
overwritten; the preview names what is kept.

| Column                               | Meaning                                                                    |
| ------------------------------------ | -------------------------------------------------------------------------- |
| Name                                 | The product.                                                               |
| Code                                 | One or several, separated by a comma and a space.                          |
| Menge / Quantity                     | Up to 3 decimals. Without it the line only creates or completes a product. |
| Einheit / Unit                       | The base unit or a unit of the product.                                    |
| Lagerort / Location                  | Path with `/`.                                                             |
| Mindestens haltbar bis / Best before | Of the goods, or of the batch.                                             |
| Geöffnet am / Opened on              | The quantity is an opened pack.                                            |
| Charge / Batch                       | The batch the quantity is of.                                              |
| Seriennummer(n) / Serial number(s)   | As many as the quantity, at most 200, separated by `,`, `;` or a new line. |
| Preis / Price                        | Net EUR for one base unit, up to 4 decimals.                               |

Also: category, tags, manufacturer, manufacturer number, shelf life, days after
opening, minimum stock, further units, note and the custom fields of the catalog.

## Batches and serial numbers

- The product must be tracked by batch or by serial number. For products the
  import creates, or of which nothing was ever booked, a manager can switch on
  "Neue Artikel nach Charge oder Seriennummer führen" ("Track new items by batch
  or serial number"); it is off at first.
- A line has a batch or serial numbers, not both. A serial number cannot contain
  a comma or a semicolon.
- A number that is in stock already, is handed out or is twice in the file is an
  error of its line. So is another best-before date than the batch has.

## Add, set or skip

Each line is added to the stock, sets it, or is skipped. The export of the stock,
imported again with "Set to value", changes nothing.

- **Set with a batch** sets what is there of this batch at this location. Other
  batches stay. Without a column "Geöffnet am" the opened packs of the batch are
  part of the amount; with it, an empty cell means the unopened ones. If the
  packs of a batch opened on one day have different best-before dates, each date is
  its own amount; an empty date means that of the batch. A line without a date, or
  with a date that is not there yet, is refused while the file does not name the
  other packs of that day.
- **Add with a date** gives it to a batch that has none. If some goods of the batch
  have this date already and the rest has none, it stays the date of these goods
  only. Another date than the batch has is refused.
- **Set with serial numbers** says that these devices are there. The preview
  names the others at this location ("Wird ausgebucht", "Will be booked out"),
  and the person decides for each location. An import books out at most 200 per
  location and says how many are left. With quantity 0 the devices of the line are
  not there any more. Opened devices are found too; one that stays keeps its
  opening day unless the file names another.
- **Set without a number** sets what lies there without one. Where batches or
  devices lie too, every one of them has to be named by a line that is imported, or
  be booked out; else the line is refused, or its quantity would come on top. The
  order of the lines does not matter: the page sends those without a number last.
  Quantity 0 with an empty cell is always possible.
- **Lines that set the same stock** are all marked, with their line numbers, and none
  of them is imported until only one is left.
- What lies there with a number can be set even if the product is not tracked any
  more; adding to it is refused.

## Prices

Only people who may see prices in the space, and only with the module
"Bewertung"; otherwise the column is left out and the preview says so.

- Added stock is a receipt at this price and changes the moving average.
- A line that sets the stock is no purchase: its price becomes the starting price
  of a product that has none, set by a manager. Else the average stays.

## When it stops

Each line is booked once, however often it is sent. An import that was cut off
can be continued on the same page and browser for seven days. Lines with errors
can be saved as a file, corrected and imported again.
