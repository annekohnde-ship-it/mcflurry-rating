import { mkdirSync } from 'node:fs'
import { unlink } from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import express from 'express'
import multer from 'multer'
import { z } from 'zod'
import { checkPassword, currentUser, endSession, hashPassword, rateLimiter, startSession } from './auth.js'
import { composeExam, examProfile, gradeExam, itemsOf, publicExam } from './exams.js'
import { mimeFor } from './extract.js'
import { grade, solutionText } from './grading.js'
import { publicItem } from './items.js'
import { dayOf, pickQuestions, shiftDay } from './learning.js'
import { createProcessor } from './processing.js'
import { createStudy } from './study.js'

const MAX_MB = 20
class Http extends Error { constructor(status, msg) { super(msg); this.status = status } }
const body = (schema, req) => {
  const r = schema.safeParse(req.body ?? {})
  if (!r.success) throw new Http(400, r.error.issues[0].message)
  return r.data
}
const validTz = (tz) => { try { new Intl.DateTimeFormat('de', { timeZone: tz }); return true } catch { return false } }

export function createApp({ db, ai, uploadDir, clientDir, registrationCode = '', trustProxy = false, docsPerDay = 30 }) {
  mkdirSync(uploadDir, { recursive: true })
  const app = express()
  if (trustProxy) app.set('trust proxy', 1)
  app.disable('x-powered-by')
  const study = createStudy({ db })
  const proc = createProcessor({ db, ai })
  const gradeOpen = ai ? (item, text) => ai.grade(item, text) : undefined

  app.use((_, res, next) => {
    res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'DENY', 'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'" })
    next()
  })
  const api = express.Router()
  app.use('/api', api)
  api.use(express.json({ limit: '200kb' }))
  api.use((_, res, next) => { res.set('Cache-Control', 'no-store'); next() })

  /* ---------- Konto ---------- */
  const loginLimit = rateLimiter(10, 15 * 60_000), registerLimit = rateLimiter(10, 3600_000)
  const publicUser = (u) => ({ id: u.id, name: u.name, email: u.email, goal_type: u.goal_type, goal_value: u.goal_value })
  const Cred = z.object({ email: z.string().trim().toLowerCase().pipe(z.email('Bitte gib eine gültige E-Mail-Adresse ein.')), password: z.string().min(8, 'Das Passwort braucht mindestens 8 Zeichen.').max(200, 'Das Passwort ist zu lang.') })

  api.get('/config', (_, res) => res.json({ ai: !!ai, registration_code: !!registrationCode, max_mb: MAX_MB }))
  api.post('/register', async (req, res) => {
    const b = body(Cred.extend({ name: z.string().trim().min(1, 'Bitte gib einen Namen ein.').max(60), tz: z.string().optional(), code: z.string().optional() }), req)
    if (!registerLimit(req.ip)) throw new Http(429, 'Zu viele Versuche. Bitte später erneut.')
    if (registrationCode && b.code !== registrationCode) throw new Http(403, 'Der Einladungscode stimmt nicht.')
    if (db.get('SELECT 1 FROM users WHERE email=?', b.email)) throw new Http(409, 'Zu dieser E-Mail gibt es schon ein Konto.')
    const password = await hashPassword(b.password)
    let id
    try { id = db.insert('users', { email: b.email, name: b.name, password, tz: validTz(b.tz) && b.tz ? b.tz : 'Europe/Berlin', created_at: Date.now() }) }
    catch { throw new Http(409, 'Zu dieser E-Mail gibt es schon ein Konto.') }
    startSession(db, req, res, id)
    res.json(publicUser(db.get('SELECT * FROM users WHERE id=?', id)))
  })
  api.post('/login', async (req, res) => {
    const b = body(z.object({ email: z.string().trim().toLowerCase(), password: z.string().max(200) }), req)
    if (!loginLimit(req.ip + b.email)) throw new Http(429, 'Zu viele Versuche. Bitte in 15 Minuten erneut.')
    const u = db.get('SELECT * FROM users WHERE email=?', b.email)
    if (!(await checkPassword(b.password, u?.password))) throw new Http(401, 'E-Mail oder Passwort stimmt nicht.')
    startSession(db, req, res, u.id)
    res.json(publicUser(u))
  })
  api.post('/logout', (req, res) => { endSession(db, req, res); res.json({}) })

  api.use((req, _, next) => { req.user = currentUser(db, req); next(req.user ? undefined : new Http(401, 'Bitte melde dich an.')) })
  api.get('/me', (req, res) => res.json(publicUser(req.user)))
  api.patch('/me', (req, res) => {
    const b = body(z.object({ name: z.string().trim().min(1).max(60), goal_type: z.enum(['questions', 'minutes']), goal_value: z.int().min(1).max(500), tz: z.string().refine(validTz) }).partial(), req)
    for (const [k, v] of Object.entries(b)) db.run(`UPDATE users SET ${k}=? WHERE id=?`, v, req.user.id)
    res.json(publicUser(db.get('SELECT * FROM users WHERE id=?', req.user.id)))
  })
  const removeFiles = (paths) => Promise.all(paths.map((p) => unlink(p).catch(() => {})))
  api.delete('/me', async (req, res) => {
    if (!(await checkPassword(String(req.body?.password ?? ''), req.user.password))) throw new Http(403, 'Das Passwort stimmt nicht.')
    const files = db.all('SELECT d.path FROM documents d JOIN subjects s ON s.id=d.subject_id WHERE s.user_id=?', req.user.id)
    db.run('DELETE FROM users WHERE id=?', req.user.id)
    await removeFiles(files.map((f) => f.path))
    endSession(db, req, res)
    res.json({})
  })

  /* ---------- Zugriffsprüfung ---------- */
  const mySubject = (req, id = req.params.id) => db.get('SELECT * FROM subjects WHERE id=? AND user_id=?', Number(id), req.user.id) ?? fail404()
  const myDoc = (req) => db.get('SELECT d.* FROM documents d JOIN subjects s ON s.id=d.subject_id WHERE d.id=? AND s.user_id=?', Number(req.params.id), req.user.id) ?? fail404()
  const fail404 = () => { throw new Http(404, 'Nicht gefunden.') }
  function loadQuestion(id) {
    const q = db.get('SELECT q.*,t.title topic,c.title chapter,d.name document,d.mime,p.label page_label,s.user_id FROM questions q JOIN subjects s ON s.id=q.subject_id JOIN topics t ON t.id=q.topic_id JOIN chapters c ON c.id=t.chapter_id JOIN documents d ON d.id=q.document_id LEFT JOIN pages p ON p.document_id=q.document_id AND p.page=q.source_page WHERE q.id=?', Number(id))
    return q && { ...q, payload: JSON.parse(q.payload) }
  }
  const myQuestion = (req) => { const q = loadQuestion(req.params.id); return q?.user_id === req.user.id ? q : fail404() }
  const sourceOf = (q) => ({ document_id: q.document_id, document: q.document, page: q.source_page, label: q.page_label, quote: q.source_quote, verified: !!q.source_verified })

  const progressOf = (q) => JSON.parse(db.get('SELECT scores FROM task_progress WHERE question_id=?', q.id)?.scores ?? '[]')
  function publicQuestion(q) {
    const o = { id: q.id, subject_id: q.subject_id, type: q.type, level: q.level, origin: q.origin, topic: q.topic, chapter: q.chapter, context: q.context, issue: q.issue, generator: q.generator }
    if (q.type !== 'task') return { ...o, item: publicItem({ ...q }) }
    const done = progressOf(q)
    return { ...o, title: q.prompt, label: q.payload.label, solution_origin: q.payload.solution_origin, steps_total: q.payload.steps.length, step: done.length, item: publicItem(q.payload.steps[done.length]), solved: q.payload.steps.slice(0, done.length).map((s, i) => ({ prompt: s.prompt, solution: solutionText(s), score: done[i].score })) }
  }

  /* ---------- Übersicht & Fächer ---------- */
  const subjectCard = (s, user, now) => {
    const qs = study.pool(s.id)
    const r = study.subjectReadiness(s.id, now, qs)
    return { id: s.id, name: s.name, color: s.color, exam_date: s.exam_date, percent: r.percent, light: r.light, text: r.text, answered: r.answered, total: r.total, mastered: r.topics.filter((t) => t.status === 'mastered').length, topics: r.topics.filter((t) => t.total).length, due: qs.filter((q) => study.isDueToday(q.review, user, now)).length, processing: db.get(`SELECT COUNT(*) n FROM documents WHERE subject_id=? AND status IN ('queued','processing')`, s.id).n }
  }
  const allSubjects = (user, now) => db.all('SELECT * FROM subjects WHERE user_id=? ORDER BY COALESCE(exam_date,\'9999\'),id', user.id).map((s) => subjectCard(s, user, now))
  api.get('/home', (req, res) => {
    const now = Date.now()
    const open = db.get('SELECT e.id,s.name FROM exams e JOIN subjects s ON s.id=e.subject_id WHERE e.user_id=? AND e.submitted_at IS NULL AND e.started_at+e.minutes*60000>? ORDER BY e.id DESC', req.user.id, now)
    res.json({ name: req.user.name, stats: study.stats(req.user, now), subjects: allSubjects(req.user, now), forecast: study.forecast(req.user, now), open_exam: open ?? null })
  })
  const Subject = z.object({ name: z.string().trim().min(1, 'Bitte gib dem Fach einen Namen.').max(80), color: z.int().min(0).max(7), exam_date: z.iso.date().nullable() })
  api.post('/subjects', (req, res) => {
    const b = body(Subject.partial({ color: true, exam_date: true }), req)
    res.json({ id: db.insert('subjects', { user_id: req.user.id, name: b.name, color: b.color ?? 0, exam_date: b.exam_date ?? null, created_at: Date.now() }) })
  })
  api.patch('/subjects/:id', (req, res) => {
    const s = mySubject(req)
    for (const [k, v] of Object.entries(body(Subject.partial(), req))) db.run(`UPDATE subjects SET ${k}=? WHERE id=?`, v, s.id)
    res.json({})
  })
  api.delete('/subjects/:id', async (req, res) => {
    const s = mySubject(req)
    const files = db.all('SELECT path FROM documents WHERE subject_id=?', s.id)
    db.run('DELETE FROM subjects WHERE id=?', s.id)
    await removeFiles(files.map((f) => f.path))
    res.json({})
  })
  api.get('/subjects/:id', (req, res) => {
    const s = mySubject(req), now = Date.now()
    const qs = study.pool(s.id)
    const documents = db.all('SELECT d.id,d.kind,d.name,d.size,d.status,d.progress,d.message,d.mode,(SELECT COUNT(*) FROM questions q WHERE q.document_id=d.id AND q.hidden=0) questions FROM documents d WHERE d.subject_id=? ORDER BY d.id DESC', s.id)
    res.json({
      id: s.id, name: s.name, color: s.color, exam_date: s.exam_date, readiness: study.subjectReadiness(s.id, now, qs), documents,
      due: qs.filter((q) => study.isDueToday(q.review, req.user, now)).length, mistakes: qs.filter((q) => q.review && q.review.last_score < 0.7).length,
      exam_tasks: qs.filter((q) => q.origin === 'exam').length, per_level: [1, 2, 3, 4, 5].map((l) => qs.filter((q) => q.level === l).length),
      ability: study.abilityLevel(s.id), profile: examProfile(db, s.id), formulas: db.get('SELECT COUNT(*) n FROM formulas WHERE subject_id=?', s.id).n,
      exams: db.all('SELECT id,submitted_at,percent,started_at,minutes FROM exams WHERE subject_id=? ORDER BY id DESC LIMIT 10', s.id),
      history: db.all('SELECT day,percent,light FROM readiness_log WHERE subject_id=? ORDER BY day DESC LIMIT 60', s.id).reverse(),
    })
  })
  api.get('/subjects/:id/formulas', (req, res) => res.json(db.all('SELECT f.id,f.name,f.formula,f.explanation,f.page,f.document_id,d.name document,t.title topic FROM formulas f JOIN documents d ON d.id=f.document_id LEFT JOIN topics t ON t.id=f.topic_id WHERE f.subject_id=? ORDER BY f.id', mySubject(req).id)))
  api.get('/subjects/:id/questions', (req, res) => {
    const s = mySubject(req)
    const topics = new Map(study.topicsOf(s.id).map((t) => [t.id, t.title]))
    res.json(study.pool(s.id).map((q) => ({ id: q.id, prompt: q.prompt, type: q.type, level: q.level, origin: q.origin, topic_id: q.topic_id, topic: topics.get(q.topic_id), status: !q.review ? 'new' : q.review.last_score < 0.7 ? 'wrong' : q.review.stability >= 6 ? 'solid' : 'fresh' })))
  })

  /* ---------- Dokumente ---------- */
  const upload = multer({
    storage: multer.diskStorage({ destination: uploadDir, filename: (_, __, cb) => cb(null, randomUUID()) }),
    limits: { fileSize: MAX_MB * 1024 * 1024, files: 10 },
    fileFilter: (_, f, cb) => {
      f.originalname = Buffer.from(f.originalname, 'latin1').toString('utf8')
      cb(mimeFor(f.originalname) ? null : new Http(415, `„${f.originalname}“: Format nicht unterstützt. Möglich sind PDF, PPTX, DOCX, TXT, MD, PNG, JPG und WEBP.`), true)
    },
  })
  const limitDocs = (req, count) => {
    const n = db.get('SELECT COUNT(*) n FROM documents d JOIN subjects s ON s.id=d.subject_id WHERE s.user_id=? AND d.created_at>?', req.user.id, Date.now() - 86400_000).n
    if (n + count > docsPerDay) throw new Http(429, `Tageslimit erreicht (${docsPerDay} Dokumente in 24 Stunden).`)
  }
  api.post('/subjects/:id/documents/:kind', (req, _, next) => { if (!['theory', 'exam'].includes(req.params.kind)) fail404(); mySubject(req); limitDocs(req, 1); next() }, upload.array('files'), async (req, res) => {
    const files = req.files ?? []
    if (!files.length) throw new Http(400, 'Keine Datei ausgewählt.')
    try { limitDocs(req, files.length) } catch (e) { await removeFiles(files.map((f) => f.path)); throw e }
    const ids = files.map((f) => db.insert('documents', { subject_id: Number(req.params.id), kind: req.params.kind, name: f.originalname.slice(0, 200), mime: mimeFor(f.originalname), size: f.size, path: f.path, message: 'Wartet auf Verarbeitung …', created_at: Date.now() }))
    ids.forEach(proc.enqueue)
    res.json({ ids })
  })
  api.post('/documents/:id/retry', (req, res) => {
    const d = myDoc(req)
    // Umwandeln von Basis- auf KI-Fragen erlaubt; laufende Verarbeitung nicht doppelt starten
    const r = db.run(`UPDATE documents SET status='queued',message='Wartet auf Verarbeitung …',progress=0 WHERE id=? AND (status='error' OR (status='done' AND mode='basic' AND ?))`, d.id, ai ? 1 : 0)
    if (r.changes) proc.enqueue(d.id)
    res.json({})
  })
  api.delete('/documents/:id', async (req, res) => {
    const d = myDoc(req)
    db.tx(() => {
      db.run('DELETE FROM documents WHERE id=?', d.id)
      db.run('DELETE FROM topics WHERE subject_id=? AND NOT EXISTS(SELECT 1 FROM questions q WHERE q.topic_id=topics.id)', d.subject_id)
      db.run('DELETE FROM chapters WHERE subject_id=? AND NOT EXISTS(SELECT 1 FROM topics t WHERE t.chapter_id=chapters.id)', d.subject_id)
    })
    await removeFiles([d.path])
    res.json({})
  })
  api.get('/documents/:id/file', (req, res) => {
    const d = myDoc(req)
    const inline = d.mime === 'application/pdf' || d.mime.startsWith('image/')
    // Kein HTML/Skript aus fremden Dateien ausführen; PDF-Betrachter brauchen jedoch eine lockere Richtlinie
    res.set({ 'Content-Type': d.mime, 'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(d.name)}` })
    if (inline) res.removeHeader('Content-Security-Policy')
    res.sendFile(path.resolve(d.path))
  })
  api.get('/documents/:id/pages/:page', (req, res) => {
    const d = myDoc(req)
    const p = db.get('SELECT page,label,text,transcribed FROM pages WHERE document_id=? AND page=?', d.id, Number(req.params.page)) ?? fail404()
    res.json({ ...p, document: d.name, mime: d.mime })
  })

  /* ---------- Lerneinheiten ---------- */
  api.post('/lessons', (req, res) => {
    const b = body(z.object({ subject_id: z.int().optional(), mode: z.enum(['adaptive', 'level', 'topic', 'review', 'mistakes', 'exam_tasks', 'single']), level: z.int().min(1).max(5).optional(), topic_id: z.int().optional(), question_id: z.int().optional(), size: z.int().min(1).max(30).default(10) }), req)
    const now = Date.now()
    const subjects = b.subject_id ? [mySubject(req, b.subject_id)] : db.all('SELECT * FROM subjects WHERE user_id=?', req.user.id)
    let pool = subjects.flatMap((s) => study.pool(s.id))
    const filters = {
      level: (q) => q.level === b.level, topic: (q) => q.topic_id === b.topic_id, review: (q) => study.isDueToday(q.review, req.user, now),
      mistakes: (q) => q.review && q.review.last_score < 0.7, exam_tasks: (q) => q.origin === 'exam', single: (q) => q.id === b.question_id,
    }
    if (filters[b.mode]) pool = pool.filter(filters[b.mode])
    if (!pool.length) throw new Http(404, { review: 'Für heute ist alles wiederholt.', mistakes: 'Keine offenen Fehler. Stark!', exam_tasks: 'Noch keine Altklausur-Aufgaben vorhanden.', level: 'Auf diesem Level gibt es noch keine Fragen.' }[b.mode] ?? 'Noch keine Fragen vorhanden. Lade zuerst Unterlagen hoch.')
    let picked
    if (b.mode === 'review' || b.mode === 'mistakes') picked = pool.sort((a, c) => a.review.due_at - c.review.due_at).slice(0, b.size)
    else {
      const scores = Object.assign({}, ...subjects.map((s) => Object.fromEntries(study.subjectReadiness(s.id, now).topics.map((t) => [t.id, t.score]))))
      const target = b.mode === 'level' ? b.level : Math.max(...subjects.map((s) => study.abilityLevel(s.id)), 1)
      picked = pickQuestions(pool, { target, size: b.size, now, topicScores: scores })
    }
    const id = db.insert('lessons', { user_id: req.user.id, mode: b.mode, question_ids: JSON.stringify(picked.map((q) => q.id)), started_at: now })
    res.json({ id, mode: b.mode, questions: picked.map((q) => publicQuestion(loadQuestion(q.id))) })
  })

  const busy = new Set()
  api.post('/questions/:id/answer', async (req, res) => {
    const b = body(z.object({ answer: z.unknown(), confident: z.boolean().default(true), seconds: z.number().min(0).default(0), step: z.int().min(0).optional(), self_score: z.number().min(0).max(1).optional(), mode: z.string().max(20).default('learn') }), req)
    const q = myQuestion(req)
    if (busy.has(q.id)) throw new Http(409, 'Diese Antwort wird schon ausgewertet.')
    busy.add(q.id)
    try {
      const task = q.type === 'task'
      const done = task ? progressOf(q) : []
      if (task && b.step !== done.length) throw new Http(409, 'Dieser Schritt wurde schon beantwortet. Bitte lade die Aufgabe neu.')
      const item = task ? q.payload.steps[done.length] : q
      const g = await grade({ ...item, context: q.context }, b.answer, { selfScore: item.type === 'open' ? b.self_score : undefined, gradeOpen })
      if (g.needsSelf) return res.json(g)
      const seconds = Math.min(600, Math.round(b.seconds))
      const out = { ...g, passed: g.score >= 0.7, explanation: item.explanation, source: sourceOf(q) }
      if (task && done.length + 1 < q.payload.steps.length) {
        db.tx(() => {
          db.run('INSERT OR REPLACE INTO task_progress VALUES(?,?)', q.id, JSON.stringify([...done, { score: g.score, confident: b.confident }]))
          study.addDay(req.user, Date.now(), { seconds })
        })
        return res.json({ ...out, next: publicItem(q.payload.steps[done.length + 1]) })
      }
      const all = [...done, { score: g.score, confident: b.confident }]
      const score = all.reduce((a, x) => a + x.score, 0) / all.length
      const now = Date.now()
      const r = db.tx(() => {
        db.run('DELETE FROM task_progress WHERE question_id=?', q.id)
        const rec = study.record(req.user, q, { score, confident: all.every((x) => x.confident), seconds, mode: b.mode, now })
        const rd = study.logReadiness(req.user, q.subject_id, now)
        return { ...rec, readiness: { percent: rd.percent, light: rd.light } }
      })
      const user = db.get('SELECT * FROM users WHERE id=?', req.user.id)
      res.json({ ...out, final: true, task_score: task ? score : undefined, ...r, stats: study.stats(user), achievements: study.achievements(user).fresh })
    } finally { busy.delete(q.id) }
  })
  api.post('/questions/:id/hide', (req, res) => { db.run('UPDATE questions SET hidden=1 WHERE id=?', myQuestion(req).id); res.json({}) })

  api.post('/lessons/:id/finish', (req, res) => {
    const l = db.get('SELECT * FROM lessons WHERE id=? AND user_id=?', Number(req.params.id), req.user.id) ?? fail404()
    const ids = JSON.parse(l.question_ids)
    const at = db.all('SELECT question_id,MAX(correct) c,MIN(correct) worst FROM attempts WHERE user_id=? AND at>=? GROUP BY question_id', req.user.id, l.started_at).filter((a) => ids.includes(a.question_id))
    let bonus = 0
    // Bonus nur einmal und nur für wirklich vollständig bearbeitete Einheiten (ausgeblendete Fragen zählen nicht)
    const needed = ids.filter((id) => db.get('SELECT 1 FROM questions WHERE id=? AND hidden=0', id))
    if (!l.finished_at && needed.length >= 5 && needed.every((id) => at.some((a) => a.question_id === id))) bonus = needed.length * 2 + (at.every((a) => a.worst) ? 10 : 0)
    db.tx(() => {
      db.run('UPDATE lessons SET finished_at=COALESCE(finished_at,?) WHERE id=?', Date.now(), l.id)
      if (bonus) study.addDay(req.user, Date.now(), { xp: bonus })
    })
    res.json({ bonus, perfect: at.length > 0 && at.every((a) => a.worst), stats: study.stats(db.get('SELECT * FROM users WHERE id=?', req.user.id)) })
  })

  /* ---------- Prüfungsmodus ---------- */
  const myExam = (req) => db.get('SELECT * FROM exams WHERE id=? AND user_id=?', Number(req.params.id), req.user.id) ?? fail404()
  api.post('/subjects/:id/exams', (req, res) => {
    const s = mySubject(req)
    const { minutes } = body(z.object({ minutes: z.int().min(5).max(300) }), req)
    // Ohne KI können Freitexte in der Klausur nicht objektiv bewertet werden → weglassen
    const pool = study.pool(s.id).map((q) => (ai ? q : { ...q, full: loadQuestion(q.id) })).filter((q) => ai || !itemsOf(q.full).some((i) => i.type === 'open'))
    if (pool.length < 5) throw new Http(400, 'Für eine Prüfung sind mindestens 5 Fragen nötig.')
    const topics = new Map(study.subjectReadiness(s.id).topics.map((t) => [t.id, t.weight]))
    const e = composeExam({ pool, profile: examProfile(db, s.id), minutes, topicWeight: (id) => topics.get(id) ?? 1 })
    res.json({ id: db.insert('exams', { user_id: req.user.id, subject_id: s.id, started_at: Date.now(), minutes: e.minutes, basis: e.basis, items: JSON.stringify(e.questions.map((q) => ({ id: q.id, points: q.points }))) }) })
  })
  api.get('/exams/:id', (req, res) => {
    const e = myExam(req)
    if (e.result) return res.json({ id: e.id, subject_id: e.subject_id, minutes: e.minutes, basis: e.basis, submitted_at: e.submitted_at, result: JSON.parse(e.result) })
    res.json({ ...publicExam(e, loadQuestion), now: Date.now() })
  })
  const GRACE = 60_000
  api.patch('/exams/:id', (req, res) => {
    const e = myExam(req)
    if (e.submitted_at) throw new Http(409, 'Die Prüfung ist schon abgegeben.')
    if (Date.now() > e.started_at + e.minutes * 60_000 + GRACE) throw new Http(409, 'Die Zeit ist abgelaufen.')
    const { key, answer } = body(z.object({ key: z.string().regex(/^\d+\.\d+$/), answer: z.unknown() }), req)
    if (!JSON.parse(e.items).some((i) => i.id === Number(key.split('.')[0]))) fail404()
    db.run('UPDATE exams SET answers=? WHERE id=?', JSON.stringify({ ...JSON.parse(e.answers), [key]: answer ?? null }), e.id)
    res.json({})
  })
  api.post('/exams/:id/submit', async (req, res) => {
    const e = myExam(req)
    if (e.result) return res.json({ achievements: [] })
    if (busy.has('e' + e.id)) throw new Http(409, 'Die Prüfung wird gerade ausgewertet.')
    busy.add('e' + e.id)
    try {
      const result = await gradeExam(e, loadQuestion, gradeOpen)
      const now = Date.now()
      db.tx(() => {
        db.run('UPDATE exams SET submitted_at=?,percent=?,result=? WHERE id=?', now, result.percent, JSON.stringify(result), e.id)
        const worked = result.groups.filter((g) => g.items.some((i) => !i.skipped && !i.ungraded))
        const seconds = Math.min(e.minutes * 60, Math.round((now - e.started_at) / 1000))
        for (const g of worked) {
          const its = g.items.filter((i) => !i.ungraded)
          const score = its.reduce((a, i) => a + i.score, 0) / its.length
          study.record(req.user, loadQuestion(g.id), { score, confident: score >= 0.7, seconds: Math.round(seconds / worked.length), mode: 'exam', now })
        }
        const rd = study.logReadiness(req.user, e.subject_id, now)
        result.readiness = { percent: rd.percent, light: rd.light, text: rd.text }
        db.run('UPDATE exams SET result=? WHERE id=?', JSON.stringify(result), e.id)
      })
      res.json({ achievements: study.achievements(db.get('SELECT * FROM users WHERE id=?', req.user.id)).fresh })
    } finally { busy.delete('e' + e.id) }
  })

  /* ---------- Statistik & Profil ---------- */
  api.get('/stats', (req, res) => {
    const now = Date.now(), u = req.user
    const today = dayOf(now, u.tz)
    const sid = req.query.subject ? mySubject(req, req.query.subject).id : null
    const where = sid ? 'a.user_id=? AND a.subject_id=?' : 'a.user_id=?'
    const p = sid ? [u.id, sid] : [u.id]
    const days = new Map(db.all(`SELECT day,COUNT(*) answered,SUM(correct) correct FROM attempts a WHERE ${where} AND day>=? GROUP BY day`, ...p, shiftDay(today, -13)).map((d) => [d.day, d]))
    const totals = db.get(`SELECT COUNT(*) answered,COALESCE(SUM(correct),0) correct,COALESCE(SUM(seconds),0) seconds,COALESCE(SUM(CASE WHEN confident=1 AND correct=0 THEN 1 ELSE 0 END),0) overconfident,COALESCE(SUM(CASE WHEN confident=0 AND correct=1 THEN 1 ELSE 0 END),0) underconfident FROM attempts a WHERE ${where}`, ...p)
    res.json({
      subjects: db.all('SELECT id,name FROM subjects WHERE user_id=? ORDER BY id', u.id), totals,
      days: Array.from({ length: 14 }, (_, i) => { const day = shiftDay(today, i - 13); const d = days.get(day); return { day, answered: d?.answered ?? 0, correct: d?.correct ?? 0 } }),
      levels: db.all(`SELECT level,COUNT(*) answered,SUM(correct) correct FROM attempts a WHERE ${where} GROUP BY level ORDER BY level`, ...p),
      types: db.all(`SELECT type,COUNT(*) answered,SUM(correct) correct FROM attempts a WHERE ${where} GROUP BY type ORDER BY 1.0*SUM(correct)/COUNT(*)`, ...p),
      topics: db.all(`SELECT t.id,t.title,s.name subject,t.subject_id,COUNT(*) answered,COUNT(*)-SUM(a.correct) wrong FROM attempts a JOIN topics t ON t.id=a.topic_id JOIN subjects s ON s.id=t.subject_id WHERE ${where} GROUP BY t.id HAVING wrong>0 ORDER BY 1.0*wrong/COUNT(*) DESC, wrong DESC LIMIT 6`, ...p),
      repeated: db.all(`SELECT q.id,q.subject_id,q.prompt,t.title topic,r.wrong,r.correct FROM reviews r JOIN questions q ON q.id=r.question_id JOIN topics t ON t.id=q.topic_id JOIN subjects s ON s.id=q.subject_id WHERE s.user_id=? AND q.hidden=0 AND r.wrong>=2 ${sid ? 'AND s.id=?' : ''} ORDER BY r.wrong DESC LIMIT 8`, ...p),
      history: sid ? db.all('SELECT day,percent FROM readiness_log WHERE subject_id=? ORDER BY day DESC LIMIT 60', sid).reverse() : [],
      forecast: study.forecast(u, now),
      exams: db.all(`SELECT a.id,a.percent,a.submitted_at,s.name subject FROM exams a JOIN subjects s ON s.id=a.subject_id WHERE ${where} AND a.percent IS NOT NULL ORDER BY a.id DESC LIMIT 10`, ...p),
    })
  })
  api.get('/profile', (req, res) => res.json({ user: publicUser(req.user), stats: study.stats(req.user), achievements: study.achievements(req.user).all, ai: ai ? ai.model : null }))

  api.use(() => fail404())
  if (clientDir) {
    app.use(express.static(clientDir, { index: false, maxAge: '1h' }))
    app.get('/{*any}', (_, res) => res.set('Cache-Control', 'no-cache').sendFile(path.join(clientDir, 'index.html')))
  }
  app.use((err, _req, res, next) => {
    if (res.headersSent) return next(err)
    if (err instanceof multer.MulterError) return res.status(413).json({ error: err.code === 'LIMIT_FILE_SIZE' ? `Dateien dürfen höchstens ${MAX_MB} MB groß sein.` : 'Bitte höchstens 10 Dateien auf einmal hochladen.' })
    if (err instanceof Http) return res.status(err.status).json({ error: err.message })
    if (err.status >= 400 && err.status < 500) return res.status(err.status).json({ error: 'Ungültige Anfrage.' })
    console.error(err)
    res.status(500).json({ error: 'Da ist etwas schiefgelaufen. Bitte versuche es erneut.' })
  })
  return { app, processor: proc, study }
}
