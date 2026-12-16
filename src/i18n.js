// The page speaks the first language in the browser's list that it knows; otherwise English.
import en from './i18n/en.json'
import dicts from './i18n/all.js'

// Close relatives that have no file of their own.
const ALIAS = {no: 'nb', nn: 'nb', sh: 'bs', cnr: 'bs', 'sr-latn': 'bs', 'pt-br': 'pt'}
const pick = () => {
  for (const l of navigator.languages?.length ? navigator.languages : [navigator.language || 'en']) {
    const full = String(l).toLowerCase()
    const base = full.split('-')[0]
    for (const c of [ALIAS[full.split('-').slice(0, 2).join('-')], full, ALIAS[base], base]) {
      if (c === 'en') return 'en'
      if (c && dicts[c]) return c
    }
  }
  return 'en'
}
export const lang = pick()
const d = dicts[lang] || {}
const fill = (s, v) => (v ? s.replace(/\{(\w+)\}/g, (_, n) => v[n] ?? '') : s)
const own = (o, k) => (Object.hasOwn(o, k) && typeof o[k] === 'string' ? o[k] : null)
export const T = (k, v) => fill(own(d, k) ?? own(en, k) ?? String(k), v)
// For a count: the language's own plural form if it has one, else the general one.
const plural = new Intl.PluralRules(lang)
export const Tn = (k, n, v) => {
  const form = `${k}_${plural.select(n)}`
  return T(own(d, form) != null ? form : `${k}_other`, {n, ...v})
}
export const localise = () => {
  document.documentElement.lang = lang
  if (lang === 'en') return
  document.title = T('page_title')
  for (const n of document.querySelectorAll('[data-t]')) n.textContent = T(n.dataset.t)
  for (const [attr, name] of [['tPh', 'placeholder'], ['tAl', 'aria-label'], ['tTi', 'title']]) {
    for (const n of document.querySelectorAll(`[data-t-${attr.slice(1).toLowerCase()}]`)) n.setAttribute(name, T(n.dataset[attr]))
  }
}
