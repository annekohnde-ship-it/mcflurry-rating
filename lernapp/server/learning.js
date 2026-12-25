// Reine Lernlogik ohne Datenbank: Wiederholung, Ampel, Adaptivität, XP, Noten.
const DAY = 86400_000
const clamp = (x, a, b) => Math.min(b, Math.max(a, x))

/* ---------- Spaced Repetition ---------- */
// stability S (Tage): nach S Tagen liegt die geschätzte Erinnerungswahrscheinlichkeit bei 90 %.
export function recall(review, now) {
  if (!review?.last_at) return 0
  const t = Math.max(0, (now - review.last_at) / DAY)
  return Math.pow(1 + t / (9 * review.stability), -1)
}

export function nextReview(prev, { score, correct, confident, level, now }) {
  const r = prev ?? { stability: 0, reps: 0, lapses: 0, streak: 0, correct: 0, wrong: 0, last_at: null }
  const ease = 1.15 - 0.08 * level // schwierige Fragen kommen früher wieder
  let S
  if (!correct) S = r.last_at ? Math.max(0.3, r.stability * 0.25) : 0.3
  else if (!r.last_at) S = (confident ? 3 : 1) * ease
  else {
    // Sofortiges Wiederholen (Pauken) bringt kaum Stabilität – erst zeitlicher Abstand.
    const spacing = clamp((now - r.last_at) / DAY / r.stability, 0, 1.5)
    S = r.stability * (1 + 1.6 * ease * (confident ? 1 : 0.4) * spacing)
    if (r.stability < 1) S = Math.max(S, Math.min(1, S * 1.8))
  }
  S = clamp(S, 0.3, 180)
  const wait = correct ? Math.max(0.85, S) * DAY : 10 * 60_000
  return {
    stability: S, due_at: Math.round(now + wait), last_at: now, last_score: score,
    reps: r.reps + 1, lapses: r.lapses + (correct ? 0 : 1), streak: correct ? r.streak + 1 : 0,
    correct: r.correct + (correct ? 1 : 0), wrong: r.wrong + (correct ? 0 : 1), last_confident: confident ? 1 : 0,
  }
}

/** Wie dauerhaft sitzt das Wissen? 0 = gerade erst gelernt, 1 = über Wochen gefestigt. */
export const durability = (review) => (review?.last_at ? 1 - Math.exp(-review.stability / 6) : 0)

export function mastery(review, now) {
  if (!review?.last_at) return 0
  const acc = 0.5 * review.last_score + 0.5 * (review.correct / Math.max(1, review.reps))
  return recall(review, now) * acc * (0.5 + 0.5 * durability(review)) * (review.last_confident ? 1 : 0.85)
}

/* ---------- Ampel ---------- */
const mean = (xs, w = () => 1) => {
  const s = xs.reduce((a, x) => a + w(x), 0)
  return s ? xs.reduce((a, x) => a + w(x) * x.v, 0) / s : 0
}

/**
 * questions: [{topic_id, level, origin, review|null}]
 * topics:    [{id, title, importance, exam_share}]
 * exams:     [{percent}] neueste zuerst
 */
export function readiness({ questions, topics, exams, now }) {
  const maxShare = Math.max(0, ...topics.map((t) => t.exam_share || 0))
  const T = topics.map((t) => {
    const qs = questions.filter((q) => q.topic_id === t.id)
    const seen = qs.filter((q) => q.review)
    const need = Math.min(qs.length, Math.max(4, Math.ceil(qs.length * 0.6)))
    const coverage = need ? Math.min(1, seen.length / need) : 0
    const knowledge = mean(seen.map((q) => ({ v: mastery(q.review, now), l: q.level })), (x) => 1 + 0.25 * (x.l - 1))
    const score = coverage * knowledge
    return {
      id: t.id, title: t.title, total: qs.length, seen: seen.length, coverage, score,
      weight: ((t.importance || 2) / 2) * (1 + (maxShare ? (2 * (t.exam_share || 0)) / maxShare : 0)),
      status: !qs.length ? 'empty' : !seen.length ? 'open' : score >= 0.75 ? 'mastered' : score >= 0.4 ? 'learning' : 'weak',
    }
  })
  const active = T.filter((t) => t.total)
  const seen = questions.filter((q) => q.review)
  const w = (x) => x.w
  const topicScore = mean(active.map((t) => ({ v: t.score, w: t.weight })), w)
  const coverage = mean(active.map((t) => ({ v: t.coverage, w: t.weight })), w)
  const longterm = coverage * mean(seen.map((q) => ({ v: durability(q.review) * (q.review.last_score >= 0.7 ? 1 : 0) })))
  const confidence = coverage * mean(seen.map((q) => ({
    v: q.review.last_score >= 0.7 ? (q.review.last_confident ? 1 : 0.4) : 0,
  })))

  // Klausurniveau: Altklausur-Aufgaben, Level 4–5 und Probeklausuren
  const hard = questions.filter((q) => q.origin === 'exam' || q.level >= 4)
  const hardSeen = hard.filter((q) => q.review)
  const parts = []
  if (hard.length) {
    const cov = Math.min(1, hardSeen.length / Math.min(hard.length, Math.max(3, Math.ceil(hard.length * 0.5))))
    parts.push({ v: cov * mean(hardSeen.map((q) => ({ v: q.review.last_score * recall(q.review, now) }))), w: 1 })
  }
  if (exams.length) parts.push({ v: mean(exams.slice(0, 3).map((e, i) => ({ v: e.percent / 100, w: 3 - i })), w), w: 1.5 })
  const examLevel = parts.length ? mean(parts, w) : null

  const components = [
    { key: 'topics', label: 'Beherrschte Themen', value: topicScore, weight: 45, hint: 'Richtigkeit, Schwierigkeit und aktuelle Erinnerung je Thema, gewichtet nach Klausurrelevanz' },
    { key: 'exam', label: 'Klausurniveau', value: examLevel, weight: 25, hint: 'Altklausur-Aufgaben, Level 4–5 und Probeklausuren' },
    { key: 'coverage', label: 'Themenabdeckung', value: coverage, weight: 15, hint: 'Wie viel vom Stoff du überhaupt schon bearbeitet hast' },
    { key: 'longterm', label: 'Langzeitgedächtnis', value: longterm, weight: 10, hint: 'Wissen, das auch nach Tagen noch sitzt – nicht nur kurz auswendig gelernt' },
    { key: 'confidence', label: 'Antwortsicherheit', value: confidence, weight: 5, hint: 'Richtige Antworten, bei denen du dir sicher warst' },
  ]
  const usable = components.filter((c) => c.value !== null)
  let percent = usable.reduce((a, c) => a + c.value * c.weight, 0) / usable.reduce((a, c) => a + c.weight, 0) * 100
  const notes = []
  const repeated = seen.filter((q) => q.review.lapses >= 2 && q.review.last_score < 0.7).length
  const penalty = seen.length ? Math.min(8, (repeated / seen.length) * 40) : 0
  if (penalty >= 1) notes.push(`−${Math.round(penalty)} Punkte: ${repeated} ${repeated === 1 ? 'Frage' : 'Fragen'} mehrfach falsch beantwortet`)
  percent -= penalty
  if (examLevel === null && percent > 80) { percent = 80; notes.push('Auf 80 % begrenzt: noch keine klausurnahen Aufgaben vorhanden') }
  percent = Math.round(clamp(percent, 0, 100))

  const avgW = active.length ? active.reduce((a, t) => a + t.weight, 0) / active.length : 0
  const gaps = active.filter((t) => t.weight >= avgW * 0.9 && t.score < 0.4)
  let light = percent >= 75 ? 'green' : percent >= 45 ? 'yellow' : 'red'
  if (light === 'green' && (gaps.length || coverage < 0.7 || longterm < 0.45)) {
    light = 'yellow'
    notes.push(gaps.length ? `Noch nicht grün: Lücke im wichtigen Thema „${gaps[0].title}“` : coverage < 0.7 ? 'Noch nicht grün: erst unter 70 % des Stoffs bearbeitet' : 'Noch nicht grün: Das Wissen ist frisch. Wiederhole es an einem weiteren Tag, damit es bleibt')
  }
  if (seen.length < Math.min(10, questions.length) && light !== 'red') light = 'red'
  if (questions.length && seen.length < Math.min(10, questions.length)) notes.push('Noch wenige Antworten – die Einschätzung wird mit jeder Frage genauer')

  return {
    percent, light, notes, topics: T, answered: seen.length, total: questions.length,
    components: components.map((c) => ({ ...c, value: c.value === null ? null : Math.round(c.value * 100) })),
    text: assessment({ percent, light, T: active, seen: seen.length, total: questions.length, longterm, coverage, examLevel }),
  }
}

const list = (xs) => (xs.length < 2 ? xs.join('') : xs.slice(0, -1).join(', ') + ' und ' + xs.at(-1))

function assessment({ light, T, seen, total, longterm, coverage, examLevel }) {
  if (!total) return 'Lade Unterlagen hoch, damit Fragen entstehen und dein Stand gemessen werden kann.'
  if (!seen) return 'Noch keine Frage beantwortet. Starte eine Lerneinheit, um deinen Stand zu messen.'
  const weak = T.filter((t) => t.seen && t.score < 0.55).sort((a, b) => b.weight * (1 - b.score) - a.weight * (1 - a.score)).slice(0, 2).map((t) => `„${t.title}“`)
  const open = T.filter((t) => !t.seen).sort((a, b) => b.weight - a.weight)
  const s = [{
    green: 'Du bist gut vorbereitet und beherrschst die meisten Inhalte sicher.',
    yellow: 'Du hast solide Grundlagen, aber noch einzelne Lücken.',
    red: seen < 10 ? 'Für eine verlässliche Einschätzung fehlen noch Antworten.' : 'Es gibt noch große Lücken – für die Klausur reicht es aktuell nicht.',
  }[light]]
  if (weak.length) s.push(`Unsicher bist du vor allem bei ${list(weak)}.`)
  if (open.length) s.push(open.length === 1 ? `Noch offen: „${open[0].title}“.` : `${open.length} Themen hast du noch gar nicht bearbeitet, zum Beispiel „${open[0].title}“.`)
  else if (coverage > 0.6 && longterm < 0.4) s.push('Vieles ist frisch gelernt: Wiederhole es an mehreren Tagen, damit es bleibt.')
  else if (examLevel !== null && examLevel < 0.5) s.push('Übe jetzt mehr Aufgaben auf Klausurniveau.')
  return s.join(' ')
}

/* ---------- Adaptiver Schwierigkeitsgrad ---------- */
/** attempts: älteste zuerst [{level, correct}] → Level 1–5 (Kommazahl) */
export function adaptiveLevel(attempts) {
  let a = 1.4
  for (const x of attempts.slice(-30)) {
    if (x.correct) a += x.level >= Math.floor(a) ? 0.25 : 0.08
    else a -= x.level <= Math.ceil(a) ? 0.35 : 0.1
    a = clamp(a, 1, 5)
  }
  return a
}

/** Wählt Fragen: Fälliges und Fehler zuerst, dann neue Fragen nahe am Ziel-Level in schwachen Themen. */
export function pickQuestions(pool, { target, size, now, topicScores = {}, rnd = Math.random }) {
  const scored = pool.map((q) => {
    const r = q.review
    let s
    if (!r) s = 2.2
    else if (r.last_score < 0.7) s = now - r.last_at < 5 * 60_000 ? 0.5 : 3.4
    else if (r.due_at <= now) s = 2.8 + Math.min(1, (now - r.due_at) / DAY / Math.max(1, r.stability))
    else s = now - r.last_at < 3600_000 ? -4 : 0
    s -= Math.abs(q.level - target) * 0.8
    s += 1 - (topicScores[q.topic_id] ?? 0)
    s += rnd() * 0.9
    return { q, s }
  })
  return scored.sort((a, b) => b.s - a.s).slice(0, size).map((x) => x.q).sort((a, b) => a.level - b.level)
}

/* ---------- Gamification ---------- */
export const XP = { 1: 10, 2: 15, 3: 20, 4: 30, 5: 40 }
export function xpFor({ level, score, correct, steps = 1, correctToday }) {
  if (!correct) return 0
  if (correctToday) return 2 // keine XP-Farm durch dieselbe Frage
  return Math.round(XP[level] * score * (1 + (steps - 1) * 0.35))
}
export const LEVEL_NAMES = ['Ersti', 'Mitschreiber:in', 'Tutoriumsgast', 'Übungsprofi', 'Bibliotheksstamm', 'Klausurkenner:in', 'Tutor:in', 'Überflieger:in', 'Lehrstuhlhilfe', 'Summa cum laude']
export function levelInfo(xp) {
  let n = 1
  while (50 * n * (n + 1) <= xp) n++
  const from = 50 * n * (n - 1), to = 50 * n * (n + 1)
  return { level: n, name: LEVEL_NAMES[Math.min(n, LEVEL_NAMES.length) - 1], from, to, progress: (xp - from) / (to - from) }
}

export const dayOf = (ts, tz) => {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'Europe/Berlin' }).format(ts) }
  catch { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(ts) }
}
export const shiftDay = (day, n) => new Date(Date.parse(day + 'T12:00:00Z') + n * DAY).toISOString().slice(0, 10)

/** Serie zählt weiter, solange heute oder gestern gelernt wurde. */
export function streak(days, today) {
  const set = new Set(days)
  let d = set.has(today) ? today : shiftDay(today, -1)
  let n = 0
  while (set.has(d)) { n++; d = shiftDay(d, -1) }
  return { count: n, today: set.has(today) }
}

/* ---------- Note ---------- */
const SCALE = [[95, '1,0'], [90, '1,3'], [85, '1,7'], [80, '2,0'], [75, '2,3'], [70, '2,7'], [65, '3,0'], [60, '3,3'], [55, '3,7'], [50, '4,0']]
export const gradeFor = (percent) => SCALE.find(([p]) => percent >= p)?.[1] ?? '5,0'
