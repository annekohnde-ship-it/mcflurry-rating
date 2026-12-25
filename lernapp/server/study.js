// Verbindet Datenbank und Lernlogik.
import { adaptiveLevel, dayOf, levelInfo, nextReview, readiness, shiftDay, streak, xpFor, mastery } from './learning.js'
import { PASS } from './grading.js'

const MIN = 60_000
export const ACHIEVEMENTS = [
  { key: 'first', title: 'Losgefahren', text: 'Erste Frage richtig beantwortet', goal: 1, of: (s) => s.correct },
  { key: 'c100', title: 'Hunderter', text: '100 Fragen richtig beantwortet', goal: 100, of: (s) => s.correct },
  { key: 'c500', title: 'Vielfahrer:in', text: '500 Fragen richtig beantwortet', goal: 500, of: (s) => s.correct },
  { key: 'week', title: 'Eine Woche am Stück', text: '7 Tage in Folge gelernt', goal: 7, of: (s) => s.streak },
  { key: 'month', title: 'Dauerbrenner', text: '30 Tage in Folge gelernt', goal: 30, of: (s) => s.streak },
  { key: 'chapter', title: 'Kapitel abgeschlossen', text: 'Alle Fragen eines Kapitels richtig beantwortet', goal: 1, of: (s) => s.chapters },
  { key: 'topic', title: 'Thema gemeistert', text: 'Alle Fragen eines Themas richtig und dauerhaft gefestigt', goal: 1, of: (s) => s.topics },
  { key: 'tasks', title: 'Altklausur-Profi', text: '10 Altklausur-Aufgaben richtig gelöst', goal: 10, of: (s) => s.tasks },
  { key: 'exam', title: 'Probe bestanden', text: 'Eine Probeklausur bestanden', goal: 1, of: (s) => s.exams },
  { key: 'green', title: 'Freie Fahrt', text: 'Ein Fach auf Grün gebracht', goal: 1, of: (s) => s.green },
]

export function createStudy({ db }) {
  const rv = 'r.stability,r.due_at,r.last_at,r.last_score,r.reps,r.lapses,r.streak,r.correct,r.wrong,r.last_confident'
  const withReview = (q) => ({ ...q, review: q.last_at ? { stability: q.stability, due_at: q.due_at, last_at: q.last_at, last_score: q.last_score, reps: q.reps, lapses: q.lapses, streak: q.streak, correct: q.correct, wrong: q.wrong, last_confident: q.last_confident } : null })

  /** Leichtgewichtige Fragenliste mit Wiederholungsstand. */
  const pool = (subjectId) => db.all(`SELECT q.id,q.subject_id,q.topic_id,q.origin,q.type,q.level,q.points,q.prompt,${rv} FROM questions q LEFT JOIN reviews r ON r.question_id=q.id WHERE q.subject_id=? AND q.hidden=0`, subjectId).map(withReview)

  const topicsOf = (subjectId) => db.all(`SELECT t.id,t.title,t.summary,t.importance,t.chapter_id,c.title chapter,
    COALESCE((SELECT SUM(points) FROM questions q WHERE q.topic_id=t.id AND q.origin='exam' AND q.hidden=0),0) exam_share
    FROM topics t JOIN chapters c ON c.id=t.chapter_id WHERE t.subject_id=? ORDER BY c.id,t.id`, subjectId)

  function subjectReadiness(subjectId, now = Date.now(), questions = pool(subjectId)) {
    const topics = topicsOf(subjectId)
    const exams = db.all('SELECT percent FROM exams WHERE subject_id=? AND percent IS NOT NULL ORDER BY submitted_at DESC LIMIT 3', subjectId)
    const r = readiness({ questions, topics, exams, now })
    r.topics = r.topics.map((t, i) => ({ ...t, chapter: topics[i].chapter, chapter_id: topics[i].chapter_id, summary: topics[i].summary, exam_share: topics[i].exam_share }))
    return r
  }

  const abilityLevel = (subjectId) => adaptiveLevel(db.all('SELECT level,correct FROM attempts WHERE subject_id=? ORDER BY id DESC LIMIT 30', subjectId).reverse())

  function stats(user, now = Date.now()) {
    const today = dayOf(now, user.tz)
    const days = db.all('SELECT * FROM days WHERE user_id=? ORDER BY day DESC LIMIT 400', user.id)
    const d = days.find((x) => x.day === today) ?? { answered: 0, correct: 0, xp: 0, seconds: 0 }
    const done = user.goal_type === 'minutes' ? Math.floor(d.seconds / 60) : d.answered
    return { today, xp: user.xp, ...levelInfo(user.xp), streak: streak(days.filter((x) => x.answered).map((x) => x.day), today), goal: { type: user.goal_type, value: user.goal_value, done }, day: { answered: d.answered, correct: d.correct, xp: d.xp, seconds: d.seconds } }
  }

  function counters(user, now) {
    const one = (sql, ...p) => Object.values(db.get(sql, ...p))[0] ?? 0
    const perGroup = (col) => db.all(`SELECT q.${col} g,${rv} FROM questions q JOIN subjects s ON s.id=q.subject_id LEFT JOIN reviews r ON r.question_id=q.id WHERE s.user_id=? AND q.hidden=0`, user.id)
    const groups = (rows, ok) => {
      const m = new Map()
      for (const x of rows) m.set(x.g, (m.get(x.g) ?? true) && !!ok(x))
      return [...m.values()].filter(Boolean).length
    }
    const byTopic = perGroup('topic_id').map((x) => ({ ...x, ch: 0 }))
    const chapterOf = new Map(db.all('SELECT t.id,t.chapter_id FROM topics t JOIN subjects s ON s.id=t.subject_id WHERE s.user_id=?', user.id).map((t) => [t.id, t.chapter_id]))
    return {
      correct: one('SELECT COUNT(*) FROM attempts WHERE user_id=? AND correct=1', user.id),
      tasks: one(`SELECT COUNT(DISTINCT question_id) FROM attempts WHERE user_id=? AND correct=1 AND origin='exam'`, user.id),
      exams: one('SELECT COUNT(*) FROM exams WHERE user_id=? AND percent>=50', user.id),
      green: one(`SELECT COUNT(DISTINCT l.subject_id) FROM readiness_log l JOIN subjects s ON s.id=l.subject_id WHERE s.user_id=? AND l.light='green'`, user.id),
      streak: stats(user, now).streak.count,
      chapters: groups(byTopic.map((x) => ({ ...x, g: chapterOf.get(x.g) })), (x) => x.last_at && x.last_score >= PASS),
      topics: groups(byTopic, (x) => x.last_at && mastery(withReview(x).review, now) >= 0.75),
    }
  }

  function achievements(user, now = Date.now()) {
    const c = counters(user, now)
    const have = new Map(db.all('SELECT key,at FROM achievements WHERE user_id=?', user.id).map((x) => [x.key, x.at]))
    const fresh = []
    const all = ACHIEVEMENTS.map(({ of, ...a }) => {
      const value = Math.min(a.goal, of(c))
      if (value >= a.goal && !have.has(a.key)) {
        db.run('INSERT OR IGNORE INTO achievements VALUES(?,?,?)', user.id, a.key, now)
        have.set(a.key, now); fresh.push({ key: a.key, title: a.title, text: a.text })
      }
      return { ...a, value: have.has(a.key) ? a.goal : value, at: have.get(a.key) ?? null }
    })
    return { all, fresh }
  }

  function addDay(user, now, f) {
    db.run(`INSERT INTO days(user_id,day,answered,correct,xp,seconds) VALUES(?,?,?,?,?,?) ON CONFLICT(user_id,day) DO UPDATE SET
      answered=answered+excluded.answered,correct=correct+excluded.correct,xp=xp+excluded.xp,seconds=seconds+excluded.seconds`,
    user.id, dayOf(now, user.tz), f.answered ?? 0, f.correct ?? 0, f.xp ?? 0, f.seconds ?? 0)
    if (f.xp) db.run('UPDATE users SET xp=xp+? WHERE id=?', f.xp, user.id)
  }

  function logReadiness(user, subjectId, now) {
    const r = subjectReadiness(subjectId, now)
    db.run('INSERT INTO readiness_log VALUES(?,?,?,?) ON CONFLICT(subject_id,day) DO UPDATE SET percent=excluded.percent,light=excluded.light', subjectId, dayOf(now, user.tz), r.percent, r.light)
    return r
  }

  /** Verbucht eine vollständig beantwortete Frage (Wiederholung, Historie, XP). */
  function record(user, q, { score, confident, seconds, mode, now = Date.now() }) {
    const correct = score >= PASS
    const day = dayOf(now, user.tz)
    const prev = db.get('SELECT * FROM reviews WHERE question_id=?', q.id)
    const correctToday = !!db.get('SELECT 1 FROM attempts WHERE question_id=? AND day=? AND correct=1', q.id, day)
    const steps = q.type === 'task' ? q.payload.steps.length : 1
    const xp = xpFor({ level: q.level, score, correct, steps, correctToday })
    const r = nextReview(prev, { score, correct, confident, level: q.level, now })
    db.run(`INSERT OR REPLACE INTO reviews(question_id,stability,due_at,last_at,last_score,reps,lapses,streak,correct,wrong,last_confident) VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
      q.id, r.stability, r.due_at, r.last_at, r.last_score, r.reps, r.lapses, r.streak, r.correct, r.wrong, r.last_confident)
    db.insert('attempts', { user_id: user.id, subject_id: q.subject_id, question_id: q.id, topic_id: q.topic_id, type: q.type, level: q.level, origin: q.origin, mode, at: now, day, score, correct: correct ? 1 : 0, confident: confident ? 1 : 0, seconds, xp })
    addDay(user, now, { answered: 1, correct: correct ? 1 : 0, xp, seconds })
    return { correct, xp, due_at: r.due_at }
  }

  /** Alles, was bis zum Ende des lokalen Tages fällig wird. */
  function isDueToday(review, user, now) { return !!review && dayOf(review.due_at, user.tz) <= dayOf(now, user.tz) }

  function forecast(user, now = Date.now()) {
    const today = dayOf(now, user.tz)
    const out = Array.from({ length: 7 }, (_, i) => ({ day: shiftDay(today, i), count: 0 }))
    for (const r of db.all('SELECT r.due_at FROM reviews r JOIN questions q ON q.id=r.question_id JOIN subjects s ON s.id=q.subject_id WHERE s.user_id=? AND q.hidden=0', user.id)) {
      const d = dayOf(r.due_at, user.tz)
      const slot = d <= today ? out[0] : out.find((x) => x.day === d)
      if (slot) slot.count++
    }
    return out
  }

  return { pool, topicsOf, subjectReadiness, abilityLevel, stats, achievements, addDay, logReadiness, record, isDueToday, forecast, MIN }
}
