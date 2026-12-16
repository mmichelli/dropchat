# Dropchat

A throwaway room for chat, large file transfer, calls, screen sharing and printing, directly between browsers (WebRTC).
Inspired by the work of David Völgyes: [PFS](https://dvolgyes.github.io/pfs/) for file sharing and [PeerJet](https://dvolgyes.github.io/peerjet/) for printing. See the credits page (`docs/credits.html`).
No server of its own: public Nostr relays only introduce the browsers to each other.

- `docs/index.html` is the whole app in one file. GitHub Pages serves it: Settings, Pages, Deploy from a branch, `main`, `/docs`.
- `npm install && node build.mjs` rebuilds it from `src/`, along with `docs/credits.html`: the inspiration (PFS for file sharing, PeerJet for printing), and every package in the bundle with its licence, read from `node_modules`.
- `node test/e2e.mjs` runs a two-browser test against a local relay (needs Playwright).
- `node test/print.mjs` runs the printing flow in two browsers.
- `node test/transfer.mjs` runs the order-sensitive cases with a slow disk: a small last piece, a file taken back mid-transfer, staying on the page, and a long chat message.
- `node test/room.mjs` runs three browsers in one room: a message to two readers, two downloads of one file at once, two printers, a full disk, a call started and stopped at once, a connection that drops as a message is sent, and the typing notice.
- `node test/jobs.mjs` runs the points where a first-time user used to get stuck: alone on a phone, coming in by a link, several files at once, a connection that drops mid-file, a link to an empty room, a sound for what arrives in a background tab, a code in place of the link, and a reload.
- `npm test` builds and runs those five. GitHub runs it, and the specification, on every push to `printer`.
- The page follows the browser's language. `src/i18n/en.json` holds every text; each other file there is one language (38, covering Europe), and the build refuses a file that lacks an entry or changes a `{placeholder}`. The translations were written by machine and not yet read by native speakers.
- With two people in a room a file up to 200 MB downloads by itself; with more, or above that size, the receiver presses Download. `?ask` in the address always keeps the button (the tests use it).
- Append `?relay=wss://your-relay.example` to use your own Nostr relay instead of the public ones.

Limits: no TURN relay, so two people behind strict networks may fail to connect. Firefox and Safari hold a
received file in memory before saving; Chrome and Edge stream it to disk.

## Icons and link preview

`node assets.mjs` redraws the favicon, home-screen icons, `site.webmanifest` and the link-preview image (`og.png`) into `docs/`. Run it after changing the mascot or the headline.

## Printing

Anyone next to a printer can press "Share my printer". Everyone else then gets a "Print at …’s" button on the PDFs and
pictures (PNG, JPEG, GIF, WebP, up to 200 MB) they send. The person with the printer sees each request on the file, fetches
it into memory (not Downloads), checks from its bytes that it really is a PDF or picture, and presses Print: the browser's
own print dialog does the rest. They then say whether it came out, and the sender sees the answer. Nothing prints without
those clicks.

## Specification

`tla/` holds TLA+ specifications of the protocols, checked with the TLC model checker:

- `Chat.tla`: messages, receipts, names and the typing notice, for one writer and any number of readers. Messages show
  in the order written, each once; one written while nobody is there goes to the first person who joins; a message reaches every reader it was written for unless that reader has gone for
  good, and the writer finds out which; what the writer takes as delivered is on the reader's screen; the name shown is
  the writer's; "is typing" is never shown for someone who has left.
- `Transfer.tla`: offer, download, cancel, take back, for one sender and any number of receivers. A saved file is whole
  and in order, also when the download broke off with the connection and carried on from where it stopped; every download ends; nothing is sent that nobody waits for; a file taken back is not delivered
  afterwards, to anyone.
- `Printing.tla`: sharing a printer and asking it to print, for any number of senders and printers. "Printed" is only
  said after the person at the printer confirmed it; a request never outlives its file or the sharing; only a real PDF
  or picture gets as far as the Print button; every request gets an answer.
- `Media.tla`: calls and screen sharing, for one person sending and any number watching. A picture that has stopped is
  never shown, also when its stream arrives after the message that says it stopped; when the sender stops the picture
  goes; while it keeps sending everyone gets to see it, also someone who dropped out and came back.
- `Pairing.tla`: the short code that stands in for the link. It is handed out once, and never after it has ended.

The first four model the connection as Trystero 0.27 really behaves (read from its source): a connection can die and come
back, each side notices by itself, what was on its way is lost and the sender is not told, a small message can overtake
a large one, a small last piece can still wait for the disk when "that was all" arrives, and a stream travels apart
from the messages about it. Each rule of the code has a mutant configuration that takes it out and must fail.
`tla/check.sh` runs all 34 configurations in about five minutes (needs Java and `tla2tools.jar` from
<https://github.com/tlaplus/tlaplus/releases>; set `TLA2TOOLS` to its path).

The checks are for small rooms: the full properties with one other person, and again with two others under tighter
limits (fewer messages, pieces and drops), because the number of states grows fast. A model is also not the code: the
browser tests are what tie the two together.
