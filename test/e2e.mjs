import {createRequire} from 'node:module'
const {chromium} = createRequire(import.meta.url)('playwright')
import {createServer} from 'node:http'
import {readFileSync, writeFileSync, mkdirSync, statSync} from 'node:fs'
import {createHash, randomBytes} from 'node:crypto'
import {startRelay} from './relay.mjs'

const shots = process.argv[2] || '/tmp/shots'
mkdirSync(shots, {recursive: true})
startRelay(7447)
const srv = createServer((q, s) => { s.setHeader('content-type', 'text/html'); s.end(readFileSync('dist/index.html')) }).listen(7448)
const big = shots + '/big.bin'
writeFileSync(big, randomBytes(180 * 1024 * 1024 + 12345))
const sha = p => createHash('sha256').update(readFileSync(p)).digest('hex')

const browser = await chromium.launch({args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream']})
const url = 'http://localhost:7448/?ask&relay=ws://localhost:7447#testroom-abc123-xyz789'
const mk = async (opts = {}) => {
  const ctx = await browser.newContext({viewport: {width: 1200, height: 760}, acceptDownloads: true, ...opts})
  const p = await ctx.newPage()
  p.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') console.log('[console]', m.text().slice(0, 300)) })
  p.on('pageerror', e => console.log('[pageerror]', e.message))
  // force the in-memory download path (the native save dialog cannot be driven headless)
  await p.addInitScript(() => { delete window.showSaveFilePicker })
  await p.goto(url)
  return p
}
const a = await mk(), b = await mk()
await a.waitForSelector('#status.live', {timeout: 60000})
await b.waitForSelector('#status.live', {timeout: 60000})
console.log('connected:', await a.textContent('#statusText'), '|', await b.textContent('#statusText'))

await a.fill('#text', 'hello from A https://example.com'); await a.press('#text', 'Enter')
await b.waitForSelector('.msg:not(.me) .bubble a')
console.log('chat ok:', await b.textContent('.msg:not(.me) .bubble'))

// drag and drop: a file dropped on the page is offered
await a.evaluate(() => { const dt = new DataTransfer(); dt.items.add(new File(['dropped'], 'dropped.txt', {type: 'text/plain'})); for (const t of ['dragenter', 'dragover', 'drop']) window.dispatchEvent(new DragEvent(t, {dataTransfer: dt, bubbles: true, cancelable: true})) })
await b.locator('.file .name', {hasText: 'dropped.txt'}).waitFor({timeout: 10000}); console.log('drop ok')
await a.evaluate(() => { const dt = new DataTransfer(); dt.items.add(new File(['x'], 'x.txt')); window.dispatchEvent(new DragEvent('dragenter', {dataTransfer: dt})) }); await a.waitForTimeout(500); await a.screenshot({path: shots + '/veil.png'})
await a.evaluate(() => { const dt = new DataTransfer(); dt.items.add(new File(['x'], 'x.txt')); window.dispatchEvent(new DragEvent('dragleave', {dataTransfer: dt})) }); await a.screenshot({path: shots + '/zone.png'})
await a.setInputFiles('#fileInput', big)
const save = b.locator('.file', {hasText: 'big.bin'}).locator('button.primary')
await save.waitFor()
const t0 = Date.now()
const [dl] = await Promise.all([b.waitForEvent('download', {timeout: 120000}), save.click().then(async () => { await b.waitForSelector('.wire'); await a.waitForSelector('.wire'); await b.waitForTimeout(250); await b.screenshot({path: shots + '/wire-b.png'}); await a.screenshot({path: shots + '/wire-a.png'}); await b.waitForTimeout(3200); await b.screenshot({path: shots + '/wire-mid.png'}) })])
await b.waitForSelector('.wire.ok'); await b.waitForTimeout(900); await b.waitForTimeout(1200); await b.screenshot({path: shots + '/wire-done.png'})
const got = shots + '/got.bin'
await dl.saveAs(got)
const secs = (Date.now() - t0) / 1000
console.log('file ok:', sha(big) === sha(got), statSync(got).size, 'bytes in', secs.toFixed(1), 's', dl.suggestedFilename())


// empty file
writeFileSync(shots + '/empty.txt', '')
await a.setInputFiles('#fileInput', shots + '/empty.txt')
const save2 = b.locator('.file', {hasText: 'empty.txt'}).locator('button.primary')
const [dl2] = await Promise.all([b.waitForEvent('download', {timeout: 20000}), save2.click()])
await dl2.saveAs(shots + '/empty.out'); console.log('empty ok:', statSync(shots + '/empty.out').size === 0)

// call
await a.click('#callBtn')
await b.waitForSelector('.tile video', {timeout: 20000})
await b.waitForFunction(() => document.querySelector('.tile video')?.videoWidth > 0, null, {timeout: 20000}).then(() => console.log('call video ok'), () => console.log('call video: no frames'))
// the other side is asked in, and then each sees the other; one's own picture is mirrored
await b.locator('#callBtn.ring', {hasText: 'Join call'}).click({timeout: 5000})
await a.waitForFunction(() => [...document.querySelectorAll('.tile:not(.mirror) video')].some(v => v.videoWidth > 0), null, {timeout: 20000}).then(() => console.log('call both ways ok'), () => { console.log('FAIL: call is one way'); process.exit(1) })
if (await b.locator('.tile.mirror video').count() !== 1) { console.log('FAIL: own picture not mirrored'); process.exit(1) }
await b.click('#callBtn')
await a.waitForFunction(() => !document.querySelector('.tile:not(.mirror)'), null, {timeout: 10000})
await a.screenshot({path: shots + '/a.png'}); await b.screenshot({path: shots + '/b.png'})
await a.click('#callBtn')
await b.waitForSelector('#videos', {state: 'hidden', timeout: 10000}).then(() => console.log('call end ok'))

// late joiner sees offered file; leave notice
const c = await mk({viewport: {width: 390, height: 780}})
await c.waitForSelector('.file button.primary', {timeout: 60000}); console.log('late joiner sees offers:', await c.locator('.file').count())
await c.screenshot({path: shots + '/c.png'})
await b.close()
await a.waitForFunction(() => [...document.querySelectorAll('.sys')].some(n => /left\./.test(n.textContent)), null, {timeout: 30000}).then(() => console.log('leave notice ok'))
const l = await mk(); await l.goto('http://localhost:7448/'); await l.reload(); await l.screenshot({path: shots + '/landing.png'})
const d = await mk(); await d.goto('http://localhost:7448/?ask&relay=ws://localhost:7447'); await d.reload()
await d.evaluate(() => { const dt = new DataTransfer(); dt.items.add(new File(['start'], 'start.txt')); for (const t of ['dragenter', 'dragover', 'drop']) window.dispatchEvent(new DragEvent(t, {dataTransfer: dt, bubbles: true, cancelable: true})) })
await d.locator('#room .file .name', {hasText: 'start.txt'}).waitFor({timeout: 10000}); console.log('landing drop ok:', (await d.evaluate(() => location.hash)).length > 10)
await browser.close(); srv.close(); process.exit(0)
