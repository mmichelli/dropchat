# Dropchat

A throwaway room for chat, large file transfer, calls and screen sharing, directly between browsers (WebRTC).
No server of its own: public Nostr relays only introduce the browsers to each other.

- `docs/index.html` is the whole app in one file. GitHub Pages serves it: Settings, Pages, Deploy from a branch, `main`, `/docs`.
- `npm install && node build.mjs` rebuilds it from `src/`.
- `node test/e2e.mjs` runs a two-browser test against a local relay (needs Playwright).
- Append `?relay=wss://your-relay.example` to use your own Nostr relay instead of the public ones.

Limits: no TURN relay, so two people behind strict networks may fail to connect. Firefox and Safari hold a
received file in memory before saving; Chrome and Edge stream it to disk.

## Icons and link preview

`node assets.mjs` redraws the favicon, home-screen icons, `site.webmanifest` and the link-preview image (`og.png`) into `docs/`. Run it after changing the mascot or the headline.
