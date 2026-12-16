import {joinRoom} from 'trystero'
import qrcode from 'qrcode-generator'
import {T, Tn, lang, localise} from './i18n.js'

const APP_ID = 'dropchat.app/v1'
const PIECE = 2 * 1024 * 1024 // bytes per transfer piece; bounds memory use on both sides
const AUTO_MAX = 200 * 1024 * 1024 // a file that downloads by itself is held in memory until it is whole
const ASK = new URLSearchParams(location.search).has('ask')
const PRINT_MAX = 200 * 1024 * 1024 // a file to print is held in memory on the printer's side
const $ = id => document.getElementById(id)
const el = (tag, cls, text) => {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text != null) n.textContent = text
  return n
}

// ---------- room secret ----------

const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'
const newSecret = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(24)), b => ALPHABET[b % ALPHABET.length])
    .join('')
    .replace(/(.{6})(?=.)/g, '$1-')

const parseSecret = s => {
  s = (s || '').trim()
  if (s.includes('#')) s = s.slice(s.indexOf('#') + 1)
  try { s = decodeURIComponent(s) } catch {}
  return /^[A-Za-z0-9_-]{8,128}$/.test(s) ? s : ''
}

// A short code stands in for the link between two devices of one's own. It is short enough to
// guess, so the meeting place is derived slowly: trying them all takes far longer than a code lives.
const newCode = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), b => ALPHABET[b % ALPHABET.length]).join('')
const parseCode = s => {
  s = (s || '').toLowerCase().replace(/[\s-]/g, '')
  return s.length === 8 && [...s].every(c => ALPHABET.includes(c)) ? s : ''
}
const relayCfg = () => {
  const urls = new URLSearchParams(location.search).getAll('relay')
  return urls.length ? {relayConfig: {urls}} : {}
}
const codeRoom = async code => {
  const enc = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', enc.encode(code), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits({name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode('dropchat-code'), iterations: 200000}, key, 320)
  const hex = Array.from(new Uint8Array(bits), b => b.toString(16).padStart(2, '0')).join('')
  return joinRoom({appId: APP_ID, password: hex.slice(40), identity: 'none', ...relayCfg()}, hex.slice(0, 40))
}

const sha256hex = async s => {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return Array.from(new Uint8Array(d), b => b.toString(16).padStart(2, '0')).join('')
}

// ---------- formatting ----------

const fmtBytes = n => {
  const u = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++ }
  return `${n >= 100 || i === 0 ? Math.round(n) : n.toFixed(1)} ${u[i]}`
}
const fmtTime = t => new Date(t).toLocaleTimeString(lang, {hour: '2-digit', minute: '2-digit'})
const unit = (n, u) => new Intl.NumberFormat(lang, {style: 'unit', unit: u, unitDisplay: 'long'}).format(n)
const fmtEta = s => (s > 5400 ? unit(Math.round(s / 3600), 'hour') : s > 50 ? unit(Math.max(1, Math.ceil(s / 60)), 'minute') : unit(Math.max(1, Math.ceil(s / 5) * 5), 'second'))
const ext = name => (name.includes('.') ? name.split('.').pop().slice(0, 4) : 'file')
const hue = id => [...id].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7)

const COLORS = ['#ffb8d9', '#ffc21a', '#9fe3c1', '#ff8a5c', '#b9c6ff', '#d9f24a']
const hash = id => [...id].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 9973, 7)
const colorOf = id => COLORS[hash(id) % COLORS.length]
const avatar = (id, name) => {
  const av = document.createElement('span')
  av.className = 'av s' + (hash(id + 'shape') % 5)
  av.style.background = colorOf(id)
  av.textContent = (name || '?').trim()[0]?.toUpperCase() || '?'
  av.setAttribute('aria-hidden', 'true') // the name stands beside it
  return av
}
const pick = a => a[Math.floor(Math.random() * a.length)]

// ---------- Poof, the mascot: a droplet that is also a little ghost ----------

const poof = () => `<svg class="poof" viewBox="0 0 120 132" aria-hidden="true">
<path d="M62 4 C54 22 18 52 18 88 L18 118 Q28.5 132 39 118 Q49.5 104 60 118 Q70.5 132 81 118 Q91.5 104 102 118 L102 88 C102 54 70 26 62 4 Z" fill="currentColor"/>
<g class="poof-eyes"><g class="poof-pupils"><circle cx="46" cy="84" r="7" fill="#14130f"/><circle cx="76" cy="84" r="7" fill="#14130f"/></g></g>
</svg>`
for (const n of document.querySelectorAll('[data-poof]')) n.innerHTML = poof()
window.addEventListener('pointermove', e => {
  const st = document.documentElement.style
  st.setProperty('--ex', ((e.clientX / innerWidth - 0.5) * 2).toFixed(2))
  st.setProperty('--ey', ((e.clientY / innerHeight - 0.5) * 2).toFixed(2))
})

const hasFiles = e => [...(e.dataTransfer?.types || [])].includes('Files')
// Folders arrive as entries without readable bytes; keep plain files only.
const droppedFiles = e => [...e.dataTransfer.items].filter(i => i.kind === 'file' && !i.webkitGetAsEntry?.()?.isDirectory).map(i => i.getAsFile()).filter(Boolean)
let skipReload = false

// ---------- entry ----------

localise()
const secret = parseSecret(location.hash)
if (secret) enterRoom(secret)
else showLanding()

window.addEventListener('hashchange', () => { if (skipReload) skipReload = false; else location.reload() })

function showLanding() {
  $('landing').hidden = false
  const make = () => { const s = newSecret(); try { sessionStorage.setItem('dropchat:made', s) } catch {} return s }
  $('start').onclick = () => { location.hash = make() }
  const wrong = text => { $('joinInput').setCustomValidity(text); $('joinInput').reportValidity() }
  $('joinForm').onsubmit = async e => {
    e.preventDefault()
    const code = parseCode($('joinInput').value)
    const s = code ? '' : parseSecret($('joinInput').value)
    if (s) return void (location.hash = s)
    if (!code) return wrong(T('bad_link'))
    const go = $('joinForm').querySelector('button')
    go.disabled = true
    let r
    try { r = await codeRoom(code) } catch { go.disabled = false; return wrong(T('offline')) }
    const late = setTimeout(() => { r.leave().catch(() => {}); go.disabled = false; wrong(T('no_such_code')) }, 20000)
    r.makeAction('key').onMessage(got => {
      got = parseSecret(String(got))
      if (!got) return
      clearTimeout(late)
      location.hash = got
    })
  }
  $('joinInput').oninput = () => $('joinInput').setCustomValidity('')
  const landing = $('landing')
  const veil = $('landveil')
  let depth = 0
  const onEnter = e => { if (hasFiles(e)) { depth++; veil.hidden = false } }
  const onLeave = e => { if (hasFiles(e) && --depth <= 0) { depth = 0; veil.hidden = true } }
  const onOver = e => { if (hasFiles(e)) e.preventDefault() }
  const onDrop = e => {
    if (!hasFiles(e)) return
    e.preventDefault()
    depth = 0
    veil.hidden = true
    const files = droppedFiles(e)
    if (!files.length) {
      const was = veil.innerHTML
      veil.replaceChildren(T('no_folders'), el('small', null, T('zip_first')))
      veil.hidden = false
      return void setTimeout(() => { veil.hidden = true; veil.innerHTML = was }, 2600)
    }
    for (const [t, f] of [['dragenter', onEnter], ['dragleave', onLeave], ['dragover', onOver], ['drop', onDrop]]) window.removeEventListener(t, f)
    const s = make()
    skipReload = true
    location.hash = s
    landing.hidden = true
    enterRoom(s, files)
  }
  for (const [t, f] of [['dragenter', onEnter], ['dragleave', onLeave], ['dragover', onOver], ['drop', onDrop]]) window.addEventListener(t, f)
  const art = document.querySelector('#landing .art')
  window.addEventListener('pointermove', e => {
    art.style.setProperty('--mx', (e.clientX / innerWidth - 0.5).toFixed(3))
    art.style.setProperty('--my', (e.clientY / innerHeight - 0.5).toFixed(3))
  })
}

async function enterRoom(secret, firstFiles = []) {
  // Phones start with the chat; the first screen there already has "Copy the link".
  const phone = matchMedia('(max-width: 760px)')
  if (phone.matches) $('panel').classList.add('closed')
  $('room').hidden = false
  const link = location.href.split('#')[0] + '#' + secret
  $('link').value = link
  const qr = qrcode(0, 'M')
  qr.addData(link)
  qr.make()
  $('qr').innerHTML = qr.createSvgTag({cellSize: 4, margin: 0, scalable: true})

  // Whoever pressed "Start a room" in this tab made it; anyone else came in by a link.
  let made = false
  try { made = sessionStorage.getItem('dropchat:made') === secret } catch {}
  // The chat and the name live in this tab's storage, so a reload keeps them. Leaving clears them.
  const KEY = 'dropchat:room:' + secret
  let saved = {}
  try { saved = JSON.parse(sessionStorage.getItem(KEY)) || {} } catch {}
  const kept = Array.isArray(saved.log) ? saved.log.slice(-300) : []
  let keep = () => {}
  const remember = (w, m, t, x, p) => { const k = {w, m, t, x, p}; kept.push(k); if (kept.length > 300) kept.shift(); keep(); return k }
  let looking = !made // a joiner expects someone to be here; give the connection a moment before saying otherwise
  const share = navigator.share && matchMedia('(pointer: coarse)').matches
    ? () => navigator.share({title: 'Dropchat', url: link}).catch(() => {})
    : null

  const log = $('log')
  const nearBottom = () => log.scrollHeight - log.scrollTop - log.clientHeight < 120
  const append = node => {
    const stick = nearBottom()
    log.append(node)
    if (stick) log.scrollTop = log.querySelector('.hero') ? 0 : log.scrollHeight
    return node
  }
  const sys = (text, bad) => { const n = el('div', 'sys' + (bad ? ' bad' : ''), text); if (bad) n.setAttribute('role', 'alert'); return append(n) }
  // Spoken by screen readers only: transfers start and finish here, without the running percentage.
  const announce = text => { $('announce').textContent = ''; setTimeout(() => { $('announce').textContent = text }, 60) }

  if (!window.RTCPeerConnection) {
    setStatus('dead', T('browser_short'))
    sys(T('browser_long'), true)
    return
  }

  // ---------- join ----------

  // The library leaves the room on beforeunload. Listeners run in the order they were added, so this one is added
  // before the room is joined: while a transfer runs it asks first, and keeps the library's listener from running.
  // If the page then really goes, pagehide leaves the room.
  let busy = () => false
  window.addEventListener('beforeunload', e => { if (busy()) { e.preventDefault(); e.returnValue = ''; e.stopImmediatePropagation() } })

  const roomId = (await sha256hex('dropchat-room:' + secret)).slice(0, 40)
  let room
  try {
    room = joinRoom(
      {
        appId: APP_ID,
        password: secret,
        identity: 'none',
        ...relayCfg()
      },
      roomId
    )
  } catch (e) {
    setStatus('dead', T('no_room'))
    sys(T('no_room') + ': ' + e.message, true)
    return
  }

  const A = {
    hello: room.makeAction('hello'),
    msg: room.makeAction('msg'),
    typing: room.makeAction('typing'),
    offer: room.makeAction('offer'),
    unoffer: room.makeAction('unoffer'),
    want: room.makeAction('want'),
    piece: room.makeAction('piece'),
    fin: room.makeAction('fin'),
    stop: room.makeAction('stop'),
    media: room.makeAction('media'),
    ack: room.makeAction('ack'),
    printer: room.makeAction('printer'),
    print: room.makeAction('print'),
    printed: room.makeAction('printed')
  }

  const peers = new Map() // peerId -> {name, ms}
  let myName = (typeof saved.name === 'string' && saved.name.slice(0, 32)) || T('guest', {n: 10 + Math.floor(Math.random() * 90)})
  let myId = 'me'
  $('name').value = myName
  const nameOf = id => peers.get(id)?.name || T('someone')
  const quiet = p => p.catch(() => {})
  // Reasons that travel between people go as keys, so each reads them in their own language.
  const said = why => (typeof why === 'string' && why[0] === '@' ? T(why.slice(1)) : String(why || ''))
  const localStreams = {cam: null, screen: null}
  const tiles = new Map() // `${peerId}:${kind}` -> {node, who, gen}
  const gens = {cam: 0, screen: 0} // the number of the current call / screen share
  let genCount = 0

  // ---------- chat receipts ----------
  // A message is "delivered" to a person only when their page says so. Until then it stays in
  // that person's outbox; if they drop out and come back (same page, same id) it is sent again,
  // and the reader shows each message id once however often it arrives.
  let msgCount = 0
  let msgQueue = Promise.resolve()
  const outbox = new Map() // peerId -> Map(id -> {text, bubble})
  const seenMsgs = new Map() // peerId -> Set of ids already shown
  const held = [] // messages written while nobody was here
  const myFiles = new Map() // id -> {file, info, card}
  const typers = new Map()
  keep = () => {
    try { sessionStorage.setItem(KEY, JSON.stringify({name: myName, log: kept, files: [...myFiles.values()].map(f => f.info.name)})) } catch {}
  }

  function setStatus(kind, text) {
    $('status').className = kind
    $('statusText').textContent = text
  }
  function refreshStatus() {
    const n = peers.size
    const linkEl = $('statusLink')
    linkEl.replaceChildren()
    linkEl.hidden = !n
    if (n) {
      linkEl.append(avatar(myId, myName), el('i', 'cord'))
      for (const [id, p] of [...peers].slice(0, 3)) linkEl.append(avatar(id, p.name))
    }
    if (n) setStatus('live', n === 1 ? T('one_here', {name: nameOf([...peers.keys()][0])}) : Tn('others_here', n))
    else setStatus('', looking ? T('looking') : T('nobody_yet'))
    renderMediaButtons()
    refreshOffers()
  }
  function renderPeople() {
    const ul = $('people')
    ul.replaceChildren()
    const row = (id, name, label, ms) => {
      const li = el('li')
      li.append(avatar(id, name), el('span', 'nm', label), el('span', 'ms', ms))
      ul.append(li)
    }
    $('meAv').replaceChildren(avatar(myId, myName))
    for (const [id, p] of peers) row(id, p.name, p.name, '')
    refreshStatus()
  }

  room.getSelf().then(s => { myId = s.peerId; renderPeople() }).catch(() => {})
  renderPeople()
  const hero = el('div', 'hero')
  const heroTitle = el('h2', null, made ? T('just_you') : T('looking'))
  const heroWhy = el('p')
  const heroBtn = el('button', 'primary', share ? T('share_link') : T('copy_link'))
  const heroNote = el('p', 'copied', '')
  heroBtn.onclick = () => {
    if (share) return void share()
    $('copy').click()
    heroNote.textContent = T('copied')
  }
  heroBtn.hidden = !made
  hero.append(heroTitle, heroBtn, heroNote)
  if (looking) setTimeout(() => {
    if (!looking) return
    looking = false
    heroTitle.textContent = T('nobody_here')
    heroWhy.textContent = T('nobody_why')
    heroBtn.hidden = false
    hero.insertBefore(heroWhy, heroBtn)
    refreshStatus()
  }, 15000)
  if (!kept.length) append(hero)

  room.onPeerJoin(({peerId}) => {
    peers.set(peerId, {name: T('someone'), announced: false})
    looking = false
    // What was written while nobody was here goes to the first person who turns up.
    for (const m of held.splice(0)) {
      m.waiting.add(peerId)
      if (!outbox.has(peerId)) outbox.set(peerId, new Map())
      outbox.get(peerId).set(m.id, m)
      m.holdNote.remove()
      delete m.kept.h
      keep()
    }
    renderPeople()
    hero.remove()
    if (peers.size === 1 && phone.matches) { $('panel').classList.add('closed'); panelState() } // phones: show the chat once someone is here
    quiet(A.hello.send({name: myName}, {target: peerId}))
    for (const f of myFiles.values()) quiet(A.offer.send(f.info, {target: peerId}))
    if (sharingPrinter) quiet(A.printer.send({on: true}, {target: peerId}))
    // Same person back after a drop: send again, oldest first, whatever they never confirmed.
    for (const m of outbox.get(peerId)?.values() || []) sendMsg(m, [peerId])
    for (const [kind, stream] of Object.entries(localStreams)) {
      if (stream) quiet(room.addStream(stream, {target: peerId, metadata: {kind, gen: gens[kind]}}))
    }
  }, {replay: true})

  room.onPeerLeave(({peerId}) => {
    const p = peers.get(peerId)
    if (!p) return
    sys(T('left', {name: p.name}))
    peers.delete(peerId)
    renderPeople()
    clearTimeout(typers.get(peerId))
    if (typers.delete(peerId)) renderTyping()
    for (const m of outbox.get(peerId)?.values() || []) { m.missed.set(peerId, p.name); renderMissed(m) }
    for (const r of [...recvs.values()]) if (r.peerId === peerId) failRecv(r, T('sender_left'), false, true)
    for (const c of offerCards.values()) if (c.peerId === peerId && !c.done) c.gone()
    for (const key of [...tiles.keys()]) if (key.startsWith(peerId + ':')) removeTile(key)
    if (printers.delete(peerId)) renderPrintButtons()
    for (const ask of [...asks.values()]) if (ask.printerId === peerId) ask.settle(false, T('left_before_print', {name: p.name}))
    for (const job of [...jobs.values()]) if (job.peerId === peerId) job.gone()
  })

  A.hello.onMessage(({name}, {peerId}) => {
    const p = peers.get(peerId)
    if (!p) return
    name = String(name || '').slice(0, 32).trim() || T('someone')
    if (!p.announced) append(el('div', 'sys arrive', T('arrived', {name})))
    else if (p.name !== name) sys(T('renamed', {old: p.name, name}))
    p.name = name
    p.announced = true
    renderPeople()
    for (const [key, t] of tiles) if (key.startsWith(peerId + ':')) t.who.textContent = tileLabel(peerId, key.split(':')[1])
    if (printers.has(peerId)) renderPrintButtons()
  })

  const ERR = {
    'peer-connect-failed': T('no_connect'),
    'relay-failed': T('offline'),
    'decrypt-failed': T('wrong_link'),
    'room-full': T('room_full')
  }
  const seenErr = new Set()
  room.onError(err => {
    if (seenErr.has(err.code)) return
    seenErr.add(err.code)
    setTimeout(() => seenErr.delete(err.code), 30000)
    if (ERR[err.code]) sys(ERR[err.code], true)
    if (err.code === 'relay-failed') setStatus('dead', T('no_connection'))
  })

  // ---------- chat ----------

  const linkify = (node, text) => {
    const re = /https?:\/\/[^\s<>"']+/g
    let last = 0
    for (const m of text.matchAll(re)) {
      node.append(text.slice(last, m.index))
      const a = el('a', null, m[0])
      a.href = m[0]
      a.target = '_blank'
      a.rel = 'noopener noreferrer'
      node.append(a)
      last = m.index + m[0].length
    }
    node.append(text.slice(last))
  }
  const bubble = (who, mine, ts, peerId) => {
    const m = el('div', 'msg' + (mine ? ' me' : ''))
    if (peerId) m.style.setProperty('--c', colorOf(peerId))
    m.append(el('div', 'meta', `${mine ? T('you') : who} · ${fmtTime(ts)}`))
    const b = el('div', 'bubble')
    m.append(b)
    m.big = () => b.classList.add('big')
    b.msg = m
    append(m)
    return b
  }

  const EMOJI_ONLY = /^(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\uFE0F|\u200D|\s)+$/u
  const say = (b, text) => {
    if (text.length <= 16 && EMOJI_ONLY.test(text)) b.classList.add('big')
    linkify(b, text)
  }
  for (const k of kept) {
    const b = bubble(String(k.w), !!k.m, k.t, k.p)
    say(b, String(k.x))
    if (!k.h || !k.m) continue
    // Written while alone and never sent: it waits again.
    const m = {id: ++msgCount, text: String(k.x), bubble: b, waiting: new Set(), missed: new Map(), note: null, kept: k}
    m.holdNote = el('div', 'meta', T('not_sent'))
    b.msg.append(m.holdNote)
    held.push(m)
  }
  if (Array.isArray(saved.files) && saved.files.length) sys(T('off_offer', {files: saved.files.join(', ')}))
  keep()

  // Hand a message to the people still waiting for it. One at a time, in order, so a short
  // message can never pass a long one on the way.
  // A send waits its turn for the people as they are now. Someone who drops and comes back
  // while it waits is skipped: their return queues everything they are owed, oldest first,
  // and this one must not get there ahead of an older one.
  function sendMsg(m, to) {
    const then = to.map(id => peers.get(id))
    msgQueue = msgQueue.then(() => {
      const target = to.filter((id, i) => peers.get(id) === then[i] && m.waiting.has(id))
      return target.length ? A.msg.send({id: m.id, text: m.text}, {target}) : null
    }).catch(() => {})
  }
  function renderMissed(m) {
    for (const id of [...m.missed.keys()]) if (!m.waiting.has(id)) m.missed.delete(id)
    const names = [...m.missed.values()]
    if (!names.length) { m.note?.remove(); m.note = null; return }
    if (!m.note) { m.note = el('div', 'meta missed'); m.bubble.msg.append(m.note) }
    m.note.textContent = T('maybe_missed', {names: names.join(', ')})
  }
  A.ack.onMessage((id, {peerId}) => {
    const m = outbox.get(peerId)?.get(id)
    if (!m) return
    outbox.get(peerId).delete(id)
    m.waiting.delete(peerId)
    renderMissed(m)
  })

  A.msg.onMessage((data, {peerId}) => {
    if (typeof data?.text !== 'string' || !peers.has(peerId)) return
    if (data.id != null) {
      quiet(A.ack.send(data.id, {target: peerId})) // also for a repeat: the first receipt may have been lost
      if (!seenMsgs.has(peerId)) seenMsgs.set(peerId, new Set())
      if (seenMsgs.get(peerId).has(data.id)) return
      seenMsgs.get(peerId).add(data.id)
    }
    say(bubble(nameOf(peerId), false, Date.now(), peerId), data.text.slice(0, 20000))
    remember(nameOf(peerId), false, Date.now(), data.text.slice(0, 20000), peerId)
    typers.delete(peerId)
    renderTyping()
    if (document.hidden) flashTitle()
  })

  $('composer').onsubmit = e => {
    e.preventDefault()
    const text = $('text').value.trim()
    if (!text) return
    $('text').value = ''
    const b = bubble('', true, Date.now())
    say(b, text)
    const k = remember('', true, Date.now(), text)
    log.scrollTop = log.scrollHeight
    const m = {id: ++msgCount, text, bubble: b, waiting: new Set(peers.keys()), missed: new Map(), note: null, kept: k}
    if (!peers.size) {
      k.h = 1
      keep()
      m.holdNote = el('div', 'meta', T('not_sent'))
      b.msg.append(m.holdNote)
      return void held.push(m)
    }
    for (const id of m.waiting) {
      if (!outbox.has(id)) outbox.set(id, new Map())
      outbox.get(id).set(m.id, m)
    }
    sendMsg(m, [...m.waiting])
  }

  let lastTyping = 0
  $('text').oninput = () => {
    if (peers.size && Date.now() - lastTyping > 2000) {
      lastTyping = Date.now()
      quiet(A.typing.send(1))
    }
  }
  A.typing.onMessage((_, {peerId}) => {
    clearTimeout(typers.get(peerId))
    typers.set(peerId, setTimeout(() => { typers.delete(peerId); renderTyping() }, 3500))
    renderTyping()
  })
  function renderTyping() {
    const names = [...typers.keys()].map(nameOf)
    $('typing').textContent = names.length ? T(names.length > 1 ? 'typing_many' : 'typing_one', {names: names.join(', ')}) : ''
  }

  const baseTitle = document.title
  // A soft note for what arrives while the tab is in the background. Browsers allow sound only
  // after a touch or a key, so the first of either gets it ready.
  let audio
  let silent = false
  try { silent = localStorage.getItem('dropchat:silent') === '1' } catch {}
  const soundState = () => { $('soundBtn').textContent = silent ? T('sound_off') : T('sound_on'); $('soundBtn').setAttribute('aria-pressed', String(!silent)) }
  $('soundBtn').onclick = () => {
    silent = !silent
    try { localStorage.setItem('dropchat:silent', silent ? '1' : '0') } catch {}
    soundState()
  }
  soundState()
  const wake = () => { try { audio ||= new AudioContext(); audio.resume() } catch {} }
  window.addEventListener('pointerdown', wake)
  window.addEventListener('keydown', wake)
  function flashTitle() {
    document.title = '• ' + T('new_in')
    if (!audio || silent) return
    try {
      const t = audio.currentTime
      const o = audio.createOscillator()
      const g = audio.createGain()
      o.frequency.value = 660
      g.gain.setValueAtTime(0.0001, t)
      g.gain.exponentialRampToValueAtTime(0.08, t + 0.02)
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3)
      o.connect(g).connect(audio.destination)
      o.start(t)
      o.stop(t + 0.32)
    } catch {}
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) document.title = baseTitle })

  let nameTimer
  $('name').oninput = () => {
    clearTimeout(nameTimer)
    nameTimer = setTimeout(() => {
      myName = $('name').value.trim().slice(0, 32) || myName
      keep()
      renderPeople()
      quiet(A.hello.send({name: myName}))
    }, 500)
  }

  // ---------- live transfer view: who is sending to whom, and that both tabs must stay open ----------

  function wire(fromId, toId, fileName) {
    // Desktop: transfers live in the right-hand panel. Phones: above the chat, since the panel is usually closed.
    const host = $('wires')
    const phone = matchMedia('(max-width: 760px)').matches
    if (phone && host.parentNode !== $('chat')) $('chat').insertBefore(host, $('log'))
    if (!phone && host.parentNode !== $('panel')) $('panel').prepend(host)

    const sending = fromId === myId
    const who = id => (id === myId ? T('you') : nameOf(id))
    const node = el('div', 'wire')

    // Two circles: the sender's shrinks while the receiver's grows, so the file visibly moves from one person to the other.
    const stage = el('div', 'stage')
    const a = el('div', 'ball from')
    const b = el('div', 'ball to')
    stage.append(a, b)
    for (let i = 0; i < 4; i++) {
      const bit = el('i', 'bit')
      bit.style.animationDelay = `${-i * 0.35}s`
      stage.append(bit)
    }
    const names = el('div', 'names')
    names.append(el('span', null, who(fromId)), el('span', null, who(toId)))
    const pct = el('div', 'pct')
    const num = el('span', null, '0')
    pct.append(num, el('sup', null, '%'))
    const fname = el('div', 'fname', fileName)
    const meta = el('div', 'meta', T('starting'))
    const keep = el('div', 'keep', T('keep_open'))
    node.append(stage, names, pct, fname, meta, keep)
    host.append(node)
    host.hidden = false
    announce(sending ? T('a_sending', {file: fileName, name: who(toId)}) : T('a_receiving', {file: fileName, name: who(fromId)}))
    const place = f => {
      f = Math.max(0, Math.min(1, f))
      node.style.setProperty('--a', (26 + 94 * Math.sqrt(1 - f)).toFixed(1) + 'px')
      node.style.setProperty('--b', (26 + 94 * Math.sqrt(f)).toFixed(1) + 'px')
      return f
    }
    place(0)
    return {
      set(f, text) {
        num.textContent = Math.floor(place(f) * 100)
        meta.textContent = text.split(' · ').slice(1).join(' · ').replace(/^./u, c => c.toLocaleUpperCase(lang)) || (sending ? T('sending') : T('receiving'))
      },
      done(ok, text) {
        node.classList.add(ok ? 'ok' : 'bad')
        if (ok) place(1)
        pct.textContent = ok ? T('done') : T('stopped')
        meta.textContent = text
        announce(ok ? T(sending ? 'a_delivered' : 'a_arrived', {file: fileName}) : T('a_stopped', {file: fileName}) + ' ' + text)
        keep.textContent = ok ? '' : T('didnt_make_it')
        setTimeout(() => { node.remove(); host.hidden = !host.children.length }, ok ? 7000 : 9000)
      }
    }
  }

  // ---------- files: offering and sending ----------

  const sends = new Map() // transferId -> AbortController

  function fileCard(b, info) {
    const card = el('div', 'file')
    const top = el('div', 'top')
    const txt = el('div')
    txt.append(el('div', 'name', info.name), el('div', 'size', fmtBytes(info.size)))
    top.append(el('div', 'ico', ext(info.name)), txt)
    const acts = el('div', 'acts')
    card.append(top, acts)
    b.append(card)
    return {card, acts}
  }
  const progressRow = label => {
    const row = el('div', 'sendrow')
    const lab = el('div', null, label)
    const bar = el('div', 'bar')
    const fill = el('i')
    bar.append(fill)
    row.append(lab, bar)
    return {row, lab, bar, set: f => { fill.style.width = `${Math.min(100, f * 100).toFixed(1)}%` }}
  }
  const meter = (size, from = 0) => {
    let t0 = performance.now(), b0 = from, rate = 0
    return done => {
      const t = performance.now()
      if (t - t0 > 700) {
        const r = ((done - b0) * 1000) / (t - t0)
        rate = rate ? rate * 0.6 + r * 0.4 : r
        t0 = t
        b0 = done
      }
      const pct = size ? Math.floor((done / size) * 100) : 100
      return rate > 0 && done < size ? `${pct}% · ${T('eta', {time: fmtEta((size - done) / rate)})}` : `${pct}%`
    }
  }

  const idleText = () => (peers.size ? T('ready') : T('nobody_here_yet'))
  function refreshOffers() { for (const f of myFiles.values()) if (f.idle) f.state.textContent = idleText() }
  function offerFiles(list) {
    for (const file of list) {
      const info = {id: crypto.randomUUID(), name: file.name || 'file', size: file.size, type: file.type || ''}
      const {card, acts} = fileCard(bubble('', true, Date.now()), info)
      const state = el('span', 'state', idleText())
      const remove = el('button', 'quiet', T('take_back'))
      acts.append(state, remove)
      const entry = {file, info, card, state, idle: true, printRow: el('div', 'printrow')}
      card.append(entry.printRow)
      myFiles.set(info.id, entry)
      keep()
      renderPrintButtons(entry)
      remove.onclick = () => {
        myFiles.delete(info.id)
        keep()
        for (const ac of sends.values()) if (ac.file === info.id) { ac.taken = true; ac.abort() }
        remove.remove()
        for (const ask of entry.asks || []) ask.settle(false, T('taken_back'))
        entry.printRow.remove()
        entry.idle = false
        state.textContent = T('taken_back')
        quiet(A.unoffer.send({id: info.id}))
      }
      quiet(A.offer.send(info))
    }
    log.scrollTop = log.scrollHeight
  }

  A.want.onMessage(async (data, {peerId}) => {
    const t = String(data?.t || '')
    const f = myFiles.get(data?.id)
    if (!t) return
    if (!f) return void quiet(A.fin.send({t, ok: false, why: '@sender_took_back'}, {target: peerId}))
    const ac = new AbortController()
    ac.file = f.info.id
    ac.peer = peerId
    sends.set(t, ac)
    const who = nameOf(peerId)
    const pr = progressRow(T('sending_to', {name: who}) + '…')
    f.card.append(pr.row)
    f.idle = false
    f.state.textContent = ''
    const size = f.file.size
    // The receiver may already have the start of the file from a transfer that broke off.
    const from = Number.isSafeInteger(data.from) && data.from > 0 && data.from <= size ? data.from : 0
    const rate = meter(size, from)
    const w = wire(myId, peerId, f.info.name)
    try {
      for (let off = from; off < size; off += PIECE) {
        const buf = await f.file.slice(off, off + PIECE).arrayBuffer()
        await A.piece.send(buf, {
          target: peerId,
          metadata: {t},
          signal: ac.signal,
          onProgress: p => {
            const done = off + p * buf.byteLength
            pr.set(done / size)
            const txt = rate(done)
            pr.lab.textContent = `${T('sending_to', {name: who})} · ${txt}`
            w.set(done / size, txt)
          }
        })
      }
      await A.fin.send({t, ok: true}, {target: peerId})
      pr.set(1)
      pr.bar.remove()
      pr.lab.textContent = T('sent_to', {name: who})
      w.done(true, T('delivered'))
    } catch (e) {
      pr.bar.remove()
      const why =
        ac.taken ? T('you_took_back') :
        ac.disk ? T('couldnt_save_peer', {name: who}) :
        e?.kind === 'aborted' || e?.kind === 'rejected' ? T('peer_cancelled', {name: who}) :
        e?.kind === 'disconnected' ? T('peer_left_mid', {name: who}) :
        e?.name === 'NotReadableError' || e?.name === 'NotFoundError' ? T('file_moved') :
        T('couldnt_send', {name: who})
      pr.lab.textContent = why
      w.done(false, why)
      if (ac.taken) quiet(A.fin.send({t, ok: false, why: '@sender_took_back'}, {target: peerId}))
      else if (e?.kind !== 'aborted' && e?.kind !== 'rejected' && e?.kind !== 'disconnected') quiet(A.fin.send({t, ok: false, why: '@sender_cant_read'}, {target: peerId}))
    } finally {
      sends.delete(t)
    }
  })
  A.stop.onMessage((data, {peerId}) => {
    const ac = sends.get(String(data?.t))
    if (ac?.peer !== peerId) return
    ac.disk = !!data.disk
    ac.abort()
  })

  // ---------- files: receiving ----------

  const offerCards = new Map() // file id -> card controller
  const recvs = new Map() // transferId -> receive state
  const canStream = 'showSaveFilePicker' in window

  async function openSink(info) {
    if (canStream) {
      const handle = await window.showSaveFilePicker({suggestedName: info.name})
      const w = await handle.createWritable()
      return {
        disk: true,
        write: bytes => w.write(bytes),
        close: () => w.close(),
        abort: () => w.abort().catch(() => {})
      }
    }
    return memorySink(info)
  }
  function memorySink(info) {
    let parts = []
    return {
      disk: false,
      write: async bytes => { parts.push(new Blob([bytes])) },
      close: async () => {
        const blob = new Blob(parts, {type: info.type || 'application/octet-stream'})
        parts = []
        return URL.createObjectURL(blob)
      },
      abort: async () => { parts = [] }
    }
  }

  A.offer.onMessage((info, {peerId}) => {
    if (!info || typeof info.id !== 'string') return
    const known = offerCards.get(info.id)
    // Their connection dropped and came back: the same file is offered again, so its card works again.
    if (known) return void (known.peerId === peerId && known.away && known.back())
    info = {id: info.id, name: String(info.name || 'file').replace(/[\/\\\0]/g, '_').slice(0, 255), size: Math.max(0, Number(info.size) || 0), type: String(info.type || '').slice(0, 100)}
    const {card, acts} = fileCard(bubble(nameOf(peerId), false, Date.now(), peerId), info)
    const state = el('span', 'state')
    const save = el('button', 'primary', T('download'))
    const cancel = el('button', null, T('cancel'))
    cancel.hidden = true
    acts.append(save, cancel, state)
    const pr = progressRow('')
    pr.lab.remove()
    pr.row.hidden = true
    card.append(pr.row)
    if (!canStream && info.size > 1.5 * 1024 ** 3) {
      card.append(el('div', 'state', T('too_big')))
    }
    const ctl = {
      peerId, info, done: false, partial: null, busy: false,
      gone() {
        ctl.away = true
        save.disabled = true
        if (!ctl.done && !ctl.partial) { state.className = 'state'; state.textContent = T('gone') }
        renderAll()
      },
      // The sender took the file back: what was kept of it is no use any more.
      drop() {
        const kept = ctl.partial
        ctl.partial = null
        kept?.then(p => p?.sink.abort())
        if (kept) { save.textContent = T('download'); state.className = 'state' }
      },
      back() {
        ctl.away = false
        save.disabled = false
        if (ctl.partial) ctl.resume()
        else if (!ctl.done) state.textContent = ''
        renderAll()
      },
      // Carry on from the last byte that was written, into the same file.
      async resume() {
        const kept = ctl.partial
        ctl.partial = null
        const p = await kept
        if (!p || !peers.has(peerId) || ctl.away) { p?.sink.abort(); save.textContent = T('try_again'); return }
        ctl.pull(p.sink, undefined, p.got)
      }
    }
    offerCards.set(info.id, ctl)
    renderAll()
    if (document.hidden) flashTitle()
    // Just the two of you: the file is meant for you, so it comes without asking, if memory can hold it.
    // (?ask in the address keeps the Download button.)
    if (!ASK && peers.size === 1 && info.size <= AUTO_MAX) queueMicrotask(() => { if (!ctl.done && !ctl.away && peers.has(peerId)) ctl.pull(memorySink(info)) })

    cancel.onclick = () => {
      const r = [...recvs.values()].find(r => r.info.id === info.id)
      if (r) failRecv(r, T('cancelled'))
    }
    save.onclick = async () => {
      if (ctl.partial) return void ctl.resume()
      let sink
      try { sink = await openSink(info) } catch (e) {
        if (e?.name !== 'AbortError') { state.className = 'state bad'; state.textContent = T('cant_save_there') }
        return
      }
      if (!peers.has(peerId)) { sink.abort(); return ctl.gone() }
      ctl.pull(sink)
    }
    // Fetches the file into `sink`. A print job passes `after`, which gets the result instead of a download.
    ctl.pull = (sink, after, from = 0) => {
      const t = crypto.randomUUID()
      let finished
      const r = {
        t, info, peerId, sink, after, ctl, got: from, gates: 0, fin: false, shown: 0, chain: Promise.resolve(), over: false, rate: meter(info.size, from),
        finished: new Promise(res => { finished = res }),
        ui(text, cls) { state.className = 'state' + (cls ? ' ' + cls : ''); state.textContent = text },
        progress(done) {
          if (done < r.shown) return
          r.shown = done
          pr.set(info.size ? done / info.size : 1)
          const txt = r.rate(done)
          r.ui(txt)
          r.wire.set(info.size ? done / info.size : 1, txt)
        },
        end(ok, text, url) {
          r.over = true
          recvs.delete(t)
          if (!after) ctl.busy = false
          finished(ok)
          pr.row.hidden = true
          cancel.hidden = true
          save.hidden = false
          r.wire.done(ok, ok ? (r.after ? T('ready_to_print') : T('all_yours')) : text)
          if (r.after) { r.ui(ok ? '' : text, ok ? '' : 'bad'); return r.after(ok, text, url) }
          save.textContent = ok ? T('download_again') : ctl.partial ? T('resume') : T('try_again')
          r.ui(ctl.partial && info.size ? `${text} ${T('kept', {pct: Math.floor((r.got / info.size) * 100)})}` : text, ok ? 'ok' : 'bad')
          if (ok) ctl.done = true
          renderAll()
          if (url) {
            const a = el('a')
            a.href = url
            a.download = info.name
            a.click()
            if (/^image\/(png|jpeg|gif|webp)$/.test(info.type)) {
              const img = el('img', 'preview')
              img.src = url
              img.alt = info.name
              card.append(img)
            } else setTimeout(() => URL.revokeObjectURL(url), 60000)
          }
        }
      }
      r.wire = wire(peerId, myId, info.name)
      recvs.set(t, r)
      if (!after) ctl.busy = true
      renderAll()
      save.hidden = true
      cancel.hidden = false
      pr.row.hidden = false
      pr.set(info.size ? from / info.size : 0)
      r.ui(from ? T('resuming') : T('starting'))
      A.want.send({id: info.id, t, from}, {target: peerId}).catch(() => failRecv(r, T('cant_reach_sender'), false, true))
      return r
    }
    ctl.card = card
  })

  A.unoffer.onMessage((data, {peerId}) => {
    const c = offerCards.get(data?.id)
    if (c && c.peerId === peerId) { c.drop(); c.gone() }
    jobs.get(`${peerId}:${data?.id}`)?.gone()
  })

  // `keep`: the transfer broke off through no fault of the file or the disk. What is written stays, and the
  // download carries on from there when the sender is back, or when "Carry on" is pressed.
  function failRecv(r, text, told, keep) {
    if (r.over) return
    // The sender may still be sending: tell it to stop, unless it ended the transfer itself or has left.
    if (!told && peers.has(r.peerId)) quiet(A.stop.send({t: r.t, disk: /save|saving/.test(text)}, {target: r.peerId}))
    if (keep && !r.after) {
      r.over = true // no new piece is let in; the ones already being written finish first
      r.ctl.partial = r.chain.then(() => (r.broken ? (r.sink.abort(), null) : {sink: r.sink, got: r.got}))
    } else r.sink.abort()
    r.end(false, text)
  }

  // ---------- several files waiting: fetch them one after the other ----------

  const pending = () => [...offerCards.values()].filter(c => !c.done && !c.away && !c.busy && !c.partial)
  function renderAll() {
    const n = pending().length
    $('allbar').hidden = n < 2
    $('allBtn').textContent = T('download_all', {n})
  }
  $('allBtn').onclick = async () => {
    const list = pending()
    let dir = null
    if (canStream && window.showDirectoryPicker) {
      try { dir = await window.showDirectoryPicker({mode: 'readwrite'}) } catch { return }
    }
    const used = new Set()
    for (const c of list) {
      if (c.done || c.away || c.busy || !peers.has(c.peerId)) continue
      let sink
      try {
        if (dir) {
          let name = c.info.name
          for (let i = 2; used.has(name); i++) name = c.info.name.replace(/(\.[^.]*)?$/, ` (${i})$1`)
          used.add(name)
          const w = await (await dir.getFileHandle(name, {create: true})).createWritable()
          sink = {disk: true, write: b => w.write(b), close: () => w.close(), abort: () => w.abort().catch(() => {})}
        } else sink = memorySink(c.info)
      } catch { continue }
      await c.pull(sink).finished
    }
  }
  async function finishRecv(r) {
    if (r.over) return
    r.over = true
    try {
      const url = await r.sink.close()
      r.end(true, r.after ? T('got_it') : r.sink.disk ? T('saved') : T('in_downloads'), url)
    } catch {
      r.over = false
      failRecv(r, T('cant_finish_saving'))
    }
  }

  // Hold the next piece until earlier ones are written, so a slow disk never piles pieces up in memory.
  A.piece.onReceive(async ({metadata, peerId}) => {
    const r = recvs.get(metadata?.t)
    if (!r || r.peerId !== peerId) return false
    r.gates++
    await r.chain
    if (r.over) r.gates--
    return !r.over
  })
  A.piece.onReceiveProgress((p, {metadata}) => {
    const r = recvs.get(metadata?.t)
    if (r && !r.over) r.progress(r.got + p * Math.min(PIECE, r.info.size - r.got))
  })
  A.piece.onMessage((bytes, {metadata, peerId}) => {
    const r = recvs.get(metadata?.t)
    if (!r || r.peerId !== peerId || r.over) return
    r.chain = r.chain
      .then(() => r.sink.write(bytes))
      .then(() => {
        r.got += bytes.byteLength
        r.gates--
        r.progress(r.got)
        if (r.got > r.info.size) failRecv(r, T('damaged'))
        else settleRecv(r)
      })
      .catch(() => { r.broken = true; failRecv(r, T('disk_full')) })
  })
  // The sender's "that was all" can be handled before a small last piece is through its gate (a small message is not
  // held back behind one that waits), so the count is judged only once no piece is on its way in.
  function settleRecv(r) {
    if (!r.fin || r.over) return
    if (r.got === r.info.size) finishRecv(r)
    else if (r.gates <= 0) failRecv(r, T('only_part'), false, true)
  }
  A.fin.onMessage((data, {peerId}) => {
    const r = recvs.get(String(data?.t))
    if (!r || r.peerId !== peerId) return
    if (!data.ok) return failRecv(r, (data.why ? said(data.why) : T('sender_stopped')).slice(0, 200), true)
    r.chain.then(() => {
      r.fin = true
      settleRecv(r)
    })
  })

  // ---------- printing: share the printer next to you; others ask it to print their PDFs and pictures ----------

  let sharingPrinter = false
  const printers = new Set() // peerIds that share a printer
  const asks = new Map() // `${printerId}:${fileId}` -> my request to someone's printer
  const jobs = new Map() // `${peerId}:${fileId}` -> someone's request to my printer
  const printable = info =>
    info.size > 0 && info.size <= PRINT_MAX &&
    (/^(application\/pdf|image\/(png|jpeg|gif|webp))$/.test(info.type) || /\.(pdf|png|jpe?g|gif|webp)$/i.test(info.name))

  // What a file really is, from its first bytes: the name and type its sender gives are not trusted.
  const sniff = b => {
    const at = (i, sig) => sig.every((x, k) => b[i + k] === x)
    for (let i = 0; i + 5 <= b.length; i++) if (at(i, [0x25, 0x50, 0x44, 0x46, 0x2d])) return 'application/pdf'
    if (at(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png'
    if (at(0, [0xff, 0xd8, 0xff])) return 'image/jpeg'
    if (at(0, [0x47, 0x49, 0x46, 0x38])) return 'image/gif'
    if (at(0, [0x52, 0x49, 0x46, 0x46]) && at(8, [0x57, 0x45, 0x42, 0x50])) return 'image/webp'
    return ''
  }

  // The browser's own viewer prints the file from an off-screen frame of normal size (some viewers draw nothing without one).
  function sheet(url, type, name) {
    const f = el('iframe', 'sheet')
    f.title = name
    f.tabIndex = -1
    f.setAttribute('aria-hidden', 'true')
    if (type === 'application/pdf') f.src = url
    else f.srcdoc = `<!DOCTYPE html><title></title><style>@page{margin:10mm}html,body{margin:0;height:100%}img{display:block;width:100%;height:100%;object-fit:contain}</style><img src="${url}" alt="">`
    document.body.append(f)
    return f
  }
  function printSheet(f, url) {
    try {
      f.contentWindow.focus()
      f.contentWindow.print()
      return true
    } catch {
      window.open(url, '_blank', 'noopener')
      return false
    }
  }

  function renderPrintButtons(only) {
    for (const entry of only ? [only] : myFiles.values()) {
      for (const b of entry.printRow.querySelectorAll('button')) b.remove()
      if (!printable(entry.info)) continue
      for (const id of printers) {
        const ask = asks.get(`${id}:${entry.info.id}`)
        if (ask && !ask.over) continue
        const b = el('button', null, T('print_at', {name: nameOf(id)}))
        b.onclick = () => askToPrint(entry, id)
        entry.printRow.prepend(b)
      }
    }
  }

  function askToPrint(entry, printerId) {
    const key = `${printerId}:${entry.info.id}`
    const who = nameOf(printerId)
    asks.get(key)?.line.remove()
    const line = el('div', 'state', T('asked_print', {name: who}))
    entry.printRow.append(line)
    const ask = {
      printerId, line, over: false,
      settle(ok, text) {
        if (ask.over) return
        ask.over = true
        line.className = 'state ' + (ok ? 'ok' : 'bad')
        line.textContent = text
        announce(text)
        if (myFiles.has(entry.info.id)) renderPrintButtons(entry)
      }
    }
    entry.asks = [...(entry.asks || []), ask]
    asks.set(key, ask)
    renderPrintButtons(entry)
    A.print.send({id: entry.info.id}, {target: printerId}).catch(() => ask.settle(false, T('cant_reach', {name: who})))
  }

  A.printed.onMessage((data, {peerId}) => {
    const ask = asks.get(`${peerId}:${data?.id}`)
    if (!ask) return
    const who = nameOf(peerId)
    const why = said(data.why).slice(0, 200)
    ask.settle(!!data.ok, data.ok ? T('printed_at', {name: who}) : T('didnt_print', {name: who}) + (why ? ' ' + why : ''))
  })

  A.printer.onMessage((data, {peerId}) => {
    if (!peers.has(peerId)) return
    const on = data?.on === true
    if (on === printers.has(peerId)) return
    if (on) printers.add(peerId)
    else printers.delete(peerId)
    const who = nameOf(peerId)
    sys(T(on ? 'peer_shares' : 'peer_unshares', {name: who}))
    renderPrintButtons()
  })

  A.print.onMessage((data, {peerId}) => {
    const id = String(data?.id || '')
    const key = `${peerId}:${id}`
    const ctl = offerCards.get(id)
    const no = why => quiet(A.printed.send({id, ok: false, why}, {target: peerId}))
    if (!sharingPrinter) return no('@not_shared')
    if (!ctl || ctl.peerId !== peerId || ctl.away) return no('@file_not_there')
    if (jobs.has(key)) return
    if (!printable(ctl.info)) return no('@only_pdf')
    jobs.set(key, printJob(ctl, key))
    if (document.hidden) flashTitle()
  })

  // A request to my printer, shown on the card of the file. Nothing prints until I press Print.
  function printJob(ctl, key) {
    const {peerId, info} = ctl
    const id = info.id
    const who = nameOf(peerId)
    const box = el('div', 'printjob')
    const line = el('div', 'state', T('wants_print', {name: who}))
    const acts = el('div', 'acts')
    const yes = el('button', 'primary', T('accept'))
    const no = el('button', null, T('decline'))
    acts.append(yes, no)
    box.append(line, acts)
    ctl.card.append(box)
    log.scrollTop = log.scrollHeight
    announce(T('a_wants_print', {name: who, file: info.name}))
    let frame, url, r
    const job = {peerId, over: false}
    const close = () => {
      job.over = true
      jobs.delete(key)
      acts.replaceChildren()
      frame?.remove()
      if (url) URL.revokeObjectURL(url)
      if (r && !r.over) failRecv(r, T('stopped'))
    }
    const finish = (ok, why, text) => {
      if (job.over) return
      close()
      quiet(A.printed.send({id, ok, ...(why ? {why} : {})}, {target: peerId}))
      line.className = 'state' + (ok ? ' ok' : '')
      line.textContent = text
    }
    job.gone = () => {
      if (job.over) return
      close()
      line.className = 'state'
      line.textContent = T('not_printed')
    }
    job.unshare = () => finish(false, '@not_shared', T('not_printed'))
    no.onclick = () => finish(false, '', T('declined'))
    yes.onclick = () => {
      if (!peers.has(peerId)) return job.gone()
      if ([...recvs.values()].some(x => x.info.id === id)) return void (line.textContent = T('wants_print_wait', {name: who}))
      acts.replaceChildren()
      line.textContent = T('fetching')
      r = ctl.pull(memorySink(info), async (ok, text, got) => {
        if (job.over) { if (got) URL.revokeObjectURL(got); return }
        if (!ok) return finish(false, '@didnt_reach_printer', `${T('didnt_arrive')} ${text}`)
        const blob = await fetch(got).then(x => x.blob())
        URL.revokeObjectURL(got)
        if (job.over) return
        const type = sniff(new Uint8Array(await blob.slice(0, 1024).arrayBuffer()))
        if (!type) return finish(false, '@isnt_pdf', T('not_pdf'))
        url = URL.createObjectURL(new Blob([blob], {type}))
        frame = sheet(url, type, info.name)
        line.textContent = T('ready_to_print')
        const go = el('button', 'primary', T('print'))
        const skip = el('button', null, T('dont_print'))
        acts.replaceChildren(go, skip)
        skip.onclick = () => finish(false, '', T('not_printed'))
        go.onclick = () => {
          const shown = printSheet(frame, url)
          line.textContent = shown ? T('did_it_print') : T('new_tab_print')
          const done = el('button', 'primary', T('it_printed'))
          const again = el('button', null, T('print_again'))
          const fail = el('button', null, T('it_didnt_print'))
          acts.replaceChildren(done, again, fail)
          done.onclick = () => finish(true, '', T('printed'))
          again.onclick = go.onclick
          fail.onclick = () => finish(false, '@printer_failed', T('not_printed'))
        }
      })
    }
    return job
  }

  $('printerBtn').onclick = () => {
    sharingPrinter = !sharingPrinter
    if (!sharingPrinter) for (const job of [...jobs.values()]) job.unshare()
    quiet(A.printer.send({on: sharingPrinter}))
    $('printerBtn').textContent = sharingPrinter ? T('unshare_printer') : T('share_printer')
    $('printerBtn').classList.toggle('on', sharingPrinter)
    sys(sharingPrinter ? T('printer_shared') : T('printer_unshared'))
  }

  // ---------- drop, paste, attach ----------

  const zone = $('dropzone')
  zone.onclick = () => $('fileInput').click()
  $('attach').onclick = () => $('fileInput').click()
  zone.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('fileInput').click() } }
  $('fileInput').onchange = () => {
    offerFiles([...$('fileInput').files])
    $('fileInput').value = ''
  }
  let dragDepth = 0
  const dragging = on => {
    $('dropveil').hidden = !on
    zone.classList.toggle('over', on)
  }
  window.addEventListener('dragenter', e => { if (hasFiles(e)) { dragDepth++; dragging(true) } })
  window.addEventListener('dragleave', e => { if (hasFiles(e) && --dragDepth <= 0) { dragDepth = 0; dragging(false) } })
  window.addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault() })
  window.addEventListener('drop', e => {
    if (!hasFiles(e)) return
    e.preventDefault()
    dragDepth = 0
    dragging(false)
    const files = droppedFiles(e)
    if (files.length) offerFiles(files)
    else sys(T('no_folders') + ' ' + T('zip_first'))
  })
  window.addEventListener('paste', e => {
    const files = [...(e.clipboardData?.files || [])]
    if (files.length) { e.preventDefault(); offerFiles(files) }
  })

  // ---------- calls and screen sharing ----------

  // Every start of a call or a screen share gets a number, sent with the stream and with the
  // "stopped" message. The stream itself travels separately and can arrive after the message
  // that says it stopped, so the receiver ignores a stream whose number has already stopped,
  // and a "stopped" message never removes a newer stream.
  const stopped = new Map() // `${peerId}:${kind}` -> highest number known to have stopped
  const tileLabel = (peerId, kind) => `${peerId === 'me' ? T('you') : nameOf(peerId)}${kind === 'screen' ? ' · ' + T('screen') : ''}`

  function addTile(peerId, kind, stream, muted, gen = 0) {
    const key = `${peerId}:${kind}`
    removeTile(key)
    const hasVideo = stream.getVideoTracks().length > 0
    const node = el('div', 'tile' + (kind === 'screen' && peerId !== 'me' ? ' big' : '') + (hasVideo ? '' : ' audio') + (peerId === 'me' && kind === 'cam' ? ' mirror' : ''))
    const media = el(hasVideo ? 'video' : 'audio')
    media.autoplay = true
    media.playsInline = true
    media.muted = !!muted
    media.srcObject = stream
    media.setAttribute('aria-label', tileLabel(peerId, kind))
    if (hasVideo && !muted) media.controls = true
    const who = el('div', 'who', tileLabel(peerId, kind))
    if (hasVideo) node.append(media, who)
    else node.append(media, el('div', null, tileLabel(peerId, kind) + ' · ' + T('audio')))
    $('videos').append(node)
    $('videos').hidden = false
    tiles.set(key, {node, who, gen})
    media.play?.().catch(() => {})
    renderMediaButtons()
  }
  function removeTile(key) {
    const t = tiles.get(key)
    if (!t) return
    t.node.remove()
    tiles.delete(key)
    $('videos').hidden = tiles.size === 0
    renderMediaButtons()
  }

  room.onPeerStream((stream, {peerId, metadata}) => {
    if (!peers.has(peerId)) return
    const kind = metadata?.kind === 'screen' ? 'screen' : 'cam'
    const key = `${peerId}:${kind}`
    const gen = Number(metadata?.gen) || 0
    if (gen && gen <= (stopped.get(key) || 0)) return // it stopped before it got here
    if (gen && tiles.get(key)?.gen > gen) return // a newer one is already showing
    addTile(peerId, kind, stream, false, gen)
  })
  A.media.onMessage((data, {peerId}) => {
    if (!peers.has(peerId)) return
    const key = `${peerId}:${data?.kind === 'screen' ? 'screen' : 'cam'}`
    const gen = Number(data?.gen) || 0
    if (data?.on === false) {
      if (!gen) return removeTile(key)
      stopped.set(key, Math.max(gen, stopped.get(key) || 0))
      if ((tiles.get(key)?.gen || 0) <= gen) removeTile(key)
    } else if (data?.on) sys(T(data.kind === 'screen' ? 'peer_screen' : 'peer_call', {name: nameOf(peerId)}))
  })

  async function startStream(kind) {
    let stream
    try {
      if (kind === 'screen') stream = await navigator.mediaDevices.getDisplayMedia({video: true, audio: true})
      else {
        try { stream = await navigator.mediaDevices.getUserMedia({audio: true, video: true}) }
        catch { stream = await navigator.mediaDevices.getUserMedia({audio: true}) }
      }
    } catch (e) {
      if (e?.name !== 'NotAllowedError' || kind !== 'screen') sys(kind === 'screen' ? T('cant_screen') : T('no_camera'), true)
      return
    }
    localStreams[kind] = stream
    const gen = gens[kind] = ++genCount
    stream.getTracks().forEach(tr => tr.addEventListener('ended', () => { if (localStreams[kind] === stream) stopStream(kind) }))
    addTile('me', kind, stream, true)
    try { await room.addStream(stream, {metadata: {kind, gen}}) } catch {}
    if (localStreams[kind] === stream) quiet(A.media.send({kind, on: true, gen}))
    renderMediaButtons()
  }
  function stopStream(kind) {
    const stream = localStreams[kind]
    if (!stream) return
    localStreams[kind] = null
    try { room.removeStream(stream) } catch {}
    stream.getTracks().forEach(tr => tr.stop())
    removeTile(`me:${kind}`)
    quiet(A.media.send({kind, on: false, gen: gens[kind]}))
    renderMediaButtons()
  }
  function renderMediaButtons() {
    // Someone is in a call and you are not: the button asks you in.
    const ringing = !localStreams.cam && [...tiles.keys()].some(k => k.endsWith(':cam') && !k.startsWith('me:'))
    $('callBtn').textContent = localStreams.cam ? T('hang_up') : ringing ? T('join_call') : T('video_call')
    $('callBtn').classList.toggle('on', !!localStreams.cam)
    $('callBtn').classList.toggle('ring', ringing)
    $('screenBtn').textContent = localStreams.screen ? T('stop_screen') : T('show_screen')
    $('screenBtn').classList.toggle('on', !!localStreams.screen)
    // Nobody to call or show anything to while alone.
    $('callBtn').disabled = !peers.size && !localStreams.cam
    $('screenBtn').disabled = !peers.size && !localStreams.screen
  }
  $('callBtn').onclick = () => (localStreams.cam ? stopStream('cam') : startStream('cam'))
  $('screenBtn').onclick = () => (localStreams.screen ? stopStream('screen') : startStream('screen'))
  if (!navigator.mediaDevices?.getUserMedia) $('callBtn').hidden = true
  if (!navigator.mediaDevices?.getDisplayMedia) $('screenBtn').hidden = true

  // ---------- room controls ----------

  $('copy').onclick = async () => {
    try { await navigator.clipboard.writeText(link) } catch { $('link').select(); document.execCommand?.('copy') }
    $('copy').classList.add('done')
    announce(T('copied'))
    setTimeout(() => $('copy').classList.remove('done'), 1500)
  }
  $('link').onfocus = () => $('link').select()
  if (share) { $('share').hidden = false; $('share').onclick = share }
  // The code is what shows. A click on it copies the link; the QR code opens on demand.
  // A code is good once, for five minutes; then the next takes its place.
  $('qrBtn').onclick = () => {
    $('qr').hidden = !$('qr').hidden
    $('qrBtn').setAttribute('aria-expanded', String(!$('qr').hidden))
    if (!$('qr').hidden) $('qr').scrollIntoView({block: 'nearest'})
  }
  let endCode = null
  async function makeCode() {
    if (endCode) return
    endCode = () => {}
    const code = newCode()
    let r
    try { r = await codeRoom(code) } catch { endCode = null; return }
    const key = r.makeAction('key')
    let used = false
    const timer = setTimeout(() => endCode(), 5 * 60000)
    endCode = () => {
      clearTimeout(timer)
      used = true // an arrival reported after the end gets nothing
      quiet(r.leave())
      endCode = null
      $('codeText').replaceChildren()
      $('copy').setAttribute('aria-label', T('copy_room_link'))
      if (!leaving) makeCode()
    }
    r.onPeerJoin(({peerId}) => {
      if (used) return
      used = true
      quiet(key.send(secret, {target: peerId})).then(() => setTimeout(() => endCode?.(), 3000))
    })
    $('copy').setAttribute('aria-label', `${code.slice(0, 4)}-${code.slice(4)}. ${T('copy_room_link')}`)
    $('codeText').replaceChildren(...[...code.slice(0, 4), '-', ...code.slice(4)].map((c, i) => {
      const n = el('i', c === '-' ? 'gap' : null, c)
      n.style.animationDelay = i * 45 + 'ms'
      return n
    }))
  }
  makeCode()
  function panelState() {
    const open = !$('panel').classList.contains('closed')
    $('togglePanel').setAttribute('aria-expanded', String(open))
    $('togglePanel').textContent = open ? T('close') : T('room')
  }
  $('togglePanel').onclick = () => { $('panel').classList.toggle('closed'); panelState() }
  panelState()

  if (firstFiles.length) offerFiles(firstFiles)

  const moving = () => recvs.size > 0 || sends.size > 0 || jobs.size > 0
  // Reloading also throws away the files on offer here, so ask then too.
  let leaving = false
  busy = () => !leaving && (moving() || myFiles.size > 0)
  window.addEventListener('pagehide', () => { quiet(room.leave()) })
  $('leave').onclick = async () => {
    if (moving() && !confirm(T('leave_anyway'))) return
    leaving = true
    endCode?.()
    try { sessionStorage.removeItem(KEY) } catch {}
    keep = () => {}
    stopStream('cam')
    stopStream('screen')
    for (const r of [...recvs.values()]) failRecv(r, T('cancelled'))
    await Promise.race([room.leave().catch(() => {}), new Promise(r => setTimeout(r, 1500))])
    history.replaceState(null, '', location.pathname + location.search)
    location.reload()
  }
}
