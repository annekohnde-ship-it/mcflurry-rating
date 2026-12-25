// Echter KI-Test ohne Konto und Browser: npm run ki-test [-- skript.pdf altklausur.pdf]
// Verursacht Kosten auf dem Konto des ANTHROPIC_API_KEY. Arbeitet nur in einem temporären Ordner.
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createAi } from '../server/ai.js'
import { openDb } from '../server/db.js'
import { mimeFor } from '../server/extract.js'
import { solutionText } from '../server/grading.js'
import { createProcessor } from '../server/processing.js'

const { ANTHROPIC_API_KEY: apiKey, ANTHROPIC_BASE_URL: baseURL, ANTHROPIC_MODEL: model } = process.env
const fixture = (n) => path.join(import.meta.dirname, '../test/fixtures', n)
const [theory = fixture('skript.pdf'), exam = process.argv[2] ? null : fixture('altklausur.pdf')] = process.argv.slice(2)
const files = [['theory', theory], ['exam', exam]].filter(([, f]) => f)
const bad = !apiKey ? 'ANTHROPIC_API_KEY fehlt. Trage ihn in die Datei .env ein.' : files.map(([, f]) => (!existsSync(f) ? `Datei nicht gefunden: ${f}` : !mimeFor(f) ? `Format nicht unterstützt: ${f}` : '')).find(Boolean)
if (bad) { console.error(bad); process.exit(1) }

const dir = mkdtempSync(path.join(tmpdir(), 'ki-test-'))
const db = openDb(path.join(dir, 'test.db'))
try {
  const ai = createAi({ apiKey, baseURL: baseURL || undefined, model: model || undefined })
  const processor = createProcessor({ db, ai })
  db.insert('users', { email: 'test', name: 'Test', password: '-', created_at: 0 })
  db.insert('subjects', { user_id: 1, name: 'Test', created_at: 0 })
  console.log(`Modell: ${ai.model}`)
  for (const [kind, file] of files) {
    const start = Date.now()
    console.log(`\n=== ${path.basename(file)} wird ausgewertet, das kann einige Minuten dauern …`)
    const id = db.insert('documents', { subject_id: 1, kind, name: path.basename(file), mime: mimeFor(file), size: statSync(file).size, path: file, created_at: 0 })
    processor.enqueue(id)
    while (!processor.idle()) await new Promise((r) => setTimeout(r, 200))
    const d = db.get('SELECT status,message FROM documents WHERE id=?', id)
    console.log(`${d.status === 'done' ? 'OK' : 'FEHLER'} nach ${Math.round((Date.now() - start) / 1000)} s: ${d.message}`)
    if (d.status !== 'done') process.exitCode = 1
    for (const raw of db.all('SELECT q.*,t.title topic FROM questions q JOIN topics t ON t.id=q.topic_id WHERE document_id=? ORDER BY q.id', id)) {
      const q = { ...raw, payload: JSON.parse(raw.payload) }
      console.log(`\n[${q.id}] ${q.topic} | Level ${q.level} | ${q.type} | Seite ${q.source_page}, Zitat ${q.source_verified ? 'gefunden' : 'NICHT gefunden'}`)
      if (q.context) console.log(`  Angaben: ${q.context}`)
      console.log(`  ${q.prompt}`)
      if (q.type === 'task' && q.payload.solution_origin === 'ai') console.log('  (Lösung von der KI berechnet)')
      const items = q.type === 'task' ? q.payload.steps : [q]
      items.forEach((s, i) => {
        if (q.type === 'task') console.log(`  ${i + 1}. ${s.prompt}`)
        if (s.payload.options) console.log(`     Auswahl: ${s.payload.options.join(' | ')}`)
        console.log(`     Lösung: ${solutionText(s).replaceAll('\n', '; ')}`)
      })
      if (q.explanation) console.log(`     Erklärung: ${q.explanation}`)
      if (q.issue) console.log(`     Hinweis: ${q.issue}`)
    }
    for (const f of db.all('SELECT name,formula FROM formulas WHERE document_id=?', id)) console.log(`\nFormel: ${f.name}: ${f.formula}`)
  }
} finally {
  db.close()
  rmSync(dir, { recursive: true, force: true })
}
