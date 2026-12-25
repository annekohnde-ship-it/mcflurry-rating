import { parseNumberInput } from '../shared/calc.js'

export const normalize = (s) =>
  String(s ?? '').normalize('NFKC').toLowerCase().replace(/ß/g, 'ss').replace(/[^\p{L}\p{N}%]+/gu, ' ').trim()

function levenshtein(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    for (let j = 1; j <= b.length; j++)
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    prev = cur
  }
  return prev[b.length]
}

/**
 * Verzeiht einen einzelnen Tippfehler, aber nur in langen Wörtern und nicht am Wortanfang:
 * Kapital/Kapitel, Mikro-/Makroökonomie oder Induktion/Deduktion sind verschiedene Begriffe.
 */
export function textMatches(input, accepted) {
  const a = normalize(input).replace(/^(der|die|das|ein|eine) /, '')
  if (!a) return null
  for (const raw of accepted) {
    const b = normalize(raw).replace(/^(der|die|das|ein|eine) /, '')
    if (a === b) return 'exact'
  }
  for (const raw of accepted) {
    const b = normalize(raw).replace(/^(der|die|das|ein|eine) /, '')
    if (/\d/.test(b) || b.length < 9 || a.slice(0, 5) !== b.slice(0, 5)) continue
    if (levenshtein(a, b) <= 1) return 'typo'
  }
  return null
}

export function numberMatches(input, { number, tolerance = 0, unit = '' }) {
  const tol = Math.max(Math.abs(tolerance), Math.abs(number) * 0.005, 1e-9)
  const cand = parseNumberInput(input)
  return cand.some((x) => Math.abs(x - number) <= tol || (unit.trim() === '%' && Math.abs(x * 100 - number) <= tol))
}

const fmt = (n) => n.toLocaleString('de-DE', { maximumFractionDigits: 6 })

/** Lesbare Musterlösung für jeden Fragetyp. */
export function solutionText(item) {
  const p = item.payload
  switch (item.type) {
    case 'mc': return p.correct.map((i) => p.options[i]).join(' · ')
    case 'tf': return p.correct ? 'Richtig' : 'Falsch'
    case 'cloze': return p.blanks.map((b) => b[0]).join(' · ')
    case 'match': return p.pairs.map((x) => `${x.left} → ${x.right}`).join('\n')
    case 'numeric': return `${fmt(p.number)}${p.unit ? ' ' + p.unit : ''}`
    case 'open': return p.model_answer
    default: return ''
  }
}

/**
 * Wertet eine Antwort aus. `gradeOpen(item, text)` ist optional (KI);
 * ohne sie liefert eine offene Frage {needsSelf:true}.
 */
export async function grade(item, answer, { selfScore, gradeOpen } = {}) {
  const p = item.payload
  const solution = solutionText(item)
  switch (item.type) {
    case 'mc': {
      const given = [...new Set(Array.isArray(answer) ? answer.map(Number) : [])].sort()
      const ok = given.length === p.correct.length && [...p.correct].sort().every((x, i) => x === given[i])
      return { score: ok ? 1 : 0, solution, correct_options: p.correct }
    }
    case 'tf': return { score: answer === p.correct ? 1 : 0, solution, correct_bool: p.correct }
    case 'cloze': {
      const res = p.blanks.map((b, i) => textMatches(answer?.[i], b))
      return { score: res.filter(Boolean).length / res.length, solution, blanks: res.map(Boolean), typo: res.includes('typo') }
    }
    case 'match': {
      const res = p.pairs.map((x, i) => answer?.[i] === x.right)
      return { score: res.filter(Boolean).length / res.length, solution, matches: res }
    }
    case 'numeric': return { score: numberMatches(answer, p) ? 1 : 0, solution }
    case 'open': {
      const text = String(answer ?? '').trim()
      if (selfScore !== undefined) return { score: Math.min(1, Math.max(0, Number(selfScore) || 0)), solution, self: true }
      if (gradeOpen) {
        if (!text) return { score: 0, solution, feedback: 'Keine Antwort eingegeben.' }
        try {
          const r = await gradeOpen(item, text)
          return { score: r.score, solution, feedback: r.feedback, ai: true }
        } catch (e) {
          console.error('KI-Bewertung fehlgeschlagen:', e.message)
        }
      }
      return { needsSelf: true, solution, key_points: p.key_points }
    }
    default: throw new Error('Unbekannter Fragetyp ' + item.type)
  }
}

export const PASS = 0.7
