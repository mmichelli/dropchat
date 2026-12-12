// Bundles src/app.js and inlines it into src/index.html, producing one self-contained dist/index.html.
import {build} from 'esbuild'
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs'

const out = await build({
  entryPoints: ['src/app.js'],
  bundle: true,
  format: 'esm',
  minify: true,
  target: 'es2022',
  write: false,
  legalComments: 'none'
})
const js = out.outputFiles[0].text.replace(/<\/script/gi, '<\\/script')
const font = (pkg, file, family, weights) =>
  `@font-face{font-family:"${family}";font-style:normal;font-weight:${weights};font-display:swap;src:url(data:font/woff2;base64,${readFileSync(`node_modules/@fontsource-variable/${pkg}/files/${file}`).toString('base64')}) format("woff2")}`
const fonts =
  font('bricolage-grotesque', 'bricolage-grotesque-latin-wght-normal.woff2', 'Bricolage Grotesque', '200 800') +
  font('instrument-sans', 'instrument-sans-latin-wght-normal.woff2', 'Instrument Sans', '400 700')
const html = readFileSync('src/index.html', 'utf8').replace('/*__FONTS__*/', () => fonts).replace('/*__APP__*/', () => js)
// dist/ is the working copy; docs/ is what GitHub Pages serves.
for (const dir of ['dist', 'docs']) {
  mkdirSync(dir, {recursive: true})
  writeFileSync(`${dir}/index.html`, html)
}
console.log(`dist/index.html ${(html.length / 1024).toFixed(0)} KB`)
