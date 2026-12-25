// Basis-Modus ohne KI: leitet einfache Fragen regelbasiert aus Definitionssätzen ab.
// Liefert dieselbe Struktur wie die KI, ist aber bewusst auf Level 1–2 beschränkt.
const DEF = /^(?:(?:Unter|Als) )?(?:(?:Der|Die|Das|Ein|Eine|Einem|Einer) )?(?:Begriff )?([A-ZÄÖÜ][\wÄÖÜäöüß-]*(?: [A-ZÄÖÜa-zäöüß][\wÄÖÜäöüß-]*){0,3}?) (ist|sind|bezeichnet|bezeichnen|beschreibt|beschreiben|umfasst|umfassen|misst|bedeutet|versteht man) (.{25,220})$/
const STOP = /^(Dies|Diese|Dieser|Dieses|Es|Sie|Er|Hier|Dabei|Damit|Dazu|Ziel|Wichtig|Beispiel|Man|Wir|Das|Der|Die|Im|In|Zu|Bei|Auch|Alle|Folgende|Daher|Somit|Was|Wie|Wer|Ist|Aufgabe)\b/

export function sentences(text) {
  return text.replace(/(\p{Ll})-\n(\p{Ll})/gu, '$1$2').replace(/[ \t]*\n(?=\p{Ll})/gu, ' ').split(/\n+|(?<=[.!?])\s+(?=[A-ZÄÖÜ])/)
    .map((s) => s.replace(/^[\s•▪►*\-–]+/, '').replace(/\s+/g, ' ').trim()).filter(Boolean)
}

export function definitions(pages) {
  const out = new Map()
  for (const p of pages) for (const raw of sentences(p.text)) {
    const s = raw.replace(/[.;]$/, '')
    let term, def, m
    if ((m = DEF.exec(s))) { term = m[1]; def = `${m[2]} ${m[3]}` }
    else if ((m = /^([A-ZÄÖÜ][\wÄÖÜäöüß -]{2,38}?)(?::| [–—]) (.{25,220})$/.exec(s))) { term = m[1].trim(); def = m[2] }
    if (!term || STOP.test(term) || term.split(' ').length > 4 || /\?$/.test(s)) continue
    if (!out.has(term.toLowerCase())) out.set(term.toLowerCase(), { term, def, sentence: raw, page: p.page })
  }
  return [...out.values()]
}

function heading(page) {
  const line = page.text.split('\n').map((x) => x.trim()).find((x) => x.length > 3)
  return line && line.length <= 60 && !/[.;:,]$/.test(line) && /^[\dA-ZÄÖÜ]/.test(line) ? line.replace(/^\d+(\.\d+)*\.?\s*/, '') : null
}

const pickOthers = (arr, i, n) => Array.from({ length: arr.length - 1 }, (_, k) => arr[(i + k + 1) % arr.length]).slice(0, n)

export function generateBasic(pages, docName) {
  let topic = null
  const topicOf = {}
  for (const p of pages) { topic = heading(p) ?? topic ?? 'Allgemein'; topicOf[p.page] = topic }
  const defs = definitions(pages)
  const blank = { options: [], correct_options: [], statement_true: false, blanks: [], pairs: [], number: 0, tolerance: 0, unit: '', check_expression: '', model_answer: '', key_points: [], context: '', issue: '' }
  const questions = []
  defs.forEach((d, i) => {
    const src = { topic: topicOf[d.page], source_page: d.page, source_quote: d.sentence, explanation: `In deinen Unterlagen steht: „${d.sentence}“` }
    const others = pickOthers(defs, i, 3)
    if (others.length >= 2) {
      const pos = i % (others.length + 1)
      const options = others.map((o) => o.term)
      options.splice(pos, 0, d.term)
      questions.push({ ...blank, ...src, type: 'mc', level: 1, prompt: `Welcher Begriff passt? „… ${d.def}“`, options, correct_options: [pos] })
      const truth = i % 2 === 0
      questions.push({ ...blank, ...src, type: 'tf', level: 1, prompt: `${(truth ? d : others[0]).term}: ${d.def}`, statement_true: truth })
    }
    if (d.sentence.includes(d.term)) questions.push({ ...blank, ...src, type: 'cloze', level: 2, prompt: d.sentence.replace(d.term, '___'), blanks: [{ accepted: [d.term] }] })
  })
  for (let i = 0; i + 3 <= defs.length; i += 4) {
    const g = defs.slice(i, i + 4)
    if (g.length < 3) break
    questions.push({ ...blank, type: 'match', level: 2, topic: topicOf[g[0].page], source_page: g[0].page, source_quote: g[0].sentence, prompt: 'Ordne die Begriffe zu.', pairs: g.map((d) => ({ left: d.term, right: d.def.length > 90 ? d.def.slice(0, 87) + '…' : d.def })), explanation: 'Die Zuordnung stammt aus den Definitionen in deinen Unterlagen.' })
  }
  const used = new Set(questions.map((q) => q.topic))
  return { chapters: [{ title: docName.replace(/\.[^.]+$/, ''), topics: [...used].map((title) => ({ title, summary: '', importance: 2 })) }], questions, formulas: [] }
}
