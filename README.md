# Dropchat

A throwaway room for chat, large file transfer, calls, screen sharing and printing, directly between browsers (WebRTC).
All the ideas come from David Völgyes: [PFS](https://dvolgyes.github.io/pfs/) for file sharing and [PeerJet](https://dvolgyes.github.io/peerjet/) for printing. See the credits page (`docs/credits.html`).
No server of its own: public Nostr relays only introduce the browsers to each other.

- `docs/index.html` is the whole app in one file. GitHub Pages serves it: Settings, Pages, Deploy from a branch, `main`, `/docs`.
- `npm install && node build.mjs` rebuilds it from `src/`, along with `docs/credits.html`: the inspiration (PFS for file sharing, PeerJet for printing), and every package in the bundle with its licence, read from `node_modules`.
- `node test/e2e.mjs` runs a two-browser test against a local relay (needs Playwright).
- `node test/print.mjs` runs the printing flow in two browsers.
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

`tla/Printing.tla` is a TLA+ specification of the printing protocol: the messages, every button of the person at the
printer, and a connection that drops and comes back. `tla/check.sh` runs the TLC model checker on it (needs Java and
`tla2tools.jar` from <https://github.com/tlaplus/tlaplus/releases>; set `TLA2TOOLS` to its path). It checks that the
sender is told "printed" only after the person at the printer confirmed it, that a request never outlives its file or
the sharing of the printer, that every request gets an answer, and that an offered file is reachable again after a
reconnect. Four `Bug_*.cfg` mutants each remove one rule and must fail.
