import { useState } from 'react'
import { evaluate, formatNumber } from '../../shared/calc.js'
import { Sheet } from './ui.jsx'

const BASIC = ['7', '8', '9', '÷', '⌫', '4', '5', '6', '×', 'C', '1', '2', '3', '−', '(', '0', ',', '%', '+', ')']
const SCI = ['sin', 'cos', 'tan', 'π', 'e', 'asin', 'acos', 'atan', 'ln', 'log', 'x²', '1/x', '!', 'exp', 'E']
const MEM = ['MC', 'MR', 'M−', 'M+']
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d } catch { return d } }

export default function Calculator({ onClose, onUse }) {
  const [s, set] = useState(() => load('calc', { expr: '', mem: 0, ans: 0, sci: false, deg: true, last: '' }))
  const [err, setErr] = useState('')
  const up = (f) => { const n = { ...s, ...f }; set(n); setErr(''); localStorage.setItem('calc', JSON.stringify(n)) }
  const calc = (e = s.expr) => evaluate(e, { deg: s.deg, vars: { Ans: s.ans } })
  const tryCalc = () => { try { return calc() } catch { return null } }
  const preview = s.expr ? tryCalc() : null

  function press(k) {
    const add = (x) => up({ expr: s.expr + x })
    if (k === 'C') return up({ expr: '', last: '' })
    if (k === '⌫') return up({ expr: s.expr.replace(/([a-zA-Z]+\(|Ans|.)$/u, '') })
    if (k === 'x²') return add('^2')
    if (k === '1/x') return up({ expr: s.expr ? `1÷(${s.expr})` : '1÷' })
    if (/^(a?sin|a?cos|a?tan|ln|log|exp)$/.test(k)) return add(k + '(')
    if (k === 'MC') return up({ mem: 0 })
    if (k === 'MR') return add(s.mem < 0 ? `(${formatNumber(s.mem)})` : formatNumber(s.mem))
    if (k === 'M+' || k === 'M−') { const v = s.expr ? tryCalc() : s.ans; return v === null ? setErr('Zuerst eine vollständige Rechnung eingeben') : up({ mem: s.mem + (k === 'M+' ? v : -v) }) }
    if (k === '=') {
      if (!s.expr) return
      try { const v = calc(); up({ last: s.expr + ' =', expr: formatNumber(v), ans: v }) } catch (e) { setErr(e.message) }
      return
    }
    add(k)
  }
  const key = (k, c = '') => <button key={k} type="button" className={'key ' + c} onClick={() => press(k)} aria-label={{ '⌫': 'Löschen', C: 'Alles löschen' }[k]}>{k}</button>
  return <Sheet title="Taschenrechner" onClose={onClose} passive>
    <div className="calc">
      <div className="display" aria-live="polite">
        <small>{s.last}{s.mem !== 0 && <em>M {formatNumber(s.mem)}</em>}</small>
        <div className="expr">{s.expr || '0'}</div>
        <small className={err ? 'err' : ''}>{err || (preview !== null && formatNumber(preview) !== s.expr ? '= ' + formatNumber(preview) : '\u00a0')}</small>
      </div>
      <div className="keys mem">{MEM.map((k) => key(k, 'fn'))}<button type="button" className={'key fn' + (s.sci ? ' on' : '')} aria-pressed={s.sci} onClick={() => up({ sci: !s.sci })}>f(x)</button></div>
      {s.sci && <div className="keys sci"><button type="button" className="key fn wide" onClick={() => up({ deg: !s.deg })}>Winkel: {s.deg ? 'Grad' : 'Bogenmaß'}</button>{SCI.map((k) => key(k, 'fn'))}</div>}
      <div className="keys">
        {BASIC.map((k) => key(k, /[÷×−+]/.test(k) ? 'op' : /[C⌫()%]/.test(k) ? 'fn' : ''))}
        {key('^', 'fn')}{key('√', 'fn')}{key('Ans', 'fn')}{key('=', 'eq')}
      </div>
      {onUse && <button type="button" className="btn sm" disabled={preview === null} onClick={() => { up({ expr: '', last: '', ans: preview }); onUse(formatNumber(Number(preview.toFixed(6)))) }}>Ergebnis übernehmen</button>}
    </div>
  </Sheet>
}
