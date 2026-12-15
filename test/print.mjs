// Two browsers: B shares a printer, A asks it to print a picture and a PDF, and B declines one more.
import {createRequire} from 'node:module'
const {chromium} = createRequire(import.meta.url)('playwright')
import {createServer} from 'node:http'
import {readFileSync, writeFileSync, mkdirSync} from 'node:fs'
import {startRelay} from './relay.mjs'

const shots = process.argv[2] || '/tmp/shots'
mkdirSync(shots, {recursive: true})
const relay = startRelay(7467)
const srv = createServer((q, s) => { s.setHeader('content-type', 'text/html'); s.end(readFileSync('dist/index.html')) }).listen(7468)
const fail = msg => { console.log('FAIL:', msg); process.exit(1) }

// A 1x1 PNG, and a one-page PDF.
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
writeFileSync(shots + '/dot.png', png)
const pdf = '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n'
writeFileSync(shots + '/page.pdf', pdf)
writeFileSync(shots + '/fake.pdf', 'not really a pdf')

const browser = await chromium.launch()
const url = 'http://localhost:7468/?relay=ws://localhost:7467#printroom-abc123-xyz789'
const mk = async name => {
  const ctx = await browser.newContext({viewport: {width: 1200, height: 800}})
  const p = await ctx.newPage()
  p.on('pageerror', e => fail(`${name} page error: ${e.message}`))
  // Every frame records its print() calls on the top window instead of opening a dialog.
  await p.addInitScript(() => { window.print = () => { (window.top.__prints ||= []).push(document.querySelector('img') ? 'image' : 'frame') } })
  await p.goto(url)
  await p.fill('#name', name)
  return p
}
const a = await mk('Alice'), b = await mk('Bob')
await a.waitForSelector('#status.live', {timeout: 60000})
await b.waitForSelector('#status.live', {timeout: 60000})

// Before anyone shares a printer, no print button.
await a.setInputFiles('#fileInput', shots + '/dot.png')
await b.locator('.file .name', {hasText: 'dot.png'}).waitFor()
if (await a.locator('.file button', {hasText: /^Print at/}).count()) fail('print button before any printer is shared')

await a.locator('#people', {hasText: 'Bob'}).waitFor({timeout: 10000})
await b.click('#printerBtn')
await a.locator('.sys', {hasText: 'Bob is sharing a printer'}).waitFor({timeout: 10000}).catch(async e => { console.log(await a.locator('.sys').allTextContents(), await b.locator('.sys').allTextContents()); throw e })
const ask = a.locator('.file', {hasText: 'dot.png'}).getByRole('button', {name: 'Print at Bob’s'})
await ask.waitFor({timeout: 10000})
console.log('printer shared ok')

// Picture: ask, B gets it ready and prints, A hears it printed.
await ask.click()
const bCard = b.locator('.file', {hasText: 'dot.png'})
await bCard.getByText('Alice would like this printed').waitFor({timeout: 10000})
await b.screenshot({path: shots + '/print-request.png'})
await bCard.getByRole('button', {name: 'Get it ready'}).click()
await bCard.getByRole('button', {name: 'Print', exact: true}).waitFor({timeout: 20000})
await b.waitForFunction(() => document.querySelector('iframe.sheet')?.contentDocument?.querySelector('img')?.complete)
await bCard.getByRole('button', {name: 'Print', exact: true}).click()
await bCard.getByRole('button', {name: 'Yes, it printed'}).click()
await a.locator('.file', {hasText: 'dot.png'}).getByText('Printed at Bob’s.').waitFor({timeout: 10000})
const prints = await b.evaluate(() => window.__prints || [])
if (prints.join() !== 'image') fail('picture print calls: ' + prints.join())
if (await b.locator('iframe.sheet').count()) fail('print frame left behind')
await a.screenshot({path: shots + '/print-done.png'})
console.log('picture printed ok')

// PDF: printed through the browser's PDF viewer frame.
await a.setInputFiles('#fileInput', shots + '/page.pdf')
await a.locator('.file', {hasText: 'page.pdf'}).getByRole('button', {name: 'Print at Bob’s'}).click()
const bPdf = b.locator('.file', {hasText: 'page.pdf'})
await bPdf.getByRole('button', {name: 'Get it ready'}).click()
await bPdf.getByRole('button', {name: 'Print', exact: true}).click({timeout: 20000})
await bPdf.getByText(/Did it come out/).waitFor()
await bPdf.getByRole('button', {name: 'It didn’t print'}).click()
await a.locator('.file', {hasText: 'page.pdf'}).getByText('Bob didn’t print it. The printer didn’t manage it.').waitFor({timeout: 10000})
console.log('pdf print path ok, failure reported ok')

// A file that only claims to be a PDF is refused after it arrives.
await a.setInputFiles('#fileInput', shots + '/fake.pdf')
await a.locator('.file', {hasText: 'fake.pdf'}).getByRole('button', {name: 'Print at Bob’s'}).click()
const bFake = b.locator('.file', {hasText: 'fake.pdf'})
await bFake.getByRole('button', {name: 'Get it ready'}).click()
await bFake.getByText('Not a PDF or a picture.').waitFor({timeout: 20000})
await a.locator('.file', {hasText: 'fake.pdf'}).getByText('It isn’t a PDF or a picture.').waitFor({timeout: 10000})
console.log('fake pdf refused ok')

// Declined, and asked again afterwards.
const again = a.locator('.file', {hasText: 'dot.png'}).getByRole('button', {name: 'Print at Bob’s'})
await again.click()
await bCard.getByRole('button', {name: 'No thanks'}).click()
await a.locator('.file', {hasText: 'dot.png'}).getByText('Bob didn’t print it.', {exact: true}).waitFor({timeout: 10000})
await again.waitFor()
console.log('decline ok')

// Taking the file back ends the request on the printer's side.
await again.click()
await bCard.getByText('Alice would like this printed').waitFor({timeout: 10000})
await a.locator('.file', {hasText: 'dot.png'}).getByRole('button', {name: 'Remove'}).click()
await bCard.getByText('Not printed.').last().waitFor({timeout: 10000})
console.log('take back ok')

// Stop sharing: an open request is declined, and the buttons go.
await a.locator('.file', {hasText: 'page.pdf'}).getByRole('button', {name: 'Print at Bob’s'}).click()
await bPdf.getByText('Alice would like this printed').waitFor({timeout: 10000})
const notPrinted = await bPdf.getByText('Not printed.').count()
await b.click('#printerBtn')
await a.locator('.file', {hasText: 'page.pdf'}).getByText('Bob didn’t print it. Their printer isn’t shared any more.').waitFor({timeout: 10000})
await bPdf.getByText('Not printed.').nth(notPrinted).waitFor()
await a.locator('.sys', {hasText: 'Bob stopped sharing their printer'}).waitFor({timeout: 10000})
if (await a.locator('.file button', {hasText: /^Print at/}).count()) fail('print buttons stay after sharing stopped')
console.log('stop sharing ok')

await browser.close(); srv.close(); relay.close()
console.log('ALL OK')
process.exit(0)
