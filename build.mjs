// Bundles src/app.js and inlines it into src/index.html, producing one self-contained dist/index.html.
import {build} from 'esbuild'
import {existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync} from 'node:fs'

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
const font = (pkg, file, family, weights) =>
  `@font-face{font-family:"${family}";font-style:normal;font-weight:${weights};font-display:swap;src:url(data:font/woff2;base64,${readFileSync(`node_modules/@fontsource-variable/${pkg}/files/${file}`).toString('base64')}) format("woff2")}`
const fonts =
  font('bricolage-grotesque', 'bricolage-grotesque-latin-wght-normal.woff2', 'Bricolage Grotesque', '200 800') +
  font('instrument-sans', 'instrument-sans-latin-wght-normal.woff2', 'Instrument Sans', '400 700')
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
