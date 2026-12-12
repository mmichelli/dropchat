// Draws the icon set and the link-preview image into docs/ (and dist/). Run after changing the mascot or headline: node assets.mjs
import {createRequire} from 'node:module'
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs'
const {chromium} = createRequire(import.meta.url)('playwright')

const DROP = 'M62 4 C54 22 18 52 18 88 L18 118 Q28.5 132 39 118 Q49.5 104 60 118 Q70.5 132 81 118 Q91.5 104 102 118 L102 88 C102 54 70 26 62 4 Z'
const drop = fill => `<path d="${DROP}" fill="${fill}"/><circle cx="46" cy="84" r="7.5" fill="#14130f"/><circle cx="76" cy="84" r="7.5" fill="#14130f"/>`
// round: browser tab. square: home screens, which apply their own corner mask.
const icon = round => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">${round ? '<circle cx="100" cy="100" r="100" fill="#1f3cff"/>' : '<rect width="200" height="200" fill="#1f3cff"/>'}<g transform="translate(${round ? '34 22' : '40 30'}) scale(${round ? 1.1 : 1})">${drop('#ffc21a')}</g></svg>`

const font = (pkg, file, family) => `@font-face{font-family:"${family}";font-weight:200 800;src:url(data:font/woff2;base64,${readFileSync(`node_modules/@fontsource-variable/${pkg}/files/${file}`).toString('base64')})}`
const og = `<!DOCTYPE html><style>${font('bricolage-grotesque', 'bricolage-grotesque-latin-wght-normal.woff2', 'B')}
body{margin:0;width:1200px;height:630px;background:#f3efe7;color:#14130f;font-family:B;position:relative;overflow:hidden}
h1{position:absolute;left:64px;top:168px;margin:0;font-weight:800;font-size:92px;line-height:.95;letter-spacing:-.05em}
h1 span{display:block}h1 .b{color:#1f3cff}
.brand{position:absolute;left:66px;top:56px;font-weight:700;font-size:40px;letter-spacing:-.03em;display:flex;align-items:center;gap:12px}
.brand i{font-style:normal;color:#1f3cff}.brand svg{width:34px;color:#1f3cff}
.url{position:absolute;left:66px;bottom:56px;font-weight:600;font-size:30px;letter-spacing:-.01em}
.c{position:absolute;right:70px;top:150px;width:330px;height:330px;border-radius:50%;background:#1f3cff}
.c svg{position:absolute;left:103px;top:88px;width:124px}
.p{position:absolute;right:340px;top:190px;width:170px;height:44px;border-radius:22px;background:#ffb8d9}
.d{position:absolute;right:66px;top:150px;width:46px;height:46px;border-radius:50%;background:#14130f}
.h{position:absolute;right:310px;top:440px;width:220px;height:110px;border-radius:110px 110px 0 0;background:#ff4a2b}
.s{position:absolute;right:40px;top:440px;width:124px;height:124px;background:#ffc21a;transform:rotate(1deg)}
</style><div class="brand"><svg viewBox="0 0 120 132">${drop('currentColor')}</svg><span>drop<i>chat</i></span></div>
<h1><span>Send big files.</span><span class="b">Have a natter.</span><span>Leave no trace.</span></h1>
<div class="url">dropchat.michelli.no</div>
<div class="c"><svg viewBox="0 0 120 132">${drop('#ffc21a')}</svg></div><i class="p"></i><i class="d"></i><i class="h"></i><i class="s"></i>`

const browser = await chromium.launch()
const shot = async (html, w, h) => {
  const p = await browser.newPage({viewport: {width: w, height: h}})
  await p.setContent(html.startsWith('<svg') ? `<body style="margin:0">${html.replace('<svg', `<svg width="${w}" height="${h}" style="display:block"`)}` : html)
  await p.evaluate(() => document.fonts.ready)
  const png = await p.screenshot({omitBackground: true})
  await p.close()
  return png
}
// .ico that wraps PNG images (accepted by every current browser)
const ico = pngs => {
  const head = Buffer.alloc(6 + 16 * pngs.length)
  head.writeUInt16LE(1, 2); head.writeUInt16LE(pngs.length, 4)
  let off = head.length
  pngs.forEach(([size, png], i) => {
    const e = 6 + 16 * i
    head[e] = size; head[e + 1] = size
    head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6)
    head.writeUInt32LE(png.length, e + 8); head.writeUInt32LE(off, e + 12)
    off += png.length
  })
  return Buffer.concat([head, ...pngs.map(p => p[1])])
}
const files = {
  'favicon.svg': icon(true),
  'favicon.ico': ico([[16, await shot(icon(true), 16, 16)], [32, await shot(icon(true), 32, 32)], [48, await shot(icon(true), 48, 48)]]),
  'apple-touch-icon.png': await shot(icon(false), 180, 180),
  'icon-192.png': await shot(icon(false), 192, 192),
  'icon-512.png': await shot(icon(false), 512, 512),
  'og.png': await shot(og, 1200, 630),
  'site.webmanifest': JSON.stringify({name: 'Dropchat', short_name: 'Dropchat', description: 'Send big files and chat, straight from one browser to another. Nothing is kept.', start_url: './', display: 'standalone', background_color: '#f3efe7', theme_color: '#f3efe7', icons: [{src: 'icon-192.png', sizes: '192x192', type: 'image/png'}, {src: 'icon-512.png', sizes: '512x512', type: 'image/png'}, {src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable'}]}, null, 1)
}
await browser.close()
for (const dir of ['dist', 'docs']) { mkdirSync(dir, {recursive: true}); for (const [name, data] of Object.entries(files)) writeFileSync(`${dir}/${name}`, data) }
console.log(Object.entries(files).map(([n, d]) => `${n} ${(d.length / 1024).toFixed(1)} KB`).join('\n'))
