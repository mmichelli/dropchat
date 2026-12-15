// Three browsers in one room, plus the cases that need a connection to drop: who gets what when
// there is more than one reader, receiver or printer, and what happens to chat across a drop.
import {createRequire} from 'node:module'
const {chromium} = createRequire(import.meta.url)('playwright')
import {createServer} from 'node:http'
import {readFileSync, writeFileSync, mkdirSync} from 'node:fs'
import {createHash, randomBytes} from 'node:crypto'
import {startRelay} from './relay.mjs'

const shots = process.argv[2] || '/tmp/shots'
mkdirSync(shots, {recursive: true})
const relay = startRelay(7497)
const srv = createServer((q, s) => { s.setHeader('content-type', 'text/html'); s.end(readFileSync('dist/index.html')) }).listen(7498)
const fail = msg => { console.log('FAIL:', msg); process.exit(1) }
const sleep = ms => new Promise(r => setTimeout(r, ms))
const MB = 1024 * 1024

const both = randomBytes(12 * MB)
writeFileSync(shots + '/both.bin', both)
writeFileSync(shots + '/big.png', randomBytes(30 * MB))
writeFileSync(shots + '/full.bin', randomBytes(20 * MB))
writeFileSync(shots + '/dot.png', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'))

const browser = await chromium.launch({args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream']})
const url = 'http://localhost:7498/?relay=ws://localhost:7497#threeroom-abc123-xyz789'
const mk = async name => {
  const ctx = await browser.newContext({viewport: {width: 1200, height: 800}})
  const p = await ctx.newPage()
  p.on('pageerror', e => { if (e.message !== 'offline') fail(`${name} page error: ${e.message}`) })
  await p.addInitScript(() => {
    // Keep hold of the connections, so a test can cut them or keep the page from finding the room again.
    const RealPC = window.RTCPeerConnection
    window.__pcs = []
    window.RTCPeerConnection = function (...a) { const pc = new RealPC(...a); window.__pcs.push(pc); return pc }
    window.RTCPeerConnection.prototype = RealPC.prototype
    const RealWS = window.WebSocket
    window.__wss = []
    window.WebSocket = function (...a) { if (window.__alone) throw new Error('offline'); const ws = new RealWS(...a); window.__wss.push(ws); return ws }
    window.WebSocket.prototype = RealWS.prototype
    Object.assign(window.WebSocket, {CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3})
    // A save dialog that needs no person, a disk that takes its time, and one that can fill up.
    window.__disk = {delay: 150, failAt: 0}
    window.showSaveFilePicker = async () => ({
      createWritable: async () => {
        const parts = []
        return {
          write: async bytes => {
            await new Promise(r => setTimeout(r, window.__disk.delay))
            if (window.__disk.failAt && parts.length + 1 >= window.__disk.failAt) throw new Error('disk full')
            parts.push(new Uint8Array(bytes).slice())
          },
          abort: async () => {},
          close: async () => {
            const all = new Uint8Array(await new Blob(parts).arrayBuffer())
            const d = new Uint8Array(await crypto.subtle.digest('SHA-256', all))
            window.__saved = Array.from(d, b => b.toString(16).padStart(2, '0')).join('')
          }
        }
      }
    })
  })
  await p.goto(url)
  await p.fill('#name', name)
  return p
}
const a = await mk('Alice'), b = await mk('Bob'), c = await mk('Carol')
const everyone = {Alice: a, Bob: b, Carol: c}
for (const [name, p] of Object.entries(everyone))
  for (const other of Object.keys(everyone)) if (other !== name) await p.locator('#people', {hasText: other}).waitFor({timeout: 60000})
console.log('three arrive ok')

const times = (p, text) => p.locator('#log .msg', {hasText: text}).count()
const send = async (p, text) => { await p.fill('#text', text); await p.press('#text', 'Enter') }

// 1. One message, two readers, once each.
await send(a, 'hello both of you')
for (const p of [b, c]) await p.locator('#log .msg', {hasText: 'hello both of you'}).waitFor({timeout: 10000})
await sleep(500)
for (const p of [b, c]) if (await times(p, 'hello both of you') !== 1) fail('chat to two: shown more than once')
console.log('chat to two ok')

// 2. One file, two people downloading it at the same time.
await a.setInputFiles('#fileInput', shots + '/both.bin')
for (const p of [b, c]) await p.locator('.file', {hasText: 'both.bin'}).getByRole('button', {name: 'Download'}).click()
for (const p of [b, c]) {
  const card = p.locator('.file', {hasText: 'both.bin'})
  await card.locator('.state.ok, .state.bad').waitFor({timeout: 60000})
  if (await card.locator('.state').first().textContent() !== 'Saved.') fail('two downloads: ' + await card.locator('.state').first().textContent())
  if (await p.evaluate(() => window.__saved) !== createHash('sha256').update(both).digest('hex')) fail('two downloads: saved bytes differ')
}
console.log('two downloads at once ok')

// 3. Two printers: the request goes to the one that was asked, and only there.
await b.click('#printerBtn')
await c.click('#printerBtn')
await a.setInputFiles('#fileInput', shots + '/dot.png')
const dot = a.locator('.file', {hasText: 'dot.png'})
await dot.getByRole('button', {name: 'Print at Bob’s'}).waitFor({timeout: 10000})
await dot.getByRole('button', {name: 'Print at Carol’s'}).click()
const cJob = c.locator('.file', {hasText: 'dot.png'})
await cJob.getByRole('button', {name: 'Get it ready'}).waitFor({timeout: 10000})
await sleep(500)
if (await b.locator('.file', {hasText: 'dot.png'}).getByRole('button', {name: 'Get it ready'}).count()) fail('two printers: the other printer got the request too')
await cJob.getByRole('button', {name: 'No thanks'}).click()
console.log('two printers ok')

// 4. A print request for a file that is downloading waits; it does not fetch the file a second time.
await a.setInputFiles('#fileInput', shots + '/big.png')
const bBig = b.locator('.file', {hasText: 'big.png'})
await bBig.getByRole('button', {name: 'Download'}).click()
await a.locator('.file', {hasText: 'big.png'}).getByText(/Sending to Bob · \d+%/).waitFor({timeout: 20000})
await a.locator('.file', {hasText: 'big.png'}).getByRole('button', {name: 'Print at Bob’s'}).click()
await bBig.getByRole('button', {name: 'Get it ready'}).click({timeout: 10000})
await bBig.getByText('It’s downloading just now').waitFor({timeout: 5000})
await bBig.getByText('Saved.').waitFor({timeout: 60000})
await bBig.getByRole('button', {name: 'No thanks'}).click()
console.log('print waits for download ok')

// 5. The receiver's disk fills up: the sender is told and stops sending.
await c.evaluate(() => { window.__disk.failAt = 3 })
await a.setInputFiles('#fileInput', shots + '/full.bin')
const cFull = c.locator('.file', {hasText: 'full.bin'})
await cFull.getByRole('button', {name: 'Download'}).click()
await cFull.getByText('Couldn’t save it. Is your disk full?').waitFor({timeout: 30000})
await a.locator('.file', {hasText: 'full.bin'}).getByText('Carol couldn’t save it, so it stopped.').waitFor({timeout: 10000})
await sleep(1500)
if (await a.locator('.file', {hasText: 'full.bin'}).getByText(/Sending to Carol/).count()) fail('disk full: the sender keeps sending')
await c.evaluate(() => { window.__disk.failAt = 0 })
console.log('disk full tells the sender ok')

// 6. A call started and stopped at once leaves no picture behind; a real one shows and goes.
const remoteTiles = p => p.locator('#videos .tile video:not([muted]), #videos .tile.audio').count()
await a.evaluate(async () => {
  document.querySelector('#callBtn').click()
  while (!document.querySelector('#videos .tile')) await new Promise(r => setTimeout(r, 5))
  document.querySelector('#callBtn').click()
})
await sleep(3000)
for (const p of [b, c]) if (await p.locator('#videos .tile').count()) fail('quick call: a picture stayed behind')
await a.click('#callBtn')
for (const p of [b, c]) await p.locator('#videos .tile').waitFor({timeout: 20000})
await a.click('#callBtn')
for (const p of [b, c]) await p.locator('#videos .tile').waitFor({state: 'detached', timeout: 10000})
console.log('calls ok')

// 7. The connection drops as a message is sent. It is sent again when the reader is back, and shown once.
await a.evaluate(() => {
  window.__pcs.forEach(pc => pc.close())
  document.querySelector('#text').value = 'sent as the line dropped'
  document.querySelector('#composer').requestSubmit()
})
for (const p of [b, c]) await p.locator('#log .msg', {hasText: 'sent as the line dropped'}).waitFor({timeout: 30000})
await send(a, 'and one after')
for (const p of [b, c]) await p.locator('#log .msg', {hasText: 'and one after'}).waitFor({timeout: 30000})
await sleep(1000)
for (const p of [b, c]) {
  if (await times(p, 'sent as the line dropped') !== 1) fail('drop: shown more than once')
  const order = await p.locator('#log .msg .bubble').allTextContents()
  if (order.indexOf('sent as the line dropped') > order.indexOf('and one after')) fail('drop: out of order')
}
if (await a.locator('#log .missed').count()) fail('drop: still marked as not arrived')
console.log('drop and return ok')

// 8. Someone drops and cannot come back: the writer is told which message never got there.
await c.evaluate(() => { window.__alone = true; window.__wss.forEach(ws => ws.close()) })
await a.evaluate(() => {
  window.__pcs.forEach(pc => pc.close())
  document.querySelector('#text').value = 'only Bob gets this'
  document.querySelector('#composer').requestSubmit()
})
await b.locator('#log .msg', {hasText: 'only Bob gets this'}).waitFor({timeout: 30000})
await a.locator('#log .msg', {hasText: 'only Bob gets this'}).getByText('Carol left. This may not have arrived.').waitFor({timeout: 10000})
if (await times(c, 'only Bob gets this')) fail('gone for good: it arrived after all')
await c.close()
console.log('gone for good ok')

// 9. The typing notice goes when the person typing leaves.
await b.locator('#text').pressSequentially('abc')
await a.locator('#typing', {hasText: 'Bob is typing'}).waitFor({timeout: 5000})
const lefts = await a.locator('.sys', {hasText: 'Bob has left.'}).count()
await b.close()
await a.locator('.sys', {hasText: 'Bob has left.'}).nth(lefts).waitFor({timeout: 10000})
if ((await a.locator('#typing').textContent()).trim()) fail('typing: notice stays after they left')
console.log('typing ok')

console.log('ALL OK')
await browser.close(); srv.close(); relay.close?.()
process.exit(0)
