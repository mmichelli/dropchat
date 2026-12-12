// Minimal Nostr relay (NIP-01 subset) for local testing only.
import {WebSocketServer} from 'ws'
export function startRelay(port) {
  const wss = new WebSocketServer({port})
  const subs = new Map()
  const match = (f, ev) =>
    (!f.kinds || f.kinds.includes(ev.kind)) &&
    (!f.authors || f.authors.includes(ev.pubkey)) &&
    (!f.since || ev.created_at >= f.since) &&
    Object.entries(f).every(([k, v]) => k[0] !== '#' || ev.tags.some(t => t[0] === k.slice(1) && v.includes(t[1])))
  wss.on('connection', ws => {
    subs.set(ws, new Map())
    ws.on('close', () => subs.delete(ws))
    ws.on('message', raw => {
      let m; try { m = JSON.parse(raw) } catch { return }
      if (m[0] === 'REQ') { subs.get(ws).set(m[1], m.slice(2)); ws.send(JSON.stringify(['EOSE', m[1]])) }
      else if (m[0] === 'CLOSE') subs.get(ws).delete(m[1])
      else if (m[0] === 'EVENT') {
        const ev = m[1]
        ws.send(JSON.stringify(['OK', ev.id, true, '']))
        for (const [peer, map] of subs) for (const [id, fs] of map)
          if (fs.some(f => match(f, ev))) peer.send(JSON.stringify(['EVENT', id, ev]))
      }
    })
  })
  return wss
}
