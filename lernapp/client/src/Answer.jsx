import { useState } from 'react'

/** Eingabe für alle Fragetypen. `result` (nach Auswertung) färbt die Antworten ein. */
export const emptyAnswer = (it) => ({ mc: [], tf: null, cloze: [], match: Array(it.lefts?.length ?? 0).fill(null), numeric: '', open: '' })[it.type]
export const isComplete = (it, a) => {
  if (a == null) return false
  if (it.type === 'mc') return a.length > 0
  if (it.type === 'cloze') { const n = it.prompt.split(/_{3,}/).length - 1; return Array.from({ length: n }, (_, i) => a[i]?.trim()).every(Boolean) }
  if (it.type === 'match') return a.every(Boolean)
  return it.type === 'tf' || !!String(a).trim()
}

export default function Answer({ item, value, onChange, result, onEnter }) {
  const done = !!result
  const [active, setActive] = useState(0)
  if (item.type === 'mc') return <>
    {item.multi && <p className="hint">Mehrere Antworten sind richtig.</p>}
    <div className="opts" role={item.multi ? 'group' : 'radiogroup'}>{item.options.map((o) => {
      const on = value.includes(o.i)
      const c = done && result.correct_options ? (result.correct_options.includes(o.i) ? ' good' : on ? ' bad' : ' dim') : ''
      return <button key={o.i} className={'opt' + (on ? ' on' : '') + c} role={item.multi ? 'checkbox' : 'radio'} aria-checked={on} disabled={done}
        onClick={() => onChange(item.multi ? (on ? value.filter((x) => x !== o.i) : [...value, o.i]) : [o.i])}>{o.text}</button>
    })}</div>
  </>
  if (item.type === 'tf') return <div className="opts two" role="radiogroup">{[[true, 'Richtig'], [false, 'Falsch']].map(([v, t]) => <button key={t} role="radio" aria-checked={value === v} disabled={done}
    className={'opt big' + (value === v ? ' on' : '') + (done && 'correct_bool' in result ? (result.correct_bool === v ? ' good' : value === v ? ' bad' : ' dim') : '')} onClick={() => onChange(v)}>{t}</button>)}</div>
  if (item.type === 'numeric') return <div className={'num' + (done ? (result.score >= 0.7 ? ' good' : ' bad') : '')}>
    <button type="button" className="sign" disabled={done} aria-label="Vorzeichen wechseln" onClick={() => onChange(value.startsWith('-') ? value.slice(1) : '-' + value)}>±</button>
    <input inputMode="decimal" autoComplete="off" enterKeyHint="done" placeholder="Ergebnis" aria-label="Ergebnis" value={value} disabled={done} onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && onEnter?.()} />
    {item.unit && <span>{item.unit}</span>}
  </div>
  if (item.type === 'open') return <textarea rows={4} placeholder="Antworte in eigenen Worten" aria-label="Deine Antwort" value={value} disabled={done} maxLength={3000} onChange={(e) => onChange(e.target.value)} />
  if (item.type === 'match') {
    const assign = (r) => {
      const n = value.map((x) => (x === r ? null : x)); n[active] = r; onChange(n)
      const free = n.findIndex((x) => !x); if (free >= 0) setActive(free)
    }
    return <div className="match">
      <div className="lefts">{item.lefts.map((l, i) => <button key={l} disabled={done} aria-pressed={active === i} className={'pair' + (!done && active === i ? ' active' : '') + (done && result.matches ? (result.matches[i] ? ' good' : ' bad') : '')} onClick={() => setActive(i)}>
        <b>{l}</b><span>{value[i] ?? 'Unten auswählen'}</span></button>)}</div>
      {!done && <div className="rights">{item.rights.map((r) => <button key={r} className={'chip-btn' + (value.includes(r) ? ' used' : '')} onClick={() => assign(r)}>{r}</button>)}</div>}
    </div>
  }
  return null
}

/** Beim Lückentext sitzen die Eingaben direkt im Satz. */
export function Prompt({ item, value, onChange, result, onEnter }) {
  if (item.type !== 'cloze') return <h1 className={'prompt' + (item.prompt.length > 160 ? ' long' : '')}>{item.prompt}</h1>
  const parts = item.prompt.split(/_{3,}/)
  return <h1 className={'prompt cloze' + (item.prompt.length > 160 ? ' long' : '')}>{parts.map((p, i) => <span key={i}>{p}{i < parts.length - 1 && <input
    className={result?.blanks ? (result.blanks[i] ? 'good' : 'bad') : ''} aria-label={`Lücke ${i + 1}`} autoComplete="off" autoCapitalize="none" spellCheck="false" enterKeyHint="done" disabled={!!result} value={value[i] ?? ''}
    onChange={(e) => { const n = [...value]; n[i] = e.target.value; onChange(n) }} onKeyDown={(e) => e.key === 'Enter' && onEnter?.()} />}</span>)}</h1>
}
