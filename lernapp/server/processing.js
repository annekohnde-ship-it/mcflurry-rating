import { readFile } from 'node:fs/promises'
import { extract, openPdf, pdfPart, UserError, verifyQuote } from './extract.js'
import { AiError } from './ai.js'
import { generateBasic } from './heuristics.js'
import { toItem } from './items.js'
import { normalize } from './grading.js'

const clampLevel = (n, min = 1) => Math.min(5, Math.max(min, Math.round(n) || min))

/** Teilt Seiten in Blöcke nach Seitenzahl und Textmenge. */
export function chunkPages(pages, maxPages, maxChars, overlap = 0) {
  const out = []
  let cur = [], chars = 0
  for (const p of pages) {
    if (cur.length && (cur.length >= maxPages || chars + p.text.length > maxChars)) {
      out.push(cur)
      cur = overlap ? cur.slice(-overlap) : []
      chars = cur.reduce((a, x) => a + x.text.length, 0)
    }
    cur.push(p); chars += p.text.length
  }
  if (cur.length) out.push(cur)
  return out
}

export function createProcessor({ db, ai, maxPages = 400 }) {
  const queue = []
  let active = 0

  function enqueue(id) { queue.push(id); pump() }
  function pump() {
    while (active < 2 && queue.length) {
      const id = queue.shift()
      active++
      run(id).finally(() => { active--; pump() })
    }
  }
  const setDoc = (id, f) => db.run(`UPDATE documents SET ${Object.keys(f).map((k) => k + '=?').join(',')} WHERE id=?`, ...Object.values(f), id)

  async function run(id) {
    const doc = db.get('SELECT * FROM documents WHERE id=?', id)
    if (!doc) return
    try {
      setDoc(id, { status: 'processing', progress: 0.03, message: 'Text wird gelesen …' })
      // Neustart nach Abbruch: halbfertige Ergebnisse dieses Dokuments verwerfen
      db.tx(() => { for (const t of ['pages', 'questions', 'formulas']) db.run(`DELETE FROM ${t} WHERE document_id=?`, id) })
      let pages = await extract(doc.path, doc.mime)
      if (pages.length > maxPages) throw new UserError(`Das Dokument hat ${pages.length} Seiten, erlaubt sind ${maxPages}. Bitte aufteilen.`)
      const pdf = ai && doc.mime === 'application/pdf' ? await openPdf(doc.path) : null
      pages = await transcribeMissing(doc, pages, pdf)
      if (!db.get('SELECT 1 FROM documents WHERE id=?', id)) return
      db.tx(() => { for (const p of pages) db.insert('pages', { document_id: id, page: p.page, label: p.label, text: p.text, transcribed: p.transcribed ? 1 : 0 }) })
      if (pages.reduce((a, p) => a + p.text.trim().length, 0) < 40) throw new UserError('Im Dokument wurde kein lesbarer Text gefunden.')
      const msg = doc.kind === 'exam' ? await processExam(doc, pages, pdf) : await processTheory(doc, pages, pdf)
      setDoc(id, { status: 'done', progress: 1, message: msg, mode: ai ? 'ai' : 'basic' })
    } catch (e) {
      const known = e instanceof UserError || e instanceof AiError
      if (!known) console.error('Verarbeitung fehlgeschlagen', id, e)
      setDoc(id, { status: 'error', message: known ? e.message : 'Unerwarteter Fehler bei der Verarbeitung.' })
    }
  }

  async function transcribeMissing(doc, pages, pdf) {
    const thin = pages.filter((p) => p.text.replace(/\s/g, '').length < 25)
    if (!thin.length) return pages
    const isImage = doc.mime.startsWith('image/')
    if (!ai) {
      if (isImage || thin.length === pages.length) throw new UserError('Bilder und Scans brauchen die KI-Texterkennung. Sie ist auf diesem Server nicht eingerichtet.')
      return pages
    }
    if (isImage) {
      const r = await ai.transcribe({ mime: doc.mime, data: (await readFile(doc.path)).toString('base64') }, [1])
      return [{ ...pages[0], text: r.map((x) => x.text).join('\n'), transcribed: true }]
    }
    if (!pdf) return pages
    const got = new Map()
    for (const part of chunkPages(thin, 10, Infinity)) {
      setDoc(doc.id, { message: 'Gescannte Seiten werden gelesen …', progress: 0.05 })
      const nums = part.map((p) => p.page)
      for (const r of await ai.transcribe({ mime: 'application/pdf', data: await pdfPart(pdf, nums) }, nums)) if (nums.includes(r.page)) got.set(r.page, r.text)
    }
    return pages.map((p) => (got.has(p.page) ? { ...p, text: got.get(p.page), transcribed: true } : p))
  }

  const mediaFor = async (pdf, chunk) => (pdf ? { mime: 'application/pdf', data: await pdfPart(pdf, chunk.map((p) => p.page)) } : null)

  function ensureTopic(subjectId, chapterTitle, title, extra = {}) {
    const rows = db.all('SELECT id,title FROM topics WHERE subject_id=?', subjectId)
    const hit = rows.find((t) => normalize(t.title) === normalize(title))
    if (hit) return hit.id
    const ct = chapterTitle || 'Weitere Themen'
    const ch = db.all('SELECT id,title FROM chapters WHERE subject_id=?', subjectId).find((c) => normalize(c.title) === normalize(ct))
    const chapter_id = ch?.id ?? db.insert('chapters', { subject_id: subjectId, title: ct })
    return db.insert('topics', { subject_id: subjectId, chapter_id, title, summary: extra.summary ?? '', importance: Math.min(3, Math.max(1, extra.importance ?? 2)) })
  }

  /** Speichert eine geprüfte Frage; Dubletten im Fach werden übersprungen. */
  function saveQuestion(doc, pages, topicId, q, item, { origin, generator, points = 0 }) {
    const key = normalize(item.prompt + ' ' + (q.context || '') + (item.type === 'match' ? JSON.stringify(item.payload) : ''))
    for (const x of db.all('SELECT prompt,context,type,payload FROM questions WHERE subject_id=? AND type=? AND hidden=0', doc.subject_id, item.type))
      if (normalize(x.prompt + ' ' + x.context + (x.type === 'match' ? x.payload : '')) === key) return false
    const src = verifyQuote(pages, q.source_page, q.source_quote)
    const level = clampLevel(q.level, origin === 'exam' ? 3 : 1)
    db.insert('questions', {
      subject_id: doc.subject_id, topic_id: topicId, document_id: doc.id, origin, type: item.type, level,
      context: q.context || '', prompt: item.prompt, payload: JSON.stringify(item.payload), explanation: item.explanation,
      source_page: src.page, source_quote: q.source_quote, source_verified: src.verified ? 1 : 0,
      issue: [q.issue, item.issue].filter(Boolean).join(' '), generator, points: points > 0 ? points : level,
    })
    return true
  }

  async function processTheory(doc, pages, pdf) {
    if (!ai) {
      const g = generateBasic(pages, doc.name)
      let n = 0
      db.tx(() => {
        for (const q of g.questions) {
          const { item } = toItem(q)
          if (item && saveQuestion(doc, pages, ensureTopic(doc.subject_id, g.chapters[0].title, q.topic), q, item, { origin: 'theory', generator: 'basic' })) n++
        }
      })
      if (!n) throw new UserError('Im Basis-Modus wurden keine Definitionssätze gefunden. Mit eingerichteter KI kann das Dokument vollständig ausgewertet werden.')
      return `${n} Fragen im Basis-Modus erstellt`
    }
    setDoc(doc.id, { message: 'Themen werden erkannt …', progress: 0.1 })
    const topicList = () => db.all('SELECT c.title chapter, t.title FROM topics t JOIN chapters c ON c.id=t.chapter_id WHERE t.subject_id=?', doc.subject_id)
    const chapters = []
    for (const part of chunkPages(pages, Infinity, 900_000)) chapters.push(...await ai.outline(part, topicList().map((t) => `${t.chapter} › ${t.title}`).join('\n')))
    const ids = new Map()
    db.tx(() => {
      for (const c of chapters) for (const t of c.topics) ids.set(normalize(t.title), ensureTopic(doc.subject_id, c.title, t.title, t))
    })
    const titles = chapters.flatMap((c) => c.topics.map((t) => t.title))
    if (!titles.length) throw new UserError('In diesem Dokument wurden keine Lerninhalte erkannt.')
    const chunks = chunkPages(pages.filter((p) => p.text.trim()), 12, 30_000)
    let done = 0, saved = 0, dropped = 0
    const failures = []
    const status = () => setDoc(doc.id, { message: `Fragen werden erstellt (${done}/${chunks.length}) …`, progress: 0.15 + 0.83 * (done / chunks.length) })
    status()
    const work = async (chunk) => {
      try {
        const r = await ai.theory(chunk, await mediaFor(pdf, chunk), titles)
        db.tx(() => {
          for (const q of r.questions) {
            const { item } = toItem(q)
            const topicId = ids.get(normalize(q.topic))
            if (!item || !topicId || !q.source_quote.trim()) { dropped++; continue }
            if (saveQuestion(doc, pages, topicId, q, item, { origin: 'theory', generator: 'ai' })) saved++
          }
          for (const f of r.formulas) db.insert('formulas', { subject_id: doc.subject_id, document_id: doc.id, topic_id: ids.get(normalize(f.topic)) ?? null, name: f.name, formula: f.formula, explanation: f.explanation, page: f.source_page })
        })
      } catch (e) { failures.push(e); if (!(e instanceof AiError)) console.error(e) }
      done++; status()
    }
    const todo = [...chunks]
    await Promise.all(Array.from({ length: 3 }, async () => { while (todo.length) await work(todo.shift()) }))
    if (!saved) throw failures[0] ?? new UserError('Aus diesem Dokument ließen sich keine belegbaren Fragen ableiten.')
    return `${saved} ${saved === 1 ? 'Frage' : 'Fragen'} erstellt` + (dropped ? `, ${dropped} fehlerhafte verworfen` : '') + (failures.length ? `. ${failures.length} von ${chunks.length} Abschnitten fehlgeschlagen (${failures[0].message})` : '')
  }

  async function processExam(doc, pages, pdf) {
    if (!ai) throw new UserError('Altklausuren können nur mit KI in Aufgaben umgewandelt werden. Auf diesem Server ist keine KI eingerichtet.')
    const sid = doc.subject_id
    const chunks = chunkPages(pages, 25, 60_000, 2)
    const profile = { doc_type: 'exam', duration_minutes: 0, total_points: 0, structure: '', difficulty: '', task_types: [], methods: [] }
    let saved = 0, dropped = 0, replaced = 0, room = 150_000, omitted = 0
    const others = db.all(`SELECT d.id,d.name FROM documents d WHERE d.subject_id=? AND d.kind='exam' AND d.id<>? AND d.status='done' ORDER BY d.id DESC`, sid, doc.id).map((d) => {
      const t = db.all('SELECT text FROM pages WHERE document_id=? ORDER BY page', d.id).map((p) => p.text).join('\n')
      if (t.length > room) { omitted++; return '' }
      room -= t.length
      return `<dokument name="${d.name.replace(/["<>]/g, '')}">\n${t}\n</dokument>`
    }).filter(Boolean).join('\n')
    if (omitted) console.warn(`Dokument ${doc.id}: ${omitted} weitere Klausurunterlagen aus Platzgründen nicht beigelegt`)
    for (const [i, chunk] of chunks.entries()) {
      setDoc(doc.id, { message: `Aufgaben werden analysiert und zerlegt (${i + 1}/${chunks.length}) …`, progress: 0.12 + 0.85 * (i / chunks.length) })
      const topics = db.all('SELECT c.title chapter, t.title FROM topics t JOIN chapters c ON c.id=t.chapter_id WHERE t.subject_id=?', sid).map((t) => `${t.chapter} › ${t.title}`).join('\n')
      const tasks = db.all(`SELECT id,prompt,payload,document_id FROM questions WHERE subject_id=? AND origin='exam' AND hidden=0`, sid).map((t) => ({ ...t, payload: JSON.parse(t.payload) }))
      const openIds = new Set(tasks.filter((t) => t.document_id !== doc.id && t.payload.solution_origin === 'ai').map((t) => t.id))
      const line = (t) => `id ${t.id}: ${t.payload.label} – ${t.prompt}`
      const r = await ai.exam({
        pages: chunk, media: await mediaFor(pdf, chunk) ?? (doc.mime.startsWith('image/') ? { mime: doc.mime, data: (await readFile(doc.path)).toString('base64') } : null),
        topics, otherDocs: others,
        openTasks: tasks.filter((t) => openIds.has(t.id)).map(line).join('\n'),
        known: tasks.filter((t) => t.document_id === doc.id).map(line).join('\n'),
      })
      if (!i) profile.doc_type = r.doc_type
      profile.duration_minutes ||= Math.max(0, r.duration_minutes)
      profile.total_points ||= Math.max(0, r.total_points)
      profile.structure ||= r.structure
      profile.difficulty ||= r.difficulty
      for (const t of r.task_types) {
        const hit = profile.task_types.find((x) => x.name === t.name)
        if (hit) hit.count += t.count; else profile.task_types.push(t)
      }
      profile.methods = [...new Set([...profile.methods, ...r.methods])]
      db.tx(() => {
        for (const t of r.tasks) {
          const steps = t.steps.map(toItem)
          // Ein fehlerhafter Schritt würde die Kette zerreißen → ganze Aufgabe verwerfen
          if (!steps.length || steps.some((s) => !s.item)) { dropped++; continue }
          const item = {
            type: 'task', prompt: t.title, explanation: '', issue: [...new Set(steps.map((s) => s.item.issue).filter(Boolean))].join(' '),
            payload: { label: t.label, solution_origin: t.solution_origin, original_points: t.points > 0, steps: steps.map((s) => s.item) },
          }
          if (saveQuestion(doc, pages, ensureTopic(sid, t.chapter, t.topic), t, item, { origin: 'exam', generator: 'ai', points: t.points })) {
            saved++
            if (openIds.has(t.replaces_task_id)) { db.run('UPDATE questions SET hidden=1 WHERE id=?', t.replaces_task_id); replaced++ }
          }
        }
      })
    }
    setDoc(doc.id, { analysis: JSON.stringify(profile) })
    if (!saved && profile.doc_type !== 'solution') throw new UserError(dropped ? 'Die erzeugten Aufgaben haben die automatische Prüfung nicht bestanden. Bitte erneut versuchen.' : 'In diesem Dokument wurden keine neuen Aufgaben gefunden.')
    return `${saved} ${saved === 1 ? 'Aufgabe' : 'Aufgaben'} erstellt` + (replaced ? `, ${replaced} davon mit Musterlösung ergänzt` : '') + (dropped ? `, ${dropped} fehlerhafte verworfen` : '')
  }

  /** Nach einem Serverneustart unterbrochene Verarbeitungen fortsetzen. */
  function resume() { for (const d of db.all(`SELECT id FROM documents WHERE status IN ('queued','processing')`)) enqueue(d.id) }
  return { enqueue, resume, idle: () => !active && !queue.length }
}
