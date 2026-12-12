import {createRequire} from 'node:module'
import {pathToFileURL} from 'node:url'
import {resolve} from 'node:path'
const {chromium} = createRequire(import.meta.url)('playwright')
const out = process.argv[2]
const b = await chromium.launch()
const p = await b.newPage({viewport: {width: 1200, height: 760}, deviceScaleFactor: 2})
const u = pathToFileURL(resolve('dist/index.html')).href
await p.goto(u); await p.waitForTimeout(400); await p.screenshot({path: out + '/landing.png'})
await p.goto(u + '?relay=ws://localhost:1#demo-room-123456'); await p.reload(); await p.waitForSelector('.hero'); await p.waitForTimeout(400)
await p.screenshot({path: out + '/room.png'})
await b.close()
