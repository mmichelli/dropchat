// The jobs people come to do, at the points where the interface used to let them down:
// alone on a phone, coming in by a link, several files at once, and a connection that drops mid-file.
import {createRequire} from 'node:module'
const {chromium, devices} = createRequire(import.meta.url)('playwright')
import {createServer} from 'node:http'
import {readFileSync, writeFileSync, mkdirSync} from 'node:fs'
import {createHash, randomBytes} from 'node:crypto'
import {startRelay} from './relay.mjs'

const shots = process.argv[2] || '/tmp/shots'
mkdirSync(shots, {recursive: true})
const relay = startRelay(7507)
const srv = createServer((q, s) => { s.setHeader('content-type', 'text/html'); s.end(readFileSync('dist/index.html')) }).listen(7508)
const fail = msg => { console.log('FAIL:', msg); process.exit(1) }
const sleep = ms => new Promise(r => setTimeout(r, ms))
const MB = 1024 * 1024
const sha = b => createHash('sha256').update(b).digest('hex')

const files = {}
for (const [name, size] of [['one.bin', 3 * MB], ['two.bin', 5 * MB + 7], ['three.bin', 1000], ['long.bin', 40 * MB]]) {
  files[name] = randomBytes(size)
  writeFileSync(`${shots}/${name}`, files[name])
}

const browser = await chromium.launch()
const base = 'http://localhost:7508/?ask&relay=ws://localhost:7507'
const mk = async (opts = {}) => {
  const ctx = await browser.newContext(opts.phone ? {...devices['iPhone 13']} : {viewport: {width: 1200, height: 800}})
  const p = await ctx.newPage()
  p.on('pageerror', e => fail(`page error: ${e.message}`))
  await p.addInitScript(() => {
    const RealPC = window.RTCPeerConnection
    window.__pcs = []
    window.RTCPeerConnection = function (...a) { const pc = new RealPC(...a); window.__pcs.push(pc); return pc }
    window.RTCPeerConnection.prototype = RealPC.prototype
    navigator.share = async data => { window.__shared = data }
    window.__pings = 0
    const osc = AudioContext.prototype.createOscillator
    AudioContext.prototype.createOscillator = function () { window.__pings++; return osc.call(this) }
    // Save dialogs that need no person, on a disk that takes 150 ms for every write.
    window.__saved = {}
    window.__dialogs = 0
    const writable = name => {
      const parts = []
      return {
        write: async bytes => { await new Promise(r => setTimeout(r, 150)); parts.push(new Uint8Array(bytes).slice()) },
        abort: async () => {},
        close: async () => {
          const all = new Uint8Array(await new Blob(parts).arrayBuffer())
          const d = new Uint8Array(await crypto.subtle.digest('SHA-256', all))
          window.__saved[name] = Array.from(d, b => b.toString(16).padStart(2, '0')).join('')
        }
      }
    }
    window.showSaveFilePicker = async o => { window.__dialogs++; return {createWritable: async () => writable(o.suggestedName)} }
    window.showDirectoryPicker = async () => { window.__dialogs++; return {getFileHandle: async name => ({createWritable: async () => writable(name)})} }
  })
  return p
}

// 1. Starting a room on a phone, alone: a file can be added, the link can be shared, nobody can be called.
const a = await mk({phone: true})
await a.goto(base)
await a.click('#start')
await a.locator('.hero h2', {hasText: 'It’s just you so far.'}).waitFor({timeout: 20000})
const link = await a.inputValue('#link')
if (!await a.locator('#attach').isVisible()) fail('alone: no way to add a file')
if (await a.locator('#dropzone').isVisible()) fail('alone on a phone: the drop zone takes the room of the chat')
if (!await a.locator('#callBtn').isDisabled()) fail('alone: a call can be started with nobody there')
if (await a.locator('#panel').isVisible()) fail('alone on a phone: the room sheet covers the chat')
await a.locator('.hero button', {hasText: 'Share the link'}).click()
if ((await a.evaluate(() => window.__shared?.url)) !== link) fail('alone on a phone: the share sheet did not get the link')
await a.setInputFiles('#fileInput', shots + '/one.bin')
await a.locator('.file', {hasText: 'one.bin'}).getByText('Nobody here yet.').waitFor()
await a.fill('#text', 'written before you came'); await a.press('#text', 'Enter')
await a.locator('.msg.me', {hasText: 'written before you came'}).getByText('Not sent yet.').waitFor()
console.log('alone on a phone ok')

// 2. Someone comes in by the link: no "it's just you", and what was waiting reaches them.
const b = await mk()
await b.goto(link)
const first = await b.locator('.hero h2').textContent({timeout: 2000}).catch(() => '')
if (first.includes('just you')) fail('joiner: told it is just them')
await b.locator('.msg:not(.me)', {hasText: 'written before you came'}).waitFor({timeout: 30000})
await b.locator('.file', {hasText: 'one.bin'}).waitFor({timeout: 10000})
await a.locator('.file', {hasText: 'one.bin'}).getByText('Ready.', {exact: true}).waitFor({timeout: 5000})
if (await a.getByText('Not sent yet.').count()) fail('joiner: the waiting message still says it waits')
if (await a.locator('#callBtn').isDisabled()) fail('joiner: still cannot call')
await sleep(500)
if (await b.locator('.msg', {hasText: 'written before you came'}).count() !== 1) fail('joiner: waiting message shown more than once')
console.log('joining ok')

// 3. Three files waiting: one button, one dialog, three files saved.
await a.setInputFiles('#fileInput', [shots + '/two.bin', shots + '/three.bin'])
await b.locator('#allBtn', {hasText: 'Download all 3'}).click({timeout: 10000})
for (const name of ['one.bin', 'two.bin', 'three.bin']) await b.locator('.file', {hasText: name}).getByText('Saved.').waitFor({timeout: 60000})
const got = await b.evaluate(() => [window.__saved, window.__dialogs])
for (const name of ['one.bin', 'two.bin', 'three.bin']) if (got[0][name] !== sha(files[name])) fail(`download all: ${name} differs`)
if (got[1] !== 1) fail(`download all: ${got[1]} dialogs instead of one`)
if (await b.locator('#allbar').isVisible()) fail('download all: the button stays')
console.log('download all ok')

// 4. The connection drops mid-file. When it is back the download carries on into the same file.
await a.setInputFiles('#fileInput', shots + '/long.bin')
const bLong = b.locator('.file', {hasText: 'long.bin'})
await bLong.getByRole('button', {name: 'Download'}).click()
await bLong.getByText(/^(2|3|4)\d%/).waitFor({timeout: 30000})
await a.evaluate(() => window.__pcs.forEach(pc => pc.close()))
await b.locator('.sys', {hasText: 'has left.'}).waitFor({timeout: 15000})
// The part already saved is kept: the same file is carried on with, and nobody is asked where to save again.
await bLong.getByText('Saved.').waitFor({timeout: 90000})
const after = await b.evaluate(() => [window.__saved['long.bin'], window.__dialogs])
if (after[0] !== sha(files['long.bin'])) fail('resume: saved bytes differ')
if (after[1] !== 2) fail('resume: asked where to save a second time')
console.log('resume after a drop ok')

// 5. A link to a room where nobody is: say so after a while, instead of waiting for ever.
const c = await mk()
await c.goto(base + '#emptyroom-abc123-xyz789')
await c.locator('.hero h2', {hasText: 'Looking for the others…'}).waitFor({timeout: 5000})
if (await c.locator('.hero button').isVisible()) fail('empty room: offers to copy the link while still looking')
await c.locator('.hero h2', {hasText: 'Nobody’s here.'}).waitFor({timeout: 20000})
await c.locator('.hero button', {hasText: 'Copy the link'}).waitFor()
console.log('empty room ok')

// 6. Something arrives while the tab is in the background: a sound. In front: none.
await a.fill('#text', 'seen at once'); await a.press('#text', 'Enter')
await b.locator('.msg:not(.me)', {hasText: 'seen at once'}).waitFor({timeout: 10000})
if (await b.evaluate(() => window.__pings) !== 0) fail('sound: played with the tab in front')
await b.evaluate(() => Object.defineProperty(document, 'hidden', {get: () => true, configurable: true}))
await a.fill('#text', 'while you were away'); await a.press('#text', 'Enter')
await b.locator('.msg:not(.me)', {hasText: 'while you were away'}).waitFor({timeout: 10000})
if (await b.evaluate(() => window.__pings) !== 1) fail('sound: none for a message in a background tab')
await b.click('#soundBtn')
await a.fill('#text', 'quietly now'); await a.press('#text', 'Enter')
await b.locator('.msg:not(.me)', {hasText: 'quietly now'}).waitFor({timeout: 10000})
if (await b.evaluate(() => window.__pings) !== 1) fail('sound: played although switched off')
await b.click('#soundBtn')
await b.evaluate(() => { delete document.hidden })
console.log('sound in the background ok')

// 7. A code instead of the link, for one's own other device. It works once.
const d = await mk()
await d.goto(base)
await d.fill('#joinInput', 'hello'); await d.click('#joinForm button')
if (await d.evaluate(() => document.getElementById('joinInput').validationMessage) !== 'Not a room link or code.') fail('code: nonsense accepted')
await a.click('#togglePanel')
await a.waitForFunction(() => document.getElementById('codeText').textContent, null, {timeout: 10000})
const code = await a.locator('#codeText').textContent()
if (!/^[a-z2-9]{4}-[a-z2-9]{4}$/.test(code)) fail('code: odd code ' + code)
await a.click('#togglePanel')
await d.fill('#joinInput', code.toUpperCase()); await d.click('#joinForm button')
await d.waitForFunction(l => location.href === l, link, {timeout: 30000})
await a.locator('.sys.arrive').nth(1).waitFor({timeout: 30000})
await a.waitForFunction(c => { const t = document.getElementById('codeText').textContent; return t && t !== c }, code, {timeout: 15000})
const e = await mk()
await e.goto(base)
await e.fill('#joinInput', code); await e.click('#joinForm button')
await e.waitForFunction(() => document.getElementById('joinInput').validationMessage === 'No room with that code.', null, {timeout: 30000})
if (e.url().includes('#')) fail('code: worked a second time')
await e.close()
console.log('code for another device ok')

// 8. A reload keeps the chat and the name. Files on offer cannot be kept: it says which.
await b.fill('#name', 'Bea'); await sleep(700)
await b.reload()
await b.locator('.msg:not(.me)', {hasText: 'written before you came'}).waitFor({timeout: 10000})
if (await b.inputValue('#name') !== 'Bea') fail('reload: the name is gone')
a.once('dialog', dl => dl.accept())
await a.reload()
await a.locator('.msg.me', {hasText: 'while you were away'}).waitFor({timeout: 10000})
await a.locator('.sys', {hasText: 'No longer on offer: one.bin, two.bin, three.bin, long.bin.'}).waitFor({timeout: 5000})
await b.locator('.sys.arrive').last().waitFor({timeout: 30000})
b.once('dialog', dl => dl.accept())
await b.click('#leave')
await b.locator('#landing').waitFor({state: 'visible', timeout: 10000})
await b.goto('about:blank'); await b.goto(link)
await b.locator('#room').waitFor({state: 'visible'})
await sleep(500)
if (await b.locator('.msg', {hasText: 'written before you came'}).count()) fail('reload: the chat outlived leaving')
// Written while alone, then a reload: it still waits, and goes when someone comes.
const f = await mk()
await f.goto(base)
await f.click('#start')
await f.fill('#text', 'kept for later'); await f.press('#text', 'Enter')
await f.locator('.msg.me', {hasText: 'kept for later'}).getByText('Not sent yet.').waitFor()
await f.reload()
await f.locator('.msg.me', {hasText: 'kept for later'}).getByText('Not sent yet.').waitFor({timeout: 10000})
const g = await mk()
await g.goto(await f.inputValue('#link'))
await g.locator('.msg:not(.me)', {hasText: 'kept for later'}).waitFor({timeout: 30000})
if (await f.getByText('Not sent yet.').count()) fail('reload: the waiting message still says it waits')
console.log('reload ok')

// Just two people, and no ?ask in the address: the file comes by itself.
const plain = base.replace('?ask&', '?')
const h = await mk()
await h.goto(plain)
await h.click('#start')
const i = await mk()
await i.goto(await h.inputValue('#link'))
await h.locator('.sys.arrive').waitFor({timeout: 30000})
const [dl] = await Promise.all([i.waitForEvent('download', {timeout: 30000}), h.setInputFiles('#fileInput', shots + '/one.bin')])
if (dl.suggestedFilename() !== 'one.bin') fail('by itself: wrong file ' + dl.suggestedFilename())
if (sha(readFileSync(await dl.path())) !== sha(files['one.bin'])) fail('by itself: the bytes differ')
await i.locator('.file', {hasText: 'one.bin'}).getByRole('button', {name: 'Download again'}).waitFor({timeout: 5000})
await h.close(); await i.close()
console.log('two people, no button ok')

// 9. The page follows the browser's language, and falls back to English.
for (const [locale, want] of [['nb-NO', 'nb'], ['pl-PL', 'pl'], ['el-GR', 'el'], ['ja-JP', 'en']]) {
  const p = await (await browser.newContext({locale})).newPage()
  p.on('pageerror', e => fail(`page error (${locale}): ${e.message}`))
  await p.goto(base)
  if (await p.evaluate(() => document.documentElement.lang) !== want) fail(`language: ${locale} did not give ${want}`)
  const english = /Start a room/.test(await p.textContent('#start'))
  if (english !== (want === 'en')) fail(`language: start button in the wrong language for ${locale}`)
  await p.click('#start')
  await p.locator('.hero h2').waitFor({timeout: 20000})
  if (/just you/.test(await p.textContent('.hero h2')) !== (want === 'en')) fail(`language: room in the wrong language for ${locale}`)
  await p.close()
}
console.log('languages ok')

console.log('ALL OK')
await browser.close(); srv.close(); relay.close?.()
process.exit(0)
