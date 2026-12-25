import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createApp } from '../server/app.js'
import { createAi } from '../server/ai.js'
import { openDb } from '../server/db.js'
import { startFakeAi } from './fake-ai.js'

const fixture = (n) => new File([readFileSync(new URL('./fixtures/' + n, import.meta.url))], n)
const cleanup = []
after(() => cleanup.reverse().forEach((f) => f()))

async function boot({ withAi }) {
  const dir = mkdtempSync(path.join(tmpdir(), 'ka-'))
  const fake = withAi ? await startFakeAi() : null
  const db = openDb(path.join(dir, 'a.db'))
  const { app, processor } = createApp({ db, ai: fake && createAi({ apiKey: 'test', baseURL: fake.url }), uploadDir: path.join(dir, 'up') })
  const srv = await new Promise((r) => { const s = app.listen(0, () => r(s)) })
  cleanup.push(() => { rmSync(dir, { recursive: true, force: true }) }, () => db.close(), () => srv.close(), () => fake?.close())
  const base = `http://127.0.0.1:${srv.address().port}/api`
  const client = () => {
    let cookie = ''
    return async (method, url, data) => {
      const form = data instanceof FormData
      const r = await fetch(base + url, { method, headers: { cookie, ...(data && !form ? { 'content-type': 'application/json' } : {}) }, body: form ? data : data && JSON.stringify(data) })
      const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]
      return { status: r.status, body: await r.json().catch(() => null) }
    }
  }
  const idle = async () => { while (!processor.idle()) await new Promise((r) => setTimeout(r, 20)) }
  const uploadTo = async (c, sid, kind, ...names) => {
    const f = new FormData(); names.forEach((n) => f.append('files', fixture(n)))
    const r = await c('POST', `/subjects/${sid}/documents/${kind}`, f); await idle(); return r
  }
  return { client, uploadTo, fake, db, dir }
}
const register = async (c, email = 'a@example.org') => c('POST', '/register', { name: 'Test', email, password: 'geheim123', tz: 'Europe/Berlin' })
const find = (db, type, origin = 'theory') => { const q = db.get('SELECT * FROM questions WHERE type=? AND origin=? AND hidden=0', type, origin); return { ...q, payload: JSON.parse(q.payload) } }

test('KI-Ablauf: Upload → Fragen → Antworten → Ampel → Prüfung', async () => {
  const { client, uploadTo, fake, db, dir } = await boot({ withAi: true })
  const c = client()
  assert.equal((await c('GET', '/home')).status, 401)
  assert.equal((await register(c)).status, 200)
  const sid = (await c('POST', '/subjects', { name: 'Rechnungswesen' })).body.id

  await uploadTo(c, sid, 'theory', 'skript.pdf')
  let s = (await c('GET', `/subjects/${sid}`)).body
  assert.equal(s.documents[0].status, 'done', s.documents[0].message)
  assert.match(s.documents[0].message, /6 Fragen erstellt, 2 fehlerhafte verworfen/)
  assert.equal(s.formulas, 1)
  const req = fake.requests.at(-1)
  assert.equal(req.body.model, 'claude-opus-5-6')
  assert.equal(req.body.messages[0].content[0].type, 'document')
  assert.match(req.headers['anthropic-beta'], /server-side-fallback/)
  // Seitenzahl korrigiert, erfundenes Zitat als unbestätigt markiert
  assert.deepEqual([find(db, 'open').source_page, find(db, 'open').source_verified], [2, 1])
  assert.equal(find(db, 'numeric').source_verified, 0)

  await uploadTo(c, sid, 'exam', 'altklausur.pdf')
  s = (await c('GET', `/subjects/${sid}`)).body
  assert.equal(s.exam_tasks, 1); assert.equal(s.profile.duration_minutes, 60)

  // Aufgabe mit Zwischenschritten; Lösungen dürfen vorab nicht im Client landen
  const l = (await c('POST', '/lessons', { subject_id: sid, mode: 'exam_tasks' })).body
  const t = l.questions[0]
  assert.equal(t.steps_total, 3); assert.ok(!JSON.stringify(t).includes('30.000'))
  const a = (answer, step) => c('POST', `/questions/${t.id}/answer`, { answer, step, confident: true, seconds: 10 })
  let r = await a([0], 0)
  assert.equal(r.body.score, 1); assert.equal(r.body.next.type, 'numeric')
  assert.equal((await a([0], 0)).status, 409)
  const resumed = (await c('POST', '/lessons', { subject_id: sid, mode: 'exam_tasks' })).body.questions[0]
  assert.equal(resumed.step, 1); assert.equal(resumed.solved[0].solution, 'AK / n')
  await a('10.000', 1)
  r = await a('30000 €', 2)
  assert.equal(r.body.final, true); assert.equal(r.body.correct, true); assert.equal(r.body.xp, 51)
  assert.deepEqual(r.body.achievements.map((x) => x.key), ['first'])

  // Freitext per KI
  r = await c('POST', `/questions/${find(db, 'open').id}/answer`, { answer: 'niedrigerer Wert', confident: false })
  assert.equal(r.body.score, 0.75); assert.equal(r.body.feedback, 'Kern getroffen.')
  assert.equal(r.body.source.verified, true)

  // Falsch → „Heute wiederholen“; Ampelwert ändert sich dynamisch
  const mc = find(db, 'mc')
  const before = (await c('GET', '/home')).body.subjects[0]
  r = await c('POST', `/questions/${mc.id}/answer`, { answer: [1] })
  assert.equal(r.body.correct, false); assert.equal(r.body.xp, 0)
  const due = (await c('POST', '/lessons', { mode: 'review' })).body
  assert.deepEqual(due.questions.map((q) => q.id), [mc.id])
  r = await c('POST', `/questions/${mc.id}/answer`, { answer: [0] })
  assert.ok(r.body.readiness.percent > before.percent)
  const home = (await c('GET', '/home')).body
  assert.equal(home.stats.streak.count, 1); assert.equal(home.stats.goal.done, 4)

  // Prüfung
  const ex = (await c('POST', `/subjects/${sid}/exams`, { minutes: 30 })).body
  let e = (await c('GET', `/exams/${ex.id}`)).body
  assert.equal(e.basis, 'exam'); assert.ok(!('result' in e))
  for (const g of e.groups) for (const it of g.items) {
    const answer = it.type === 'numeric' ? (it.prompt.includes('Buchwert') ? '30000' : '10000') : it.type === 'tf' ? false : it.type === 'mc' ? [0] : it.type === 'cloze' ? ['Kapital'] : it.type === 'match' ? ['dauerhaft', 'kurzfristig'] : 'niedriger'
    assert.equal((await c('PATCH', `/exams/${ex.id}`, { key: it.key, answer })).status, 200)
  }
  await c('POST', `/exams/${ex.id}/submit`)
  e = (await c('GET', `/exams/${ex.id}`)).body
  assert.ok(e.result.percent > 90); assert.match(e.result.grade, /^1,/)
  assert.equal((await c('PATCH', `/exams/${ex.id}`, { key: '1.0', answer: 1 })).status, 409)
  assert.equal((await c('GET', `/stats?subject=${sid}`)).body.history.length, 1)

  // Bild → Texterkennung
  await uploadTo(c, sid, 'theory', 'notiz.png')
  assert.equal((await c('GET', `/subjects/${sid}`)).body.documents[0].status, 'error') // nur Dubletten → keine neuen Fragen
  assert.equal(db.get('SELECT transcribed FROM pages WHERE document_id=3').transcribed, 1)

  // Mandantentrennung
  const other = client(); await register(other, 'b@example.org')
  for (const [m, u, d] of [['GET', `/subjects/${sid}`], ['GET', '/documents/1/pages/1'], ['GET', '/documents/1/file'], ['POST', `/questions/${mc.id}/answer`, { answer: [0] }], ['GET', `/exams/${ex.id}`], ['DELETE', '/documents/1'], ['POST', `/subjects/${sid}/exams`, { minutes: 30 }], ['GET', `/stats?subject=${sid}`]])
    assert.equal((await other(m, u, d)).status, 404, `${m} ${u}`)

  // Konto löschen entfernt Daten und Dateien
  assert.equal((await c('DELETE', '/me', { password: 'falsch' })).status, 403)
  assert.equal((await c('DELETE', '/me', { password: 'geheim123' })).status, 200)
  assert.equal(db.get('SELECT COUNT(*) n FROM questions').n, 0)
  assert.equal(readdirSync(path.join(dir, 'up')).length, 0)
})

test('Basis-Modus ohne KI: PDF, PPTX und DOCX ergeben Fragen; Grenzen werden offen gemeldet', async () => {
  const { client, uploadTo, db } = await boot({ withAi: false })
  const c = client(); await register(c)
  const sid = (await c('POST', '/subjects', { name: 'BWL' })).body.id
  await uploadTo(c, sid, 'theory', 'skript.pdf', 'folien.pptx', 'mitschrift.docx')
  const docs = (await c('GET', `/subjects/${sid}`)).body.documents
  for (const d of docs) { assert.equal(d.status, 'done', d.name + d.message); assert.ok(d.questions >= 3, `${d.name}: ${d.questions}`) }
  assert.equal(db.get('SELECT COUNT(*) n FROM questions WHERE source_verified=0').n, 0)
  assert.match(db.get(`SELECT text FROM pages WHERE label='Folie 2'`).text, /Klausurrelevant/)
  await uploadTo(c, sid, 'exam', 'altklausur.pdf'); await uploadTo(c, sid, 'theory', 'notiz.png')
  const bad = (await c('GET', `/subjects/${sid}`)).body.documents.slice(0, 2)
  assert.ok(bad.every((d) => d.status === 'error' && /KI/.test(d.message)))
  const f = new FormData(); f.append('files', new File(['x'], 'böse.exe'))
  const r = await c('POST', `/subjects/${sid}/documents/theory`, f)
  assert.equal(r.status, 415); assert.match(r.body.error, /böse\.exe/)
  // Einheit abschließen: Bonus genau einmal
  const l = (await c('POST', '/lessons', { subject_id: sid, mode: 'adaptive', size: 5 })).body
  for (const q of l.questions) {
    const p = JSON.parse(db.get('SELECT payload FROM questions WHERE id=?', q.id).payload)
    const answer = { mc: p.correct, tf: p.correct, cloze: p.blanks?.map((b) => b[0]), match: p.pairs?.map((x) => x.right) }[q.type]
    assert.equal((await c('POST', `/questions/${q.id}/answer`, { answer })).body.correct, true)
  }
  assert.equal((await c('POST', `/lessons/${l.id}/finish`)).body.bonus, 20)
  assert.equal((await c('POST', `/lessons/${l.id}/finish`)).body.bonus, 0)
})
