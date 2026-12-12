import {joinRoom} from 'trystero'
import qrcode from 'qrcode-generator'

const APP_ID = 'dropchat.app/v1'
const PIECE = 2 * 1024 * 1024 // bytes per transfer piece; bounds memory use on both sides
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
const fmtTime = t => new Date(t).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'})
const fmtEta = s => (s > 5400 ? `${Math.round(s / 3600)} hours` : s > 90 ? `${Math.ceil(s / 60)} minutes` : s > 50 ? '1 minute' : `${Math.max(1, Math.ceil(s / 5) * 5)} seconds`)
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
  return av
}
const confetti = at => {
  if (!at || matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const r = at.getBoundingClientRect()
  for (let i = 0; i < 14; i++) {
    const c = document.createElement('i')
    c.className = 'confetti'
    c.style.cssText = `left:${r.left + r.width / 2}px;top:${r.top + r.height / 2}px;background:${['#1f3cff', '#ff4a2b', '#ffc21a', '#ffb8d9', '#14130f'][i % 5]};${['border-radius:50%', '', 'clip-path:polygon(50% 0,100% 100%,0 100%)'][i % 3]}`
    document.body.append(c)
    const a = Math.random() * Math.PI * 2, d = 70 + Math.random() * 130
    c.animate(
      [{transform: 'translate(0,0) rotate(0)', opacity: 1}, {transform: `translate(${Math.cos(a) * d}px, ${Math.sin(a) * d + 90}px) rotate(${Math.random() * 720}deg)`, opacity: 0}],
      {duration: 900 + Math.random() * 500, easing: 'cubic-bezier(.2,.7,.3,1)'}
    ).onfinish = () => c.remove()
  }
}
const pick = a => a[Math.floor(Math.random() * a.length)]

// ---------- Poof, the mascot: a droplet that is also a little ghost ----------

const poof = () => `<svg class="poof" viewBox="0 0 120 132" aria-hidden="true">
<path d="M62 4 C54 22 18 52 18 88 L18 118 Q28.5 132 39 118 Q49.5 104 60 118 Q70.5 132 81 118 Q91.5 104 102 118 L102 88 C102 54 70 26 62 4 Z" fill="currentColor"/>
<g class="poof-eyes"><circle cx="44" cy="80" r="12" fill="#fffdf8"/><circle cx="76" cy="80" r="12" fill="#fffdf8"/><g class="poof-pupils"><circle cx="46" cy="81" r="5.5" fill="#14130f"/><circle cx="78" cy="81" r="5.5" fill="#14130f"/></g></g>
<path d="M53 104 H67" fill="none" stroke="#14130f" stroke-width="4" stroke-linecap="round"/>
</svg>`
for (const n of document.querySelectorAll('[data-poof]')) n.innerHTML = poof()
{
  const icon = document.createElement('link')
  icon.rel = 'icon'
  icon.href = 'data:image/svg+xml,' + encodeURIComponent(poof().replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ').replace('currentColor', '#1f3cff'))
  document.head.append(icon)
}

window.addEventListener('pointermove', e => {
  const st = document.documentElement.style
  st.setProperty('--ex', ((e.clientX / innerWidth - 0.5) * 2).toFixed(2))
  st.setProperty('--ey', ((e.clientY / innerHeight - 0.5) * 2).toFixed(2))
})

// ---------- entry ----------

const secret = parseSecret(location.hash)
if (secret) enterRoom(secret)
else showLanding()

window.addEventListener('hashchange', () => location.reload())

function showLanding() {
  $('landing').hidden = false
  $('start').onclick = () => { location.hash = newSecret() }
  $('joinForm').onsubmit = e => {
    e.preventDefault()
    const s = parseSecret($('joinInput').value)
    if (s) location.hash = s
    else $('joinInput').setCustomValidity('That does not look like a room link or code.'), $('joinInput').reportValidity()
  }
  $('joinInput').oninput = () => $('joinInput').setCustomValidity('')
  const art = document.querySelector('#landing .art')
  window.addEventListener('pointermove', e => {
    art.style.setProperty('--mx', (e.clientX / innerWidth - 0.5).toFixed(3))
    art.style.setProperty('--my', (e.clientY / innerHeight - 0.5).toFixed(3))
  })
}

async function enterRoom(secret) {
  $('room').hidden = false
  const link = location.href.split('#')[0] + '#' + secret
  $('link').value = link
  const qr = qrcode(0, 'M')
  qr.addData(link)
  qr.make()
  $('qr').innerHTML = qr.createSvgTag({cellSize: 4, margin: 0, scalable: true})

  const log = $('log')
  const nearBottom = () => log.scrollHeight - log.scrollTop - log.clientHeight < 120
  const append = node => {
    const stick = nearBottom()
    log.append(node)
    if (stick) log.scrollTop = log.querySelector('.hero') ? 0 : log.scrollHeight
    return node
  }
  const sys = (text, bad) => append(el('div', 'sys' + (bad ? ' bad' : ''), text))

  if (!window.RTCPeerConnection) {
    setStatus('dead', 'This browser cannot make direct connections')
    sys('This browser does not support WebRTC, which Dropchat needs.', true)
    return
  }

  // ---------- join ----------

  const relayParam = new URLSearchParams(location.search).getAll('relay')
  const roomId = (await sha256hex('dropchat-room:' + secret)).slice(0, 40)
  let room
  try {
    room = joinRoom(
      {
        appId: APP_ID,
        password: secret,
        identity: 'none',
        ...(relayParam.length ? {relayConfig: {urls: relayParam}} : {})
      },
      roomId
    )
  } catch (e) {
    setStatus('dead', 'Could not start')
    sys('Could not start the room: ' + e.message, true)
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
    media: room.makeAction('media')
  }

  const peers = new Map() // peerId -> {name, ms}
  let myName = `Guest ${10 + Math.floor(Math.random() * 90)}`
  let myId = 'me'
  $('name').value = myName
  const nameOf = id => peers.get(id)?.name || 'Someone'
  const quiet = p => p.catch(() => {})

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
    if (n) setStatus('live', n === 1 ? `Connected to ${nameOf([...peers.keys()][0])}` : `Connected to ${n} people`)
    else setStatus('', 'Waiting for the other person')
  }
  function renderPeople() {
    const ul = $('people')
    ul.replaceChildren()
    const row = (id, name, label, ms) => {
      const li = el('li')
      li.append(avatar(id, name), el('span', 'nm', label), el('span', 'ms', ms))
      ul.append(li)
    }
    row(myId, myName, myName + ' (you)', '')
    for (const [id, p] of peers) row(id, p.name, p.name, '')
    refreshStatus()
  }

  room.getSelf().then(s => { myId = s.peerId; renderPeople() }).catch(() => {})
  renderPeople()
  const hero = el('div', 'hero')
  const heroBtn = el('button', 'primary', 'Copy the link')
  const heroNote = el('p', 'copied', '')
  heroBtn.onclick = () => {
    $('copy').click()
    heroNote.textContent = 'Copied. Now paste it into an email or a text message and send it.'
  }
  const heroPoof = el('div', 'poof-wave')
  heroPoof.innerHTML = poof()
  const steps = el('ol')
  for (const t of ['Copy the link with the button below.', 'Send it to the other person, by email or text message.', 'When they open it, you can chat and send files. Both of you keep this page open.']) steps.append(el('li', null, t))
  hero.append(el('h2', null, 'Invite someone'), steps, heroBtn, heroNote)
  append(hero)

  room.onPeerJoin(({peerId}) => {
    peers.set(peerId, {name: 'Someone', ms: null, announced: false})
    renderPeople()
    hero.remove()
    if (peers.size === 1) $('panel').classList.add('closed') // phones: get the invite panel out of the way once someone is here
    quiet(A.hello.send({name: myName}, {target: peerId}))
    for (const f of myFiles.values()) quiet(A.offer.send(f.info, {target: peerId}))
    for (const [kind, stream] of Object.entries(localStreams)) {
      if (stream) quiet(room.addStream(stream, {target: peerId, metadata: {kind}}))
    }
  }, {replay: true})

  room.onPeerLeave(({peerId}) => {
    const p = peers.get(peerId)
    if (!p) return
    sys(`${p.name} left.`)
    peers.delete(peerId)
    renderPeople()
    for (const r of [...recvs.values()]) if (r.peerId === peerId) failRecv(r, 'The sender left before the file finished.')
    for (const c of offerCards.values()) if (c.peerId === peerId && !c.done) c.gone()
    for (const key of [...tiles.keys()]) if (key.startsWith(peerId + ':')) removeTile(key)
  })

  A.hello.onMessage(({name}, {peerId}) => {
    const p = peers.get(peerId)
    if (!p) return
    name = String(name || '').slice(0, 32).trim() || 'Someone'
    if (!p.announced) append(el('div', 'sys arrive', `${name} is here.`))
    else if (p.name !== name) sys(`${p.name} is now ${name}.`)
    p.name = name
    p.announced = true
    renderPeople()
    for (const [key, t] of tiles) if (key.startsWith(peerId + ':')) t.who.textContent = tileLabel(peerId, key.split(':')[1])
  })

  const ERR = {
    'peer-connect-failed': 'Could not connect to the other person. One of your networks blocks direct connections. Try a different Wi-Fi, or switch to mobile data.',
    'relay-failed': 'Could not get online. Check your internet connection, then reload this page.',
    'decrypt-failed': 'Someone tried to join with a different room code.',
    'room-full': 'This room is full.'
  }
  const seenErr = new Set()
  room.onError(err => {
    if (seenErr.has(err.code)) return
    seenErr.add(err.code)
    setTimeout(() => seenErr.delete(err.code), 30000)
    if (ERR[err.code]) sys(ERR[err.code], true)
    if (err.code === 'relay-failed') setStatus('dead', 'No connection')
  })

  setInterval(() => {
    for (const [id, p] of peers) {
      room.ping(id).then(ms => { p.ms = ms; renderPeople() }).catch(() => {})
    }
  }, 5000)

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
    m.append(el('div', 'meta', `${mine ? 'You' : who} · ${fmtTime(ts)}`))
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

  A.msg.onMessage((data, {peerId}) => {
    if (typeof data?.text !== 'string') return
    say(bubble(nameOf(peerId), false, Date.now(), peerId), data.text.slice(0, 20000))
    typers.delete(peerId)
    renderTyping()
    if (document.hidden) flashTitle()
  })

  $('composer').onsubmit = e => {
    e.preventDefault()
    const text = $('text').value.trim()
    if (!text) return
    $('text').value = ''
    say(bubble('', true, Date.now()), text)
    log.scrollTop = log.scrollHeight
    if (!peers.size) sys('Nobody else is here yet, so nobody received that.')
    else A.msg.send({text}).catch(() => sys('That message may not have been delivered.', true))
  }

  const typers = new Map()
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
    $('typing').textContent = names.length ? `${names.join(', ')} ${names.length > 1 ? 'are' : 'is'} typing…` : ''
  }

  const baseTitle = document.title
  function flashTitle() {
    document.title = '• New in ' + baseTitle
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) document.title = baseTitle })

  let nameTimer
  $('name').oninput = () => {
    clearTimeout(nameTimer)
    nameTimer = setTimeout(() => {
      myName = $('name').value.trim().slice(0, 32) || myName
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
    const who = id => (id === myId ? 'You' : nameOf(id))
    const node = el('div', 'wire')

    // A zipline between the two people. The drop hangs from the cord and rides across as the file moves.
    const stage = el('div', 'stage')
    stage.innerHTML = '<svg aria-hidden="true"><path class="cord"/></svg>'
    const cord = stage.querySelector('path')
    const rider = el('div', 'rider')
    rider.innerHTML = poof()
    const fromAv = avatar(fromId, sending ? myName : nameOf(fromId))
    const toAv = avatar(toId, toId === myId ? myName : nameOf(toId))
    fromAv.classList.add('from')
    toAv.classList.add('to')
    const names = el('div', 'names')
    names.append(el('span', null, who(fromId)), el('span', null, who(toId)))
    stage.append(fromAv, toAv, rider)

    const pct = el('div', 'pct')
    const num = el('span', null, '0')
    pct.append(num, el('sup', null, '%'))
    const fname = el('div', 'fname', fileName)
    const meta = el('div', 'meta', 'Starting…')
    const keep = el('div', 'keep', 'Keep this page open until it is done.')
    node.append(stage, names, pct, fname, meta, keep)
    host.append(node)
    host.hidden = false

    let target = 0, shown = 0, sag = 1, taut = false
    const draw = () => {
      const w = stage.clientWidth
      if (!w) return
      const x0 = 18, x1 = w - 18, y0 = 18
      const x = x0 + shown * (x1 - x0)
      const y = y0 + sag * (7 + 20 * Math.sin(Math.PI * shown))
      cord.setAttribute('d', `M${x0} ${y0} L${x.toFixed(1)} ${y.toFixed(1)} L${x1} ${y0}`)
      rider.style.transform = `translate(${(x - 17).toFixed(1)}px, ${y.toFixed(1)}px)`
    }
    const loop = () => {
      shown += (target - shown) * 0.1
      sag += ((taut ? 0 : 1) - sag) * 0.12
      draw()
      if (node.isConnected) requestAnimationFrame(loop)
    }
    requestAnimationFrame(loop)

    return {
      set(f, text) {
        target = Math.max(0, Math.min(1, f))
        num.textContent = Math.floor(target * 100)
        meta.textContent = text.split(' · ').slice(1).join(' · ').replace(/^a/, 'A') || (sending ? 'Sending' : 'Receiving')
      },
      done(ok, text) {
        node.classList.add(ok ? 'ok' : 'bad')
        taut = true
        if (ok) target = 1
        pct.textContent = ok ? 'Done' : 'Stopped'
        meta.textContent = text
        keep.textContent = ok ? 'Nothing was saved anywhere in between.' : 'This file did not finish.'
        setTimeout(() => { node.remove(); host.hidden = !host.children.length }, ok ? 7000 : 9000)
      }
    }
  }

  // ---------- files: offering and sending ----------

  const myFiles = new Map() // id -> {file, info, card}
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
  const meter = size => {
    let t0 = performance.now(), b0 = 0, rate = 0
    return done => {
      const t = performance.now()
      if (t - t0 > 700) {
        const r = ((done - b0) * 1000) / (t - t0)
        rate = rate ? rate * 0.6 + r * 0.4 : r
        t0 = t
        b0 = done
      }
      const pct = size ? Math.floor((done / size) * 100) : 100
      return rate > 0 && done < size ? `${pct}% · about ${fmtEta((size - done) / rate)} left` : `${pct}%`
    }
  }

  function offerFiles(list) {
    for (const file of list) {
      const info = {id: crypto.randomUUID(), name: file.name || 'file', size: file.size, type: file.type || ''}
      const {card, acts} = fileCard(bubble('', true, Date.now()), info)
      const state = el('span', 'state', peers.size ? 'Ready. Keep this page open while they download it.' : 'Ready. It can be downloaded as soon as someone joins.')
      const remove = el('button', 'quiet', 'Remove')
      acts.append(state, remove)
      const entry = {file, info, card, state}
      myFiles.set(info.id, entry)
      remove.onclick = () => {
        myFiles.delete(info.id)
        remove.remove()
        state.textContent = 'Removed.'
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
    if (!f) return void quiet(A.fin.send({t, ok: false, why: 'The sender withdrew this file.'}, {target: peerId}))
    const ac = new AbortController()
    sends.set(t, ac)
    const who = nameOf(peerId)
    const pr = progressRow(`Sending to ${who}…`)
    f.card.append(pr.row)
    f.state.textContent = ''
    const size = f.file.size
    const rate = meter(size)
    const w = wire(myId, peerId, f.info.name)
    try {
      for (let off = 0; off < size; off += PIECE) {
        const buf = await f.file.slice(off, off + PIECE).arrayBuffer()
        await A.piece.send(buf, {
          target: peerId,
          metadata: {t},
          signal: ac.signal,
          onProgress: p => {
            const done = off + p * buf.byteLength
            pr.set(done / size)
            const txt = rate(done)
            pr.lab.textContent = `Sending to ${who} · ${txt}`
            w.set(done / size, txt)
          }
        })
      }
      await A.fin.send({t, ok: true}, {target: peerId})
      pr.set(1)
      pr.bar.remove()
      pr.lab.textContent = `Sent to ${who}.`
      w.done(true, 'Delivered.')
    } catch (e) {
      pr.bar.remove()
      const why =
        e?.kind === 'aborted' ? `${who} cancelled.` :
        e?.kind === 'disconnected' ? `${who} left before it finished.` :
        e?.name === 'NotReadableError' || e?.name === 'NotFoundError' ? 'The file changed or moved on your disk. Offer it again.' :
        `Sending to ${who} failed.`
      pr.lab.textContent = why
      w.done(false, why)
      if (e?.kind !== 'aborted' && e?.kind !== 'disconnected') quiet(A.fin.send({t, ok: false, why: 'The sender could not read the file.'}, {target: peerId}))
    } finally {
      sends.delete(t)
    }
  })
  A.stop.onMessage(data => sends.get(String(data?.t))?.abort())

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
    if (!info || typeof info.id !== 'string' || offerCards.has(info.id)) return
    info = {id: info.id, name: String(info.name || 'file').replace(/[\/\\\0]/g, '_').slice(0, 255), size: Math.max(0, Number(info.size) || 0), type: String(info.type || '').slice(0, 100)}
    const {card, acts} = fileCard(bubble(nameOf(peerId), false, Date.now(), peerId), info)
    const state = el('span', 'state')
    const save = el('button', 'primary', 'Download')
    const cancel = el('button', null, 'Cancel')
    cancel.hidden = true
    acts.append(save, cancel, state)
    const pr = progressRow('')
    pr.lab.remove()
    pr.row.hidden = true
    card.append(pr.row)
    if (!canStream && info.size > 1.5 * 1024 ** 3) {
      card.append(el('div', 'state', 'This browser holds the whole file in memory before saving. For a file this size, open the room in Chrome or Edge.'))
    }
    const ctl = {
      peerId, info, done: false,
      gone() {
        save.disabled = true
        state.className = 'state'
        if (!ctl.done) state.textContent = 'No longer available. The sender left or removed it.'
      }
    }
    offerCards.set(info.id, ctl)
    if (document.hidden) flashTitle()

    cancel.onclick = () => {
      const r = [...recvs.values()].find(r => r.info.id === info.id)
      if (r) {
        quiet(A.stop.send({t: r.t}, {target: peerId}))
        failRecv(r, 'Cancelled.')
      }
    }
    save.onclick = async () => {
      let sink
      try { sink = await openSink(info) } catch (e) {
        if (e?.name !== 'AbortError') { state.className = 'state bad'; state.textContent = 'Could not open that location for writing.' }
        return
      }
      if (!peers.has(peerId)) { sink.abort(); return ctl.gone() }
      const t = crypto.randomUUID()
      const r = {
        t, info, peerId, sink, got: 0, shown: 0, chain: Promise.resolve(), over: false, rate: meter(info.size),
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
          pr.row.hidden = true
          cancel.hidden = true
          save.hidden = false
          save.textContent = ok ? 'Download again' : 'Try again'
          r.ui(text, ok ? 'ok' : 'bad')
          r.wire.done(ok, ok ? 'It has arrived.' : text)
          if (ok) { ctl.done = true; confetti(card) }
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
      save.hidden = true
      cancel.hidden = false
      pr.row.hidden = false
      pr.set(0)
      r.ui('Starting…')
      A.want.send({id: info.id, t}, {target: peerId}).catch(() => failRecv(r, 'Could not reach the sender.'))
    }
  })

  A.unoffer.onMessage(data => {
    const c = offerCards.get(data?.id)
    if (c) c.gone()
  })

  function failRecv(r, text) {
    if (r.over) return
    r.sink.abort()
    r.end(false, text)
  }
  async function finishRecv(r) {
    if (r.over) return
    r.over = true
    try {
      const url = await r.sink.close()
      r.end(true, r.sink.disk ? 'Saved.' : 'Done. Look in your Downloads folder.', url)
    } catch {
      r.over = false
      failRecv(r, 'Could not finish writing the file.')
    }
  }

  // Hold the next piece until earlier ones are written, so a slow disk never piles pieces up in memory.
  A.piece.onReceive(async ({metadata, peerId}) => {
    const r = recvs.get(metadata?.t)
    if (!r || r.peerId !== peerId) return false
    await r.chain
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
        r.progress(r.got)
        if (r.got > r.info.size) failRecv(r, 'The sender sent more data than it announced.')
      })
      .catch(() => failRecv(r, 'Could not write to disk. Is it full?'))
  })
  A.fin.onMessage((data, {peerId}) => {
    const r = recvs.get(String(data?.t))
    if (!r || r.peerId !== peerId) return
    if (!data.ok) return failRecv(r, String(data.why || 'The sender stopped the transfer.').slice(0, 200))
    r.chain.then(() => {
      if (r.got === r.info.size) finishRecv(r)
      else failRecv(r, 'The file arrived incomplete.')
    })
  })

  // ---------- drop, paste, attach ----------

  $('attach').onclick = () => $('fileInput').click()
  $('fileInput').onchange = () => {
    offerFiles([...$('fileInput').files])
    $('fileInput').value = ''
  }
  let dragDepth = 0
  const hasFiles = e => [...(e.dataTransfer?.types || [])].includes('Files')
  window.addEventListener('dragenter', e => { if (hasFiles(e)) { dragDepth++; $('dropveil').hidden = false } })
  window.addEventListener('dragleave', e => { if (hasFiles(e) && --dragDepth <= 0) { dragDepth = 0; $('dropveil').hidden = true } })
  window.addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault() })
  window.addEventListener('drop', e => {
    if (!hasFiles(e)) return
    e.preventDefault()
    dragDepth = 0
    $('dropveil').hidden = true
    // Folders arrive as entries without readable bytes; keep plain files only.
    const files = [...e.dataTransfer.items].filter(i => i.kind === 'file' && !i.webkitGetAsEntry?.()?.isDirectory).map(i => i.getAsFile()).filter(Boolean)
    if (files.length) offerFiles(files)
    else sys('Folders cannot be sent. Send the files inside one by one, or zip the folder first.')
  })
  window.addEventListener('paste', e => {
    const files = [...(e.clipboardData?.files || [])]
    if (files.length) { e.preventDefault(); offerFiles(files) }
  })

  // ---------- calls and screen sharing ----------

  const localStreams = {cam: null, screen: null}
  const tiles = new Map() // `${peerId}:${kind}` -> {node, who}
  const tileLabel = (peerId, kind) => `${peerId === 'me' ? 'You' : nameOf(peerId)}${kind === 'screen' ? ' · screen' : ''}`

  function addTile(peerId, kind, stream, muted) {
    const key = `${peerId}:${kind}`
    removeTile(key)
    const hasVideo = stream.getVideoTracks().length > 0
    const node = el('div', 'tile' + (kind === 'screen' && peerId !== 'me' ? ' big' : '') + (hasVideo ? '' : ' audio'))
    const media = el(hasVideo ? 'video' : 'audio')
    media.autoplay = true
    media.playsInline = true
    media.muted = !!muted
    media.srcObject = stream
    if (hasVideo && !muted) media.controls = true
    const who = el('div', 'who', tileLabel(peerId, kind))
    if (hasVideo) node.append(media, who)
    else node.append(media, el('div', null, tileLabel(peerId, kind) + ' · audio'))
    $('videos').append(node)
    $('videos').hidden = false
    tiles.set(key, {node, who})
    media.play?.().catch(() => {})
  }
  function removeTile(key) {
    const t = tiles.get(key)
    if (!t) return
    t.node.remove()
    tiles.delete(key)
    $('videos').hidden = tiles.size === 0
  }

  room.onPeerStream((stream, {peerId, metadata}) => {
    const kind = metadata?.kind === 'screen' ? 'screen' : 'cam'
    addTile(peerId, kind, stream, false)
  })
  A.media.onMessage((data, {peerId}) => {
    if (data?.on === false) removeTile(`${peerId}:${data.kind === 'screen' ? 'screen' : 'cam'}`)
    else if (data?.on) sys(`${nameOf(peerId)} ${data.kind === 'screen' ? 'is sharing their screen' : 'started a video call'}.`)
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
      if (e?.name !== 'NotAllowedError' || kind !== 'screen') sys(kind === 'screen' ? 'Screen sharing is not available here.' : 'Could not use the microphone or camera. Check the browser permission.', true)
      return
    }
    localStreams[kind] = stream
    stream.getTracks().forEach(tr => tr.addEventListener('ended', () => { if (localStreams[kind] === stream) stopStream(kind) }))
    addTile('me', kind, stream, true)
    try { await room.addStream(stream, {metadata: {kind}}) } catch {}
    quiet(A.media.send({kind, on: true}))
    renderMediaButtons()
  }
  function stopStream(kind) {
    const stream = localStreams[kind]
    if (!stream) return
    localStreams[kind] = null
    try { room.removeStream(stream) } catch {}
    stream.getTracks().forEach(tr => tr.stop())
    removeTile(`me:${kind}`)
    quiet(A.media.send({kind, on: false}))
    renderMediaButtons()
  }
  function renderMediaButtons() {
    $('callBtn').textContent = localStreams.cam ? 'End call' : 'Video call'
    $('callBtn').classList.toggle('on', !!localStreams.cam)
    $('screenBtn').textContent = localStreams.screen ? 'Stop sharing my screen' : 'Share my screen'
    $('screenBtn').classList.toggle('on', !!localStreams.screen)
  }
  $('callBtn').onclick = () => (localStreams.cam ? stopStream('cam') : startStream('cam'))
  $('screenBtn').onclick = () => (localStreams.screen ? stopStream('screen') : startStream('screen'))
  if (!navigator.mediaDevices?.getUserMedia) $('callBtn').hidden = true
  if (!navigator.mediaDevices?.getDisplayMedia) $('screenBtn').hidden = true

  // ---------- room controls ----------

  $('copy').onclick = async () => {
    try { await navigator.clipboard.writeText(link) } catch { $('link').select(); document.execCommand?.('copy') }
    $('copy').textContent = 'Copied ✓'
    setTimeout(() => { $('copy').textContent = 'Copy link' }, 1500)
  }
  $('link').onfocus = () => $('link').select()
  $('togglePanel').onclick = () => $('panel').classList.toggle('closed')

  const busy = () => recvs.size > 0 || sends.size > 0
  window.addEventListener('beforeunload', e => { if (busy()) { e.preventDefault(); e.returnValue = '' } })
  window.addEventListener('pagehide', () => { quiet(room.leave()) })
  $('leave').onclick = async () => {
    if (busy() && !confirm('A file is still being sent. If you leave now it will stop. Leave anyway?')) return
    stopStream('cam')
    stopStream('screen')
    for (const r of [...recvs.values()]) failRecv(r, 'Cancelled.')
    await Promise.race([room.leave().catch(() => {}), new Promise(r => setTimeout(r, 1500))])
    history.replaceState(null, '', location.pathname + location.search)
    location.reload()
  }
}
