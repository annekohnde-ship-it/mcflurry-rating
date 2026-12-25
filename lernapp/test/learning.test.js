import test from 'node:test'
import assert from 'node:assert/strict'
import { evaluate, parseNumberInput } from '../shared/calc.js'
import { grade, numberMatches, textMatches } from '../server/grading.js'
import { adaptiveLevel, gradeFor, levelInfo, nextReview, pickQuestions, readiness, recall, streak, xpFor } from '../server/learning.js'
import { toItem } from '../server/items.js'
import { verifyQuote } from '../server/extract.js'
import { composeExam } from '../server/exams.js'

const DAY = 86400_000
const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) < e, `${a} ≉ ${b}`)

test('Rechner', () => {
  for (const [x, y] of [['2+3*4', 14], ['(2+3)*4', 20], ['2^3^2', 512], ['-2^2', -4], ['200+10%', 220], ['200*10%', 20], ['√16+1', 5], ['√(9)*2', 6], ['2(3+4)', 14], ['1,5×2', 3], ['5!', 120], ['100000/(1+0.05)^3', 86383.7598531476], ['2^-1', 0.5], ['ln(e)', 1], ['2π', 2 * Math.PI], ['1E3+1', 1001], ['6/2(1+2)', 9]]) near(evaluate(x), y, 1e-6)
  near(evaluate('sin(90)', { deg: true }), 1)
  for (const x of ['1/0', '2+', 'constructor(1)', 'foo', '2)', '√(-1)']) assert.throws(() => evaluate(x), undefined, x)
})
test('Zahleneingaben im deutschen Format', () => {
  assert.deepEqual(parseNumberInput('1.234,56 €'), [1234.56])
  assert.deepEqual(parseNumberInput('1.234'), [1234, 1.234])
  assert.deepEqual(parseNumberInput('abc'), [])
  assert.ok(numberMatches('10.000', { number: 10000, unit: '€' }))
  assert.ok(numberMatches('0,05', { number: 5, unit: '%' }))
  assert.ok(!numberMatches('9900', { number: 10000 }))
  assert.ok(!numberMatches('', { number: 0 }))
})
test('Textantworten: Tippfehler ja, andere Begriffe nein', () => {
  assert.equal(textMatches('die Abschreibung', ['Abschreibung']), 'exact')
  assert.equal(textMatches('Abschreibng', ['Abschreibung']), 'typo')
  assert.equal(textMatches('Induktion', ['Deduktion']), null)
  assert.equal(textMatches('exogen', ['endogen']), null)
  assert.equal(textMatches('Passiva', ['Aktiva']), null)
  for (const [x, y] of [['Kapitel', 'Kapital'], ['Mikroökonomie', 'Makroökonomie'], ['interpersonell', 'intrapersonell'], ['2021', '2022']]) assert.equal(textMatches(x, [y]), null)
})
const blank = { prompt: 'x', options: [], correct_options: [], blanks: [], pairs: [], key_points: [], explanation: '' }
test('KI-Ausgaben werden geprüft und nachgerechnet', () => {
  assert.ok(toItem({ ...blank, type: 'numeric', number: 10000, unit: '€', check_expression: '50000/5' }).item)
  assert.equal(toItem({ ...blank, type: 'numeric', number: 12000, unit: '€', check_expression: '50000/5' }).error, 'Rechenprüfung fehlgeschlagen')
  assert.ok(toItem({ ...blank, type: 'mc', options: ['a', 'b'], correct_options: [2] }).error)
  assert.ok(toItem({ ...blank, type: 'cloze', prompt: 'ohne Lücke', blanks: [{ accepted: ['a'] }] }).error)
})
test('Zitate werden gegen das Dokument geprüft', () => {
  const pages = [{ page: 1, text: 'Etwas anderes.' }, { page: 2, text: 'Die Bilanz ist eine\nGegen­überstellung von Vermögen und Kapital.' }]
  assert.deepEqual(verifyQuote(pages, 1, 'Die Bilanz ist eine Gegenüberstellung von Vermögen'), { page: 2, verified: true })
  assert.equal(verifyQuote(pages, 2, 'Die Inflation steigt durch höhere Geldmenge stark an').verified, false)
})
test('Bewertung aller Formate', async () => {
  const s = async (type, payload, a, o) => (await grade({ type, payload }, a, o)).score
  assert.equal(await s('mc', { options: ['a', 'b', 'c'], correct: [0, 2] }, [2, 0]), 1)
  assert.equal(await s('mc', { options: ['a', 'b', 'c'], correct: [0, 2] }, [0]), 0)
  assert.equal(await s('tf', { correct: false }, false), 1)
  assert.equal(await s('tf', { correct: false }, null), 0)
  assert.equal(await s('match', { pairs: [{ left: 'a', right: '1' }, { left: 'b', right: '2' }] }, ['1', '1']), 0.5)
  assert.equal((await grade({ type: 'open', payload: { model_answer: 'x', key_points: [] } }, 'y')).needsSelf, true)
})

test('Wiederholung: Abstand wächst, Fehler kommen schnell zurück, Pauken zählt kaum', () => {
  const now = 1e12, o = { score: 1, correct: true, confident: true, level: 2 }
  const a = nextReview(null, { ...o, now })
  const cram = nextReview(a, { ...o, now: now + 60_000 })
  const spaced = nextReview(a, { ...o, now: a.due_at })
  assert.ok(cram.stability < a.stability * 1.05)
  assert.ok(spaced.stability > a.stability * 2)
  const wrong = nextReview(spaced, { ...o, correct: false, score: 0, now: spaced.due_at })
  assert.equal(wrong.due_at - spaced.due_at, 600_000)
  assert.equal(wrong.lapses, 1)
  assert.ok(nextReview(null, { ...o, confident: false, now }).due_at < a.due_at)
  assert.ok(nextReview(null, { ...o, level: 5, now }).due_at < a.due_at)
  near(recall(a, now + a.stability * DAY), 0.9)
})

const topics = [{ id: 1, title: 'A', importance: 3, exam_share: 10 }, { id: 2, title: 'B', importance: 2, exam_share: 0 }]
const mk = (n, f) => Array.from({ length: n }, (_, i) => ({ topic_id: (i % 2) + 1, level: (i % 5) + 1, origin: i % 5 === 3 ? 'exam' : 'theory', review: f(i) }))
const now = 1e12
const learn = (times, ok = true) => { let r = null, t = now - times.at(-1) * DAY; const t0 = t; for (const d of times) { t = t0 + d * DAY; r = nextReview(r, { score: ok ? 1 : 0, correct: ok, confident: true, level: 2, now: t }) } return r }
test('Ampel: leer/rot, frisch gepaukt höchstens gelb, gefestigt grün', () => {
  assert.equal(readiness({ questions: mk(20, () => null), topics, exams: [], now }).light, 'red')
  const fresh = readiness({ questions: mk(20, () => learn([0])), topics, exams: [], now })
  assert.equal(fresh.light, 'yellow')
  const solid = readiness({ questions: mk(20, () => learn([0, 3, 10])), topics, exams: [], now })
  assert.equal(solid.light, 'green')
  assert.ok(solid.percent > fresh.percent)
  assert.equal(readiness({ questions: mk(20, () => learn([0, 1], false)), topics, exams: [], now }).light, 'red')
})
test('Ampel: Lücke im wichtigen Thema verhindert Grün; Vergessen senkt den Wert', () => {
  const gap = readiness({ questions: mk(20, (i) => (i % 2 ? learn([0, 3, 10]) : null)), topics, exams: [{ percent: 95 }], now })
  assert.notEqual(gap.light, 'green')
  const qs = mk(20, () => learn([0, 3]))
  assert.ok(readiness({ questions: qs, topics, exams: [], now: now + 40 * DAY }).percent < readiness({ questions: qs, topics, exams: [], now }).percent)
})
test('Ampel: schlechte Probeklausur zieht herunter', () => {
  const questions = mk(20, () => learn([0, 3, 10]))
  assert.ok(readiness({ questions, topics, exams: [{ percent: 30 }], now }).percent < readiness({ questions, topics, exams: [{ percent: 90 }], now }).percent - 5)
})
test('Adaptives Level und Auswahl', () => {
  assert.ok(adaptiveLevel([]) < 2)
  assert.equal(adaptiveLevel(Array(20).fill({ level: 5, correct: 1 })), 5)
  assert.equal(adaptiveLevel(Array(20).fill({ level: 1, correct: 0 })), 1)
  const pool = [{ id: 1, topic_id: 1, level: 2, review: { last_score: 0, last_at: now - DAY, due_at: now - DAY, stability: 0.3 } }, { id: 2, topic_id: 1, level: 2, review: { last_score: 1, last_at: now - 1000, due_at: now + DAY, stability: 3 } }]
  assert.equal(pickQuestions(pool, { target: 2, size: 1, now })[0].id, 1)
})
test('XP, Level, Serie, Note', () => {
  assert.equal(xpFor({ level: 5, score: 1, correct: true }), 40)
  assert.equal(xpFor({ level: 5, score: 1, correct: true, correctToday: true }), 2)
  assert.equal(levelInfo(99).level, 1); assert.equal(levelInfo(100).level, 2); assert.equal(levelInfo(300).level, 3)
  assert.deepEqual(streak(['2026-03-01', '2026-02-28', '2026-02-26'], '2026-03-02'), { count: 2, today: false })
  assert.equal(streak(['2026-02-28'], '2026-03-02').count, 0)
  assert.equal(gradeFor(50), '4,0'); assert.equal(gradeFor(49.9), '5,0'); assert.equal(gradeFor(97), '1,0')
})
test('Prüfung folgt Zeit, Punkten und bevorzugt Altklausuren', () => {
  const pool = Array.from({ length: 60 }, (_, i) => ({ id: i, topic_id: i % 3, origin: i < 10 ? 'exam' : 'theory', level: 3, points: i < 10 ? 10 : 3 }))
  const e = composeExam({ pool, profile: { duration_minutes: 90, total_points: 90 }, minutes: 60, topicWeight: () => 1 })
  assert.equal(e.minutes, 60); assert.equal(e.basis, 'exam')
  assert.ok(e.points >= 51 && e.points <= 66)
  const small = composeExam({ pool: pool.slice(20, 30), profile: null, minutes: 60, topicWeight: () => 1 })
  assert.equal(small.minutes, 30); assert.equal(small.basis, 'theory')
})
