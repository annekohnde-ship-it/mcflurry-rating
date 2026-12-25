import { evaluate } from '../shared/calc.js'

const str = (s) => String(s ?? '').trim()

/** Prüft ein von der KI geliefertes Aufgabenelement streng. → {item} oder {error} */
export function toItem(raw) {
  const prompt = str(raw.prompt)
  if (!prompt) return { error: 'leere Frage' }
  const base = { type: raw.type, prompt, explanation: str(raw.explanation), issue: '' }
  const ok = (payload, issue = '') => ({ item: { ...base, payload, issue } })
  switch (raw.type) {
    case 'mc': {
      const options = raw.options.map(str)
      const correct = [...new Set(raw.correct_options)].sort((a, b) => a - b)
      if (options.length < 2 || options.some((o) => !o) || new Set(options).size !== options.length) return { error: 'ungültige Optionen' }
      if (!correct.length || correct.length === options.length || correct.some((i) => !Number.isInteger(i) || i < 0 || i >= options.length)) return { error: 'ungültige Lösung' }
      return ok({ options, correct })
    }
    case 'tf': return ok({ correct: !!raw.statement_true })
    case 'cloze': {
      const blanks = raw.blanks.map((b) => b.accepted.map(str).filter(Boolean))
      const gaps = prompt.split(/_{3,}/).length - 1
      if (!gaps || gaps !== blanks.length || blanks.some((b) => !b.length)) return { error: 'Lücken passen nicht' }
      return ok({ blanks })
    }
    case 'match': {
      const pairs = raw.pairs.map((p) => ({ left: str(p.left), right: str(p.right) }))
      const uniq = (k) => new Set(pairs.map((p) => p[k])).size === pairs.length
      if (pairs.length < 2 || pairs.length > 6 || pairs.some((p) => !p.left || !p.right) || !uniq('left') || !uniq('right')) return { error: 'ungültige Paare' }
      return ok({ pairs })
    }
    case 'numeric': {
      const number = Number(raw.number)
      if (!Number.isFinite(number)) return { error: 'keine Zahl' }
      const unit = str(raw.unit), expression = str(raw.check_expression)
      const p = { number, tolerance: Math.abs(Number(raw.tolerance) || 0), unit, expression }
      if (!expression) return ok(p, 'Das Ergebnis konnte nicht automatisch nachgerechnet werden.')
      try {
        const v = evaluate(expression)
        const tol = Math.max(p.tolerance, Math.abs(number) * 0.01, 1e-6)
        if (Math.abs(v - number) <= tol || (unit === '%' && Math.abs(v * 100 - number) <= tol)) return ok(p)
        return { error: 'Rechenprüfung fehlgeschlagen' }
      } catch { return ok(p, 'Das Ergebnis konnte nicht automatisch nachgerechnet werden.') }
    }
    case 'open': {
      const model_answer = str(raw.model_answer)
      if (!model_answer) return { error: 'keine Musterantwort' }
      return ok({ model_answer, key_points: raw.key_points.map(str).filter(Boolean) })
    }
    default: return { error: 'unbekannter Typ' }
  }
}

const shuffle = (a) => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]] } return a }

/** Fassung für den Client – ohne Lösungen. */
export function publicItem(it) {
  const p = it.payload
  const o = { type: it.type, prompt: it.prompt }
  if (it.type === 'mc') Object.assign(o, { options: shuffle(p.options.map((text, i) => ({ i, text }))), multi: p.correct.length > 1 })
  if (it.type === 'match') Object.assign(o, { lefts: p.pairs.map((x) => x.left), rights: shuffle(p.pairs.map((x) => x.right)) })
  if (it.type === 'numeric') o.unit = p.unit
  return o
}
