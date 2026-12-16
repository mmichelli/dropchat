// Accessibility audit: runs axe-core on every screen state and prints the keyboard tab order.
// usage: node test/a11y.mjs [screenshot dir]. Fails if axe finds anything.
import {createRequire} from 'node:module'
const {chromium} = createRequire(import.meta.url)('playwright')
import {createServer} from 'node:http'
import {readFileSync, writeFileSync, mkdirSync} from 'node:fs'
import {randomBytes} from 'node:crypto'
import {startRelay} from './relay.mjs'

const axeSrc = readFileSync('node_modules/axe-core/axe.min.js', 'utf8')
const shots = process.argv[2] || '/tmp/shots'
mkdirSync(shots, {recursive: true})
startRelay(7457)
const srv = createServer((q, s) => { s.setHeader('content-type', 'text/html'); s.end(readFileSync('dist/index.html')) }).listen(7458)
const base = 'http://localhost:7458/?ask&relay=ws://localhost:7457'
const browser = await chromium.launch()
const mk = async (hash, opts = {}) => {
  const ctx = await browser.newContext({viewport: {width: 1200, height: 760}, acceptDownloads: true, ...opts})
  const p = await ctx.newPage()
  await p.addInitScript(() => { delete window.showSaveFilePicker })
  await p.goto(base + hash)
  return p
}
let total = 0
const audit = async (p, label) => {
  await p.waitForTimeout(900) // let entrance animations settle, so colours are measured at rest
  await p.evaluate(axeSrc)
  const r = await p.evaluate(() => axe.run(document, {runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']}))
  console.log(`\n== ${label}: ${r.violations.length} violations, ${r.incomplete.length} to review`)
  for (const v of r.violations) { total += v.nodes.length; console.log(` [${v.impact}] ${v.id}: ${v.help}`); for (const n of v.nodes.slice(0, 6)) console.log('    ', n.target.join(' '), '|', (n.any[0]?.message || n.failureSummary || '').replace(/\s+/g, ' ').slice(0, 170)) }
  for (const v of r.incomplete) console.log(` (review) ${v.id}: ${v.nodes.slice(0, 4).map(n => n.target.join(' ')).join(', ')}`)
}
const tabs = async (p, label, n = 14) => {
  const out = []
  for (let i = 0; i < n; i++) {
    await p.keyboard.press('Tab')
    out.push(await p.evaluate(() => { const e = document.activeElement; const s = getComputedStyle(e); return (e.id || e.tagName.toLowerCase()) + ':' + (e.getAttribute('aria-label') || e.textContent.trim().slice(0, 24) || e.placeholder || '') + (s.outlineStyle === 'none' && !e.matches('input[type=text]') ? ' !NO-FOCUS-RING' : '') }))
  }
  console.log(`\n-- tab order, ${label}:\n   ` + out.join('\n   '))
}

const land = await mk('')
await land.waitForSelector('#start'); await audit(land, 'start page'); await tabs(land, 'start page', 5)

const a = await mk('#a11y-room-abc123-xyz789')
await a.waitForSelector('#room:not([hidden])'); await a.waitForTimeout(800)
await audit(a, 'room, alone'); await tabs(a, 'room, alone')
const b = await mk('#a11y-room-abc123-xyz789')
await a.waitForSelector('#status.live', {timeout: 60000}); await b.waitForSelector('#status.live', {timeout: 60000})
await a.fill('#text', 'hello there https://example.com'); await a.press('#text', 'Enter')
await b.fill('#text', 'hi'); await b.press('#text', 'Enter')
const big = shots + '/a11y.bin'; writeFileSync(big, randomBytes(150 * 1024 * 1024))
await a.setInputFiles('#fileInput', big)
const save = b.locator('.file', {hasText: 'a11y.bin'}).locator('button.primary'); await save.waitFor()
await audit(a, 'room, sender, file offered'); await audit(b, 'room, receiver, file offered')
// keyboard only: reach the Download button and press Enter
await save.focus(); await b.keyboard.press('Enter')
await b.waitForSelector('.wire'); console.log('\nannounced:', await b.textContent('#announce').then(async t => t || (await b.waitForTimeout(150), b.textContent('#announce')))); await audit(b, 'receiver, transfer running or just done')
await b.waitForSelector('.wire.ok', {timeout: 60000}); await audit(b, 'receiver, done'); await audit(a, 'sender, done')
// keyboard: drop zone opens the file picker with Enter and Space
for (const key of ['Enter', ' ']) { const [fc] = await Promise.all([a.waitForEvent('filechooser', {timeout: 5000}), a.locator('#dropzone').focus().then(() => a.keyboard.press(key))]); console.log(`\ndrop zone opens picker with ${JSON.stringify(key)}:`, !!fc) }
// live region: are new messages and progress announced?
console.log('live regions:', await a.evaluate(() => [...document.querySelectorAll('[aria-live],[role=status],[role=alert],[role=log]')].map(e => (e.id || e.className) + '=' + (e.getAttribute('aria-live') || e.getAttribute('role')))))
const phone = await mk('#a11y-room-abc123-xyz789', {viewport: {width: 390, height: 780}, hasTouch: true, isMobile: true})
await phone.waitForSelector('#status.live', {timeout: 60000}); await phone.waitForTimeout(500)
await audit(phone, 'phone, in room'); await phone.screenshot({path: shots + '/a11y-phone.png'})
console.log('phone targets under 44px:', await phone.evaluate(() => [...document.querySelectorAll('button,a,input:not([hidden]),[role=button]')].filter(e => e.offsetParent).map(e => [e.id || e.textContent.trim().slice(0, 16), Math.round(e.getBoundingClientRect().width), Math.round(e.getBoundingClientRect().height)]).filter(x => x[1] < 44 || x[2] < 44)))
// 200% zoom equivalent: 600px wide viewport, check for horizontal scroll
const zoom = await mk('#a11y-room-abc123-xyz789', {viewport: {width: 600, height: 380}})
await zoom.waitForSelector('#status.live', {timeout: 60000})
console.log('horizontal overflow at 600x380:', await zoom.evaluate(() => document.documentElement.scrollWidth > innerWidth)); await zoom.screenshot({path: shots + '/a11y-zoom.png'})
console.log('\nTOTAL failing elements:', total)
await browser.close(); srv.close(); process.exit(total ? 1 : 0)
