// Sicherer Ausdrucks-Rechner (kein eval). Wird vom Taschenrechner im Frontend und
// serverseitig zum Nachrechnen der KI-Ergebnisse verwendet.
const FUNCS = {
  sin: (x, t) => Math.sin(t(x)), cos: (x, t) => Math.cos(t(x)), tan: (x, t) => Math.tan(t(x)),
  asin: (x, t, i) => i(Math.asin(x)), acos: (x, t, i) => i(Math.acos(x)), atan: (x, t, i) => i(Math.atan(x)),
  ln: Math.log, log: Math.log10, exp: Math.exp, sqrt: Math.sqrt, abs: Math.abs,
}

function tokenize(src) {
  const s = src.replace(/\s+/g, '').replace(/[×·]/g, '*').replace(/[÷:]/g, '/').replace(/[−–]/g, '-').replace(/,/g, '.')
  const out = []
  let i = 0
  while (i < s.length) {
    const rest = s.slice(i)
    const num = /^(\d+\.?\d*|\.\d+)(E[+-]?\d+)?/.exec(rest)
    if (num) { out.push({ n: Number(num[0]) }); i += num[0].length; continue }
    const id = /^[a-zA-Z]+/.exec(rest)
    if (id) { out.push({ id: id[0] }); i += id[0].length; continue }
    if ('+-*/^()%!√π'.includes(s[i])) { out.push({ op: s[i] }); i++; continue }
    throw new Error('Unbekanntes Zeichen: ' + s[i])
  }
  return out
}

function factorial(n) {
  if (n < 0 || !Number.isInteger(n) || n > 170) throw new Error('Fakultät nicht definiert')
  let r = 1
  for (let k = 2; k <= n; k++) r *= k
  return r
}

export function evaluate(src, { deg = false, vars = {} } = {}) {
  const t = tokenize(String(src))
  let p = 0
  const isOp = (o) => t[p]?.op === o
  const toRad = (x) => (deg ? (x * Math.PI) / 180 : x)
  const fromRad = (x) => (deg ? (x * 180) / Math.PI : x)

  // Jede Stufe liefert {v, pct}; pct = "reiner Prozentwert", damit 200 + 10 % = 220 ergibt.
  function sum() {
    let left = product()
    while (isOp('+') || isOp('-')) {
      const sign = t[p++].op === '+' ? 1 : -1
      const r = product()
      left = { v: left.v + sign * (r.pct ? left.v * r.v : r.v) }
    }
    return left
  }
  function startsValue() {
    const k = t[p]
    return k && (k.n !== undefined || k.id || k.op === '(' || k.op === '√' || k.op === 'π')
  }
  function product() {
    let left = unary()
    for (;;) {
      if (isOp('*')) { p++; left = { v: left.v * unary().v } }
      else if (isOp('/')) {
        p++
        const d = unary().v
        if (d === 0) throw new Error('Division durch 0')
        left = { v: left.v / d }
      } else if (startsValue()) left = { v: left.v * power().v }
      else return left
    }
  }
  function unary() {
    if (isOp('-')) { p++; const x = unary(); return { v: -x.v, pct: x.pct } }
    if (isOp('+')) { p++; return unary() }
    return power()
  }
  function power() {
    const base = postfix()
    if (isOp('^')) { p++; return { v: Math.pow(base.v, unary().v) } }
    return base
  }
  function postfix() {
    let x = atom()
    for (;;) {
      if (isOp('%')) { p++; x = { v: x.v / 100, pct: true } }
      else if (isOp('!')) { p++; x = { v: factorial(x.v) } }
      else return x
    }
  }
  function atom() {
    const k = t[p++]
    if (!k) throw new Error('Ausdruck unvollständig')
    if (k.n !== undefined) return { v: k.n }
    if (k.op === 'π') return { v: Math.PI }
    if (k.op === '√') return { v: Math.sqrt(postfix().v) }
    if (k.op === '(') {
      const x = sum()
      if (isOp(')')) p++
      else if (p < t.length) throw new Error('Klammer fehlt')
      return { v: x.v }
    }
    if (k.id) {
      if (Object.hasOwn(vars, k.id)) return { v: vars[k.id] }
      if (k.id === 'e') return { v: Math.E }
      if (k.id === 'pi') return { v: Math.PI }
      if (Object.hasOwn(FUNCS, k.id)) return { v: FUNCS[k.id](atom().v, toRad, fromRad) }
      throw new Error('Unbekannt: ' + k.id)
    }
    throw new Error('Ausdruck ungültig')
  }
  const r = sum()
  if (p < t.length) throw new Error('Ausdruck ungültig')
  if (!Number.isFinite(r.v)) throw new Error('Nicht definiert')
  return r.v
}

export function formatNumber(x) {
  if (x !== 0 && (Math.abs(x) >= 1e12 || Math.abs(x) < 1e-7)) return x.toExponential(6).replace('.', ',').replace('e', 'E')
  return String(Number(x.toPrecision(12))).replace('.', ',')
}

/** Liest eine Zahleneingabe; mehrdeutige Eingaben ("1.234") liefern beide Lesarten. */
export function parseNumberInput(raw) {
  const s = String(raw ?? '').replace(/[\s'’€$%]/g, '').replace(/[−–]/g, '-').replace(/[a-zA-Z]+$/, '')
  if (!/^[+-]?[\d.,]+$/.test(s) || !/\d/.test(s)) return []
  const c = new Set()
  const add = (x) => { const n = Number(x); if (x !== '' && Number.isFinite(n)) c.add(n) }
  const hasC = s.includes(','), hasD = s.includes('.')
  if (hasC && hasD) {
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) add(s.replaceAll('.', '').replace(',', '.'))
    else add(s.replaceAll(',', ''))
  } else if (hasC) {
    add(s.replace(',', '.'))
    if (/^[+-]?\d{1,3}(,\d{3}){2,}$/.test(s)) add(s.replaceAll(',', ''))
  } else if (hasD) {
    if (/^[+-]?\d{1,3}(\.\d{3})+$/.test(s)) add(s.replaceAll('.', ''))
    add(s)
  } else add(s)
  return [...c]
}
