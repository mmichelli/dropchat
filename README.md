# Dropchat

A throwaway room for chat, large file transfer, calls, screen sharing and printing, directly between browsers (WebRTC).
All the ideas come from David Völgyes: [PFS](https://dvolgyes.github.io/pfs/) for file sharing and [PeerJet](https://dvolgyes.github.io/peerjet/) for printing. See the credits page (`docs/credits.html`).
No server of its own: public Nostr relays only introduce the browsers to each other.

- `docs/index.html` is the whole app in one file. GitHub Pages serves it: Settings, Pages, Deploy from a branch, `main`, `/docs`.
- `npm install && node build.mjs` rebuilds it from `src/`, along with `docs/credits.html`: the inspiration (PFS for file sharing, PeerJet for printing), and every package in the bundle with its licence, read from `node_modules`.
- `node test/e2e.mjs` runs a two-browser test against a local relay (needs Playwright).
- `node test/print.mjs` runs the printing flow in two browsers.
- `node test/transfer.mjs` runs the order-sensitive cases with a slow disk: a small last piece, a file taken back mid-transfer, staying on the page, and a long chat message.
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

`tla/` holds TLA+ specifications of the three protocols, checked with the TLC model checker:

- `Chat.tla`: messages and names. Messages show in the order written, each at most once; the name shown is the sender's.
- `Transfer.tla`: offer, download, cancel, take back. A saved file is whole and in order; every download ends; nothing is
  sent that nobody waits for; a file taken back is not delivered afterwards.
- `Printing.tla`: sharing a printer and asking it to print. "Printed" is only said after the person at the printer
  confirmed it; a request never outlives its file or the sharing; every request gets an answer.

All three model the connection as Trystero 0.27 really behaves (read from its source): the connection can die and come
back, each side notices by itself, what was on its way is lost, a small message can overtake a large one, and a small
last piece can still wait for the disk when "that was all" arrives. Each rule of the code has a `*_*.cfg` mutant that
takes it out and must fail. `tla/check.sh` runs everything (needs Java and `tla2tools.jar` from
<https://github.com/tlaplus/tlaplus/releases>; set `TLA2TOOLS` to its path).

Left out of the models: rooms of three or more (each pair is modelled on its own), the typing notice, calls and screen
sharing, and the bytes of the file-type check. Known and unchanged: chat has no receipts, so a message that is on its
way when the connection dies is lost without the writer being told.
