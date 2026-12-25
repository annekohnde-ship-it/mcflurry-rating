import { gradeFor } from './learning.js'
import { grade, PASS, solutionText } from './grading.js'
import { publicItem } from './items.js'

/** Klausurstil aus allen analysierten Altklausuren eines Fachs. */
export function examProfile(db, subjectId) {
  const docs = db.all(`SELECT name,analysis FROM documents WHERE subject_id=? AND kind='exam' AND status='done' AND analysis IS NOT NULL`, subjectId).map((d) => ({ name: d.name, ...JSON.parse(d.analysis) }))
  if (!docs.length) return null
  const avg = (k) => { const v = docs.filter((d) => d.doc_type === 'exam' && d[k] > 0).map((d) => d[k]); return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : 0 }
  const types = new Map()
  for (const d of docs) for (const t of d.task_types) types.set(t.name, (types.get(t.name) ?? 0) + t.count)
  const main = docs.find((d) => d.doc_type === 'exam') ?? docs[0]
  return {
    documents: docs.length, duration_minutes: avg('duration_minutes'), total_points: avg('total_points'), structure: main.structure, difficulty: main.difficulty,
    task_types: [...types].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count).slice(0, 8),
    methods: [...new Set(docs.flatMap((d) => d.methods))].slice(0, 12),
  }
}

/** Stellt eine Klausur zusammen: Altklausur-Aufgaben zuerst, Themenanteile wie im Original. */
export function composeExam({ pool, profile, minutes, topicWeight, rnd = Math.random }) {
  const rate = profile?.total_points && profile.duration_minutes ? profile.total_points / profile.duration_minutes : 1
  const target = minutes * rate
  const chosen = [], taken = new Map()
  let points = 0
  const fill = (cands, limit) => {
    cands = cands.map((q) => ({ q, r: rnd() }))
    while (cands.length && points < limit) {
      // Thema mit dem größten Rückstand gegenüber seinem Soll-Anteil bevorzugen
      const need = ({ q, r }) => topicWeight(q.topic_id) / (1 + (taken.get(q.topic_id) ?? 0)) * (0.6 + 0.8 * r)
      const fits = cands.filter(({ q }) => points + q.points <= target * 1.1)
      if (!fits.length) break
      const best = fits.reduce((a, b) => (need(b) > need(a) ? b : a))
      cands.splice(cands.indexOf(best), 1)
      chosen.push(best.q); points += best.q.points
      taken.set(best.q.topic_id, (taken.get(best.q.topic_id) ?? 0) + best.q.points)
    }
  }
  const tasks = pool.filter((q) => q.origin === 'exam')
  fill(tasks, target * 0.85)
  fill(pool.filter((q) => q.origin !== 'exam' && q.level >= 3), target)
  fill(pool.filter((q) => q.origin !== 'exam' && q.level < 3), target)
  if (!chosen.length && pool.length) { chosen.push(pool[0]); points = pool[0].points }
  // Zu kleiner Fragenpool → Zeit anteilig kürzen
  const real = points < target * 0.85 ? Math.max(5, Math.round(points / rate)) : minutes
  return { questions: chosen, points, minutes: real, basis: chosen.some((q) => q.origin === 'exam') ? 'exam' : 'theory' }
}

export const itemsOf = (q) => (q.type === 'task' ? q.payload.steps : [{ type: q.type, prompt: q.prompt, payload: q.payload, explanation: q.explanation }])

export function publicExam(exam, loadQuestion) {
  const groups = JSON.parse(exam.items).map(({ id, points }) => {
    const q = loadQuestion(id)
    if (!q) return null
    const its = itemsOf(q)
    return { id, points, title: q.type === 'task' ? q.prompt : '', label: q.payload.label ?? '', context: q.context, topic: q.topic, issue: q.issue, items: its.map((x, i) => ({ key: `${id}.${i}`, points: points / its.length, ...publicItem(x) })) }
  }).filter(Boolean)
  return { id: exam.id, subject_id: exam.subject_id, started_at: exam.started_at, minutes: exam.minutes, ends_at: exam.started_at + exam.minutes * 60_000, basis: exam.basis, answers: JSON.parse(exam.answers), groups }
}

const answered = (a) => a !== undefined && a !== null && a !== '' && !(Array.isArray(a) && !a.some((x) => x !== '' && x != null))

export async function gradeExam(exam, loadQuestion, gradeOpen) {
  const answers = JSON.parse(exam.answers)
  const qs = JSON.parse(exam.items).map((x) => ({ ...x, q: loadQuestion(x.id) })).filter((x) => x.q)
  const groups = await Promise.all(qs.map(async ({ id, points, q }) => {
    const its = itemsOf(q)
    const items = await Promise.all(its.map(async (it, i) => {
      const a = answers[`${id}.${i}`]
      const base = { prompt: it.prompt, type: it.type, solution: solutionText(it), explanation: it.explanation, given: describe(it, a), max: points / its.length }
      if (!answered(a)) return { ...base, score: 0, skipped: true }
      const g = await grade({ ...it, context: q.context }, a, { gradeOpen })
      return g.needsSelf ? { ...base, ungraded: true } : { ...base, score: g.score, feedback: g.feedback }
    }))
    return { id, topic: q.topic, topic_id: q.topic_id, title: q.type === 'task' ? q.prompt : '', label: q.payload.label ?? '', items }
  }))
  const all = groups.flatMap((g) => g.items.map((i) => ({ ...i, topic: g.topic })))
  const counted = all.filter((i) => !i.ungraded)
  const max = counted.reduce((a, i) => a + i.max, 0)
  const got = counted.reduce((a, i) => a + i.max * i.score, 0)
  const percent = max ? Math.round((got / max) * 1000) / 10 : 0
  const topics = new Map()
  for (const i of counted) { const t = topics.get(i.topic) ?? { topic: i.topic, got: 0, max: 0 }; t.got += i.max * i.score; t.max += i.max; topics.set(i.topic, t) }
  return {
    groups, percent, got: Math.round(got * 10) / 10, max: Math.round(max * 10) / 10, grade: gradeFor(percent), passed: percent >= 50,
    topics: [...topics.values()].map((t) => ({ ...t, percent: Math.round((t.got / t.max) * 100) })).sort((a, b) => a.percent - b.percent),
    errors: {
      skipped: counted.filter((i) => i.skipped).length, calculation: counted.filter((i) => !i.skipped && i.type === 'numeric' && i.score < PASS).length,
      concept: counted.filter((i) => !i.skipped && i.type !== 'numeric' && i.score < PASS).length, right: counted.filter((i) => i.score >= PASS).length, ungraded: all.length - counted.length,
    },
  }
}

function describe(it, a) {
  if (!answered(a)) return ''
  const p = it.payload
  if (it.type === 'mc') return a.map((i) => p.options[i]).filter(Boolean).join(' · ')
  if (it.type === 'tf') return a ? 'Richtig' : 'Falsch'
  if (it.type === 'match') return p.pairs.map((x, i) => `${x.left} → ${a[i] ?? '–'}`).join('\n')
  if (it.type === 'cloze') return a.join(' · ')
  return String(a)
}
