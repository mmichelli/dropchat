// Bundles src/app.js and inlines it into src/index.html, producing one self-contained dist/index.html.
import {build} from 'esbuild'
import {existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync} from 'node:fs'

// Translations: one file per language in src/i18n. Each must hold every English entry, with the
// same {placeholders}; a count may add its own plural forms (others_here_few and the like).
const en = JSON.parse(readFileSync('src/i18n/en.json', 'utf8'))
const holes = s => (s.match(/\{\w+\}/g) || []).sort().join()
const langs = readdirSync('src/i18n').filter(f => /^[a-z]{2,3}\.json$/.test(f) && f !== 'en.json').map(f => f.slice(0, -5)).sort()
for (const l of langs) {
  const d = JSON.parse(readFileSync(`src/i18n/${l}.json`, 'utf8'))
  for (const [k, v] of Object.entries(en)) {
    if (typeof d[k] !== 'string' || !d[k].trim()) throw new Error(`i18n ${l}: "${k}" is missing`)
    if (holes(d[k]) !== holes(v)) throw new Error(`i18n ${l}: "${k}" has other placeholders than English`)
  }
  for (const k of Object.keys(d)) {
    const base = k.replace(/_(zero|one|two|few|many|other)$/, '_other')
    if (!(k in en) && !(base in en)) throw new Error(`i18n ${l}: "${k}" is not an entry`)
    if (!(k in en) && holes(d[k]) !== holes(en[base])) throw new Error(`i18n ${l}: "${k}" has other placeholders than English`)
  }
}
writeFileSync('src/i18n/all.js', langs.map(l => `import l_${l} from './${l}.json'`).join('\n') + `\nexport default {${langs.map(l => `${l}: l_${l}`).join(', ')}}\n`)

const out = await build({
  entryPoints: ['src/app.js'],
  bundle: true,
  format: 'esm',
  minify: true,
  target: 'es2022',
  write: false,
  legalComments: 'none',
  metafile: true
})
const js = out.outputFiles[0].text.replace(/<\/script/gi, '<\\/script')
// Two cuts of each font: Western letters, and the further Latin letters of Central and Eastern Europe, the Baltic,
// Turkish, Maltese, Welsh and Irish. The browser takes the second only where a page needs it. Cyrillic and Greek are
// not in these fonts; those languages use the device's own.
const RANGE = {
  latin: 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD',
  'latin-ext': 'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF'
}
const font = (pkg, family, weights) =>
  Object.entries(RANGE).map(([cut, range]) =>
    `@font-face{font-family:"${family}";font-style:normal;font-weight:${weights};font-display:swap;src:url(data:font/woff2;base64,${readFileSync(`node_modules/@fontsource-variable/${pkg}/files/${pkg}-${cut}-wght-normal.woff2`).toString('base64')}) format("woff2");unicode-range:${range}}`
  ).join('')
const fonts = font('bricolage-grotesque', 'Bricolage Grotesque', '200 800') + font('instrument-sans', 'Instrument Sans', '400 700')
const html = readFileSync('src/index.html', 'utf8').replace('/*__FONTS__*/', () => fonts).replace('/*__APP__*/', () => js)

// credits.html lists every package that the bundle really contains, with its licence, so the list cannot go stale.
const esc = s => String(s).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'})[c])
const pkgs = new Map() // package name -> the first of its files in the bundle
for (const input of Object.keys(Object.values(out.metafile.outputs)[0].inputs)) {
  const m = input.match(/node_modules\/((?:@[^/]+\/)?[^/]+)/)
  if (m && !pkgs.has(m[1])) pkgs.set(m[1], input)
}
// The licence file, or else the licence notice at the top of the bundled source (some packages ship no licence file).
const licenceText = (dir, source) => {
  const f = readdirSync(dir).find(n => /^(licen[cs]e|copying)(\.|$)/i.test(n))
  if (f) return readFileSync(`${dir}/${f}`, 'utf8').trim()
  if (!source) return ''
  const head = readFileSync(source, 'utf8').match(/^\s*(?:\/\*[\s\S]*?\*\/|(?:[ \t]*\/\/[^\n]*\n)+)/)?.[0] || ''
  const text = head.split('\n').map(l => l.replace(/^\s*(?:\/\/|\/\*+|\*\/|\*)\s?/, '').replace(/\*\/\s*$/, '').replace(/^-+$/, '').trimEnd()).join('\n').trim()
  return /licen[cs]e/i.test(text) ? text.replace(/\n{3,}/g, '\n\n') : ''
}
const who = a => (typeof a === 'string' ? a.replace(/\s*[<(].*$/, '') : a?.name || '')
const home = j => j.homepage || String(j.repository?.url || j.repository || '').replace(/^git\+/, '').replace(/\.git$/, '')
const card = (dir, source) => {
  const j = JSON.parse(readFileSync(`${dir}/package.json`, 'utf8'))
  const url = home(j)
  const text = licenceText(dir, source)
  return `<div class="card"><h3>${url ? `<a href="${esc(url)}">${esc(j.name)}</a>` : esc(j.name)}</h3>` +
    `<p class="meta">${esc(j.version)} · ${esc(j.license || 'see licence')}${who(j.author) ? ` · ${esc(who(j.author))}` : ''}</p>` +
    (j.description ? `<p>${esc(j.description)}</p>` : '') +
    (text ? `<details><summary>Licence</summary><pre>${esc(text)}</pre></details>` : '') + '</div>'
}
const libs = [...pkgs.keys()].sort().map(p => card(`node_modules/${p}`, pkgs.get(p))).join('\n')
const fontsHtml = ['bricolage-grotesque', 'instrument-sans'].map(f => card(`node_modules/@fontsource-variable/${f}`)).join('\n')
for (const p of pkgs.keys()) if (!existsSync(`node_modules/${p}/package.json`)) throw new Error(`no package.json for ${p}`)
const credits = readFileSync('src/credits.html', 'utf8').replace('<!--__LIBS__-->', () => libs).replace('<!--__FONTS__-->', () => fontsHtml)

// dist/ is the working copy; docs/ is what GitHub Pages serves.
for (const dir of ['dist', 'docs']) {
  mkdirSync(dir, {recursive: true})
  writeFileSync(`${dir}/index.html`, html)
  writeFileSync(`${dir}/credits.html`, credits)
}
console.log(`dist/index.html ${(html.length / 1024).toFixed(0)} KB; credits.html lists ${[...pkgs.keys()].sort().join(', ')}`)
