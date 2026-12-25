// Nachbau des Messages-Endpunkts (SSE) – prüft die echte SDK-Strecke ohne Netz und Kosten.
import http from 'node:http'
const blank = { prompt: '', options: [], correct_options: [], statement_true: false, blanks: [], pairs: [], number: 0, tolerance: 0, unit: '', check_expression: '', model_answer: '', key_points: [], explanation: 'Erklärung.' }
const theory = (o) => ({ ...blank, topic: 'Bilanz', level: 1, context: '', source_page: 1, source_quote: 'Die Bilanz ist eine stichtagsbezogene Gegenüberstellung von Vermögen und Kapital', issue: '', ...o })

export function reply(req) {
  const p = req.output_config.format.schema.properties
  if (p.chapters) return { chapters: [{ title: 'Rechnungswesen', topics: [{ title: 'Bilanz', summary: 'Aufbau der Bilanz.', importance: 3 }, { title: 'Bewertung', summary: 'Ansatz von Werten.', importance: 2 }] }] }
  if (p.formulas) return {
    formulas: [{ topic: 'Bewertung', name: 'Lineare Abschreibung', formula: 'a = AK / n', explanation: 'AK: Anschaffungskosten, n: Nutzungsdauer', source_page: 2 }],
    questions: [
      theory({ type: 'mc', prompt: 'Was zeigt eine Bilanz?', options: ['Vermögen und Kapital zum Stichtag', 'Ein- und Auszahlungen', 'Umsätze je Kunde'], correct_options: [0] }),
      theory({ type: 'tf', prompt: 'Die Bilanz bezieht sich auf einen Zeitraum.', statement_true: false, level: 2 }),
      theory({ type: 'cloze', prompt: 'Die Bilanz stellt Vermögen und ___ gegenüber.', blanks: [{ accepted: ['Kapital'] }] }),
      theory({ type: 'open', prompt: 'Erkläre das Niederstwertprinzip.', model_answer: 'Der niedrigere Wert ist anzusetzen.', key_points: ['niedrigerer Wert'], topic: 'Bewertung', level: 2, source_page: 1, source_quote: 'Das Niederstwertprinzip bezeichnet die Pflicht, den niedrigeren von zwei möglichen Werten anzusetzen' }),
      theory({ type: 'match', prompt: 'Ordne zu.', pairs: [{ left: 'Anlagevermögen', right: 'dauerhaft' }, { left: 'Umlaufvermögen', right: 'kurzfristig' }], level: 3 }),
      theory({ type: 'numeric', prompt: 'AK 50.000 €, 5 Jahre linear. Jährliche Abschreibung?', number: 10000, unit: '€', check_expression: '50000/5', topic: 'Bewertung', level: 3, source_quote: 'Dieses Zitat steht so nirgendwo im hochgeladenen Skript' }),
      theory({ type: 'numeric', prompt: 'Falsch gerechnet', number: 7, check_expression: '2+2' }),
      theory({ type: 'mc', prompt: 'Unbekanntes Thema', options: ['a', 'b'], correct_options: [0], topic: 'Gibt es nicht' }),
    ],
  }
  if (p.tasks) return {
    doc_type: 'exam', duration_minutes: 60, total_points: 60, structure: 'Rechenaufgaben mit Teilaufgaben.', difficulty: 'Mittel', task_types: [{ name: 'Rechenaufgabe', count: 1 }], methods: ['Lineare Abschreibung'],
    tasks: [{
      label: 'Aufgabe 1', title: 'Abschreibung einer Maschine', chapter: 'Rechnungswesen', topic: 'Bewertung', level: 4, points: 12, context: 'Anschaffungskosten: 50.000 €\nNutzungsdauer: 5 Jahre', solution_origin: 'ai', source_page: 1,
      source_quote: 'Eine Maschine kostet 50000 Euro und wird 5 Jahre linear abgeschrieben', issue: '', replaces_task_id: 0,
      steps: [
        { ...blank, type: 'mc', prompt: 'Welche Formel brauchst du?', options: ['AK / n', 'AK · n', 'n / AK'], correct_options: [0] },
        { ...blank, type: 'numeric', prompt: 'Berechne die jährliche Abschreibung.', number: 10000, unit: '€', check_expression: '50000/5' },
        { ...blank, type: 'numeric', prompt: 'Wie hoch ist der Buchwert nach 2 Jahren?', number: 30000, unit: '€', check_expression: '50000-2*50000/5' },
      ],
    }],
  }
  if (p.pages) return { pages: [{ page: 1, text: 'Die Bilanz ist eine stichtagsbezogene Gegenüberstellung von Vermögen und Kapital. Handschriftliche Notiz.' }] }
  if (p.score) return { score: 0.75, feedback: 'Kern getroffen.' }
  throw new Error('unbekanntes Schema')
}

export function startFakeAi(port = 0) {
  const requests = []
  const srv = http.createServer((req, res) => {
    let b = ''
    req.on('data', (c) => { b += c })
    req.on('end', () => {
      const body = JSON.parse(b)
      requests.push({ body, headers: req.headers })
      const text = JSON.stringify(reply(body))
      const send = (type, d) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...d })}\n\n`)
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      send('message_start', { message: { id: 'msg_1', type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } })
      send('content_block_start', { index: 0, content_block: { type: 'text', text: '' } })
      for (let i = 0; i < text.length; i += 500) send('content_block_delta', { index: 0, delta: { type: 'text_delta', text: text.slice(i, i + 500) } })
      send('content_block_stop', { index: 0 })
      send('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 10 } })
      send('message_stop', {})
      res.end()
    })
  })
  return new Promise((r) => srv.listen(port, '127.0.0.1', () => r({ url: `http://127.0.0.1:${srv.address().port}`, requests, close: () => srv.close() })))
}
if (process.argv[1] === import.meta.filename) startFakeAi(Number(process.argv[2]) || 4010).then((s) => console.log('Fake-KI auf', s.url))
