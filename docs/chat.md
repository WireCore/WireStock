# Stock in the chat (MCP)

People can connect a chat client such as Claude to their WireStock account and
ask about their stock there: "how much flour do I have", "what expires this
week", "do I already own something like this". WireStock speaks the
[Model Context Protocol](https://modelcontextprotocol.io) at
`<PUBLIC_URL>/mcp`. A client reads; it books and writes on the shopping list only
for those who allow that as well.

## Requirements

- **A public `https` address.** Claude connects from Anthropic's servers, not
  from your computer: `PUBLIC_URL` has to be reachable from the internet, over
  IPv4, with a valid certificate. An instance in a home network or behind a VPN
  can only be used by clients that run on a machine in that network, such as
  Claude Code.
- **Outgoing HTTPS from the server.** A client identifies itself with the
  address of a description it publishes; WireStock loads it (for Claude from
  `claude.ai`) while someone connects, and while a client renews its access.
- A firewall in front that blocks unknown visitors must let
  [Anthropic's addresses](https://platform.claude.com/docs/en/api/ip-addresses) pass.

## Connecting Claude

1. In WireStock open "Einstellungen" and copy the address under "Neu
   verbinden".
2. In Claude open [Connectors](https://claude.ai/customize/connectors), choose
   "Add", then "Add custom connector", and paste the address. For the OAuth
   client keep Claude's own (CIMD), without a client id or secret. In a Team or
   Enterprise plan an owner adds the connector for the organization first.
3. Choose "Connect". WireStock opens; sign in if necessary, check who asks, and
   choose "Zugriff erlauben". "Buchen und Einkaufsliste ändern" is off until you
   tick it.

Claude Code: `claude mcp add --transport http wirestock <address>`, then
`/mcp` in a session to sign in.

The question on step 3 is never skipped. It names the client and, below, the
hosts the request comes from and goes back to. The name is the client's own
word; the hosts are what WireStock has checked.

## What a client sees

Exactly what the person may see in WireStock: the same spaces, and in them the
same products with their custom fields, locations and amounts. Prices are in no
answer.

| Tool                | Answers                                               |
| ------------------- | ----------------------------------------------------- |
| `search_products`   | Products by name or code, and similar ones            |
| `get_stock`         | Amounts of a product or in a space, with their places |
| `list_spaces`       | The person's spaces and their role in them            |
| `list_locations`    | The places of a space                                 |
| `list_expiring`     | What expires within a number of days                  |
| `list_low_stock`    | Products below their minimum                          |
| `get_shopping_list` | The open entries of a shopping list                   |

What the client asks for reaches the company behind it. Whoever connects one
decides that for every space they can see, shared ones included; an instance
that does not want this switches the access off (below).

WireStock keeps the tool, the client and the time of each call for 30 days and
shows a person the last 20 queries and the last 20 changes of their own, refused
ones included, under "Letzte Aufrufe". What was asked when reading it
neither stores nor logs; of a change it keeps product, amount and place, also when
it was refused. (`REMINDERS=off` also stops the hourly clean-up; older calls
then stay in the database but are not shown.)

## Booking from the chat

Each person decides for each client: with the second tick when connecting, or
later in the settings with "Nur lesen" and "Lesen und buchen" next to the client.
Clients connected before this existed are read-only. Going back to "Nur lesen"
counts from the next request on; nothing has to be connected again.

| Tool                   | Does                                                          |
| ---------------------- | ------------------------------------------------------------- |
| `book_movement`        | Books goods in, out as used, or to another place of a space   |
| `add_to_shopping_list` | Puts a product or a free text on the shopping list of a space |

Nothing else: no corrections, counts, deleting, handing out or ordering. The
client may only do what the person may, so nothing in a space they can only look
at, and modules that are off stay off.

- **Ask first.** WireStock tells the client to ask before every change. Whether it
  does is up to the client and its settings; WireStock cannot check it. Allow
  booking only to a client you trust with that, and leave its own question before
  such a call switched on.
- **Nothing is guessed.** If the place, the unit, the batch or the serial numbers are
  missing or unclear, nothing is booked and the client gets the choices. Without a
  batch, opened goods and the earliest best-before date are taken first, and the
  answer names the batches. That includes goods whose date is over; the client is
  told to look and to mention them in its question. It never takes more than
  WireStock knows is there.
- **Once.** Each change carries a key from the client. The same call again, after a
  lost answer, changes nothing more. One exception: a shopping list entry that was
  removed in the meantime is added again.
- **On the list already.** A product with an open entry is not added again and its
  amount stays; the client is told what is there.
- At most 30 calls of these two tools a minute for each person, refused ones
  included.

The bookings are the person's own. The history, its export and the shopping list
also name the client ("über Claude"), even after it was disconnected. The name is
what the client calls itself.

## Ending the access

"Widerrufen" in the settings ends a client with its next request. So do:

- signing out everywhere or on all other devices, and a password reset;
- a password change that signs the other devices out;
- deleting the account; in WireCloud mode also a suspended or deleted account
  and the loss of the last company;
- a second factor the instance starts to demand, until the person has set one
  up.

A person who loses a space no longer sees it in the chat either, at once.

An ordinary sign-out is not enough. It stops the current pass (at most 15
minutes) of the clients that were allowed in that browser session, but a client
that renews its access by itself, as Claude does, gets a new one and goes on.
Only a client without that ability is out then. A client that is not used for 30
days has to connect again.

## Switching it off

`MCP=off` in `.env` removes the endpoint, the sign-in for chat clients and the
section in the settings; after an update from 0.2.x this needs the new
`docker-compose.prod.yml` ([Updating from 0.2.x](self-hosting.md#updating-from-02x)).
With `MCP_WRITE=off` clients stay connected and read, but nobody can allow them to
book, and rights given before do not count while it is set.
`MCP` is also off by itself while `PUBLIC_URL` is plain
`http` on anything but `localhost`.

## Reverse proxy

The proxy has to pass every path to WireStock, as in the examples in
[self-hosting.md](self-hosting.md#reverse-proxy). If yours lists paths, it
needs `/mcp`, `/.well-known/oauth-protected-resource`,
`/.well-known/oauth-protected-resource/mcp`,
`/.well-known/oauth-authorization-server/api/auth` and `/api/`. Do not put a
login of the proxy (basic auth, forward auth) in front of them.

If "Connect" fails in the client, check from outside your network that
`curl -i <PUBLIC_URL>/mcp` answers `401` with a `WWW-Authenticate` header.
