// Two browsers, with a slow disk at the receiver: the cases where the order of messages and events matters.
import {createRequire} from 'node:module'
const {chromium} = createRequire(import.meta.url)('playwright')
import {createServer} from 'node:http'
import {readFileSync, writeFileSync, mkdirSync} from 'node:fs'
import {createHash, randomBytes} from 'node:crypto'
import {startRelay} from './relay.mjs'

const shots = process.argv[2] || '/tmp/shots'
mkdirSync(shots, {recursive: true})
const relay = startRelay(7487)
const srv = createServer((q, s) => { s.setHeader('content-type', 'text/html'); s.end(readFileSync('dist/index.html')) }).listen(7488)
const fail = msg => { console.log('FAIL:', msg); process.exit(1) }
const MB = 1024 * 1024

// Two full pieces and a 100-byte tail: the tail is small enough to travel as one plain message.
const tail = randomBytes(4 * MB + 100)
writeFileSync(shots + '/tail.bin', tail)
writeFileSync(shots + '/long.bin', randomBytes(40 * MB))
writeFileSync(shots + '/keep.bin', randomBytes(24 * MB))

const browser = await chromium.launch()
const url = 'http://localhost:7488/?ask&relay=ws://localhost:7487#orderroom-abc123-xyz789'
const mk = async (name, slow) => {
  const ctx = await browser.newContext({viewport: {width: 1200, height: 800}})
  const p = await ctx.newPage()
  p.on('pageerror', e => fail(`${name} page error: ${e.message}`))
  // A save dialog that needs no person, and a disk that takes 150 ms for every write.
  if (slow) await p.addInitScript(() => {
    window.showSaveFilePicker = async () => ({
      createWritable: async () => {
        const parts = []
        return {
          write: async bytes => { await new Promise(r => setTimeout(r, 150)); parts.push(new Uint8Array(bytes).slice()) },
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
const a = await mk('Alice', false), b = await mk('Bob', true)
await a.waitForSelector('#status.live', {timeout: 60000})
await b.waitForSelector('#status.live', {timeout: 60000})
await a.locator('#people', {hasText: 'Bob'}).waitFor({timeout: 10000})

// 1. The sender's "that was all" arrives while the small last piece still waits for the disk.
await a.setInputFiles('#fileInput', shots + '/tail.bin')
const bTail = b.locator('.file', {hasText: 'tail.bin'})
await bTail.getByRole('button', {name: 'Download'}).click()
await bTail.locator('.state.ok, .state.bad').waitFor({timeout: 30000})
const said = await bTail.locator('.state').first().textContent()
if (said !== 'Saved.') fail('small last piece: ' + said)
if (await b.evaluate(() => window.__saved) !== createHash('sha256').update(tail).digest('hex')) fail('small last piece: saved bytes differ')
console.log('small last piece ok')

// 2. Taking a file back stops the transfer that is running, and the receiver hears why.
await a.setInputFiles('#fileInput', shots + '/long.bin')
const bLong = b.locator('.file', {hasText: 'long.bin'})
await bLong.getByRole('button', {name: 'Download'}).click()
await a.locator('.file', {hasText: 'long.bin'}).getByText(/Sending to Bob · \d+%/).waitFor({timeout: 20000})
await a.locator('.file', {hasText: 'long.bin'}).getByRole('button', {name: 'Take back'}).click()
await bLong.getByText('The sender took this file back.').waitFor({timeout: 15000})
await a.locator('.file', {hasText: 'long.bin'}).getByText('You took it back.').waitFor({timeout: 15000})
console.log('take back mid-transfer ok')

// 3. "Leave page?" answered with no: the room is still there and the transfer carries on.
await a.setInputFiles('#fileInput', shots + '/keep.bin')
const bKeep = b.locator('.file', {hasText: 'keep.bin'})
await bKeep.getByRole('button', {name: 'Download'}).click()
await a.locator('.file', {hasText: 'keep.bin'}).getByText(/Sending to Bob · \d+%/).waitFor({timeout: 20000})
// Bob tries to go to another page. The browser asks "Leave page?", and the answer is no.
let asked = ''
b.once('dialog', d => { asked = d.type(); d.dismiss() })
await b.evaluate(() => { location.href = 'about:blank' })
for (let i = 0; i < 50 && !asked; i++) await b.waitForTimeout(100)
if (asked !== 'beforeunload') fail('no "leave page?" question during a transfer')
await b.waitForTimeout(1500)
if (!b.url().includes('localhost')) fail('the page went away although the answer was no')
if (await a.locator('.sys', {hasText: 'Bob has left'}).count()) fail('the room was left although the person stayed')
await bKeep.getByText('Saved.').waitFor({timeout: 40000})
console.log('stay on page ok')

// 4. A long message, sent in chunks, is not overtaken by the short one written right after it.
const long = 'long ' + 'x'.repeat(60000)
await a.fill('#text', long); await a.press('#text', 'Enter')
await a.fill('#text', 'short one'); await a.press('#text', 'Enter')
await b.locator('.msg:not(.me) .bubble', {hasText: 'short one'}).waitFor({timeout: 20000})
await b.locator('.msg:not(.me) .bubble', {hasText: 'long xxx'}).waitFor({timeout: 20000})
const order = await b.locator('.msg:not(.me) .bubble').evaluateAll(ns => ns.map(n => n.textContent.slice(0, 5)).filter(t => t === 'long ' || t === 'short'))
if (order.join() !== 'long ,short') fail('chat order: ' + order.join())
console.log('chat order ok')

await browser.close(); srv.close(); relay.close()
console.log('ALL OK')
process.exit(0)
