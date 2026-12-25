import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from './api.js'
import Answer, { Prompt, emptyAnswer, isComplete } from './Answer.jsx'
import Calculator from './Calculator.jsx'
import { Bar, ErrorBox, Icon, Sheet, Spinner, TrafficLight, go, lessonUrl, useLoad } from './ui.jsx'

const num = (x) => x.toLocaleString('de-DE', { maximumFractionDigits: 1 })

export default function Exam({ id }) {
  const { data, error, reload } = useLoad(`/exams/${id}`)
  if (error) return <div className="center"><ErrorBox error={error} retry={reload} /><button className="btn ghost" onClick={() => go('/home')}>Zur Übersicht</button></div>
  if (!data) return <div className="center"><Spinner /></div>
  return data.result ? <Result exam={data} /> : <Run exam={data} onDone={reload} />
}

function Run({ exam, onDone }) {
  const flat = useMemo(() => exam.groups.flatMap((g) => g.items.map((it, i) => ({ ...it, g, i }))), [exam])
  const [answers, setAnswers] = useState(exam.answers)
  const [idx, setIdx] = useState(() => Math.max(0, flat.findIndex((f) => !isComplete(f, exam.answers[f.key]))))
  const [left, setLeft] = useState(() => exam.ends_at - exam.now)
  const [sheet, setSheet] = useState(null)
  const [state, setState] = useState({ busy: false, error: null })
  const [unsaved, setUnsaved] = useState(false)
  const pending = useRef(new Map()), timer = useRef(), chain = useRef(Promise.resolve()), submitting = useRef(false), top = useRef()

  // Antworten nacheinander sichern; bei Funkloch bleiben sie vorgemerkt
  const flush = useCallback(() => {
    clearTimeout(timer.current)
    chain.current = chain.current.then(async () => {
      for (const [key, answer] of [...pending.current]) {
        try { await api.patch(`/exams/${exam.id}`, { key, answer }); if (pending.current.get(key) === answer) pending.current.delete(key) }
        catch (e) { if (e.status === 409) pending.current.clear(); else { setUnsaved(true); return } }
      }
      setUnsaved(false)
    })
    return chain.current
  }, [exam.id])
  const submit = useCallback(async () => {
    if (submitting.current) return
    submitting.current = true
    setSheet(null); setState({ busy: true, error: null })
    try {
      await flush()
      if (pending.current.size) throw new Error('Einige Antworten sind noch nicht gespeichert. Prüfe deine Verbindung und versuche es erneut.')
      await api.post(`/exams/${exam.id}/submit`); await onDone()
    } catch (error) { setState({ busy: false, error }) } finally { submitting.current = false }
  }, [exam.id, flush, onDone])

  useEffect(() => {
    const end = Date.now() + (exam.ends_at - exam.now)
    const t = setInterval(() => { const l = end - Date.now(); setLeft(l); if (l <= 0) { clearInterval(t); submit() } }, 500)
    const vis = () => { if (document.hidden) flush() }
    document.addEventListener('visibilitychange', vis)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', vis); flush() }
  }, [exam, submit, flush])
  useEffect(() => { top.current?.scrollTo(0, 0) }, [idx])

  useEffect(() => { if (sheet === 'calc') { const m = top.current; m.scrollTop += m.querySelector('.prompt').getBoundingClientRect().top - m.getBoundingClientRect().top - 8 } }, [sheet])

  const q = flat[idx]
  const set = (v) => { setAnswers((a) => ({ ...a, [q.key]: v })); pending.current.set(q.key, v); clearTimeout(timer.current); timer.current = setTimeout(flush, 600) }
  const move = (d) => { flush(); setSheet((s) => (s === 'calc' ? s : null)); setIdx(idx + d) }
  const s = Math.max(0, Math.ceil(left / 1000))
  const done = flat.filter((f) => isComplete(f, answers[f.key])).length
  if (state.busy) return <div className="center"><Spinner text="Prüfung wird ausgewertet …" /></div>
  const value = answers[q.key] ?? emptyAnswer(q)
  return <div className="stage">
    <header className="stage-top">
      <button className="icon" onClick={() => go('/home')} aria-label="Prüfung unterbrechen, Zeit läuft weiter"><Icon name="x" /></button>
      <span className={'timer' + (s < 300 ? ' low' : '')} role="timer"><Icon name="clock" size={20} />{Math.floor(s / 60)}:{String(s % 60).padStart(2, '0')}</span>
      <button className="icon" onClick={() => setSheet('grid')} aria-label="Aufgabenübersicht"><Icon name="grid" /></button>
      <button className="icon" onClick={() => setSheet(sheet === 'calc' ? null : 'calc')} aria-label="Taschenrechner"><Icon name="calc" /></button>
    </header>
    <Bar value={(idx + 1) / flat.length} label="Position in der Prüfung" />
    <main className={'stage-main' + (sheet === 'calc' ? ' with-calc' : '')} ref={top}>
      <div className="meta"><span>{q.g.label || `Frage ${idx + 1}`}{q.g.items.length > 1 && `, Teil ${q.i + 1} von ${q.g.items.length}`}</span><span>{num(q.points)} {q.points === 1 ? 'Punkt' : 'Punkte'}</span></div>
      {unsaved && <div className="note warn"><p>Keine Verbindung. Deine Antworten werden gespeichert, sobald du wieder online bist.</p></div>}
      {state.error && <ErrorBox error={state.error} retry={submit} />}
      {q.g.title && <div className="task"><b>{q.g.title}</b></div>}
      {q.g.context && <div className="context">{q.g.context}</div>}
      <Prompt item={q} value={value} onChange={set} />
      <Answer key={q.key} item={q} value={value} onChange={set} />
      {q.g.issue && <div className="note warn"><p>{q.g.issue}</p></div>}
    </main>
    <footer className="stage-foot"><div className="row2">
      <button className="btn ghost" disabled={!idx} onClick={() => move(-1)}>Zurück</button>
      {idx + 1 < flat.length ? <button className="btn" onClick={() => move(1)}>Weiter</button> : <button className="btn good" onClick={() => setSheet('grid')}>Abgeben</button>}
    </div></footer>
    {sheet === 'calc' && <Calculator onClose={() => setSheet(null)} onUse={q.type === 'numeric' ? (v) => { set(v); setSheet(null) } : undefined} />}
    {sheet === 'grid' && <Sheet title={`${done} von ${flat.length} beantwortet`} onClose={() => setSheet(null)}>
      <div className="qgrid">{flat.map((f, i) => <button key={f.key} className={(isComplete(f, answers[f.key]) ? 'on' : '') + (i === idx ? ' now' : '')} aria-label={`Frage ${i + 1}${isComplete(f, answers[f.key]) ? ', beantwortet' : ', offen'}`} onClick={() => { flush(); setIdx(i); setSheet(null) }}>{i + 1}</button>)}</div>
      {done < flat.length && <p className="muted">{flat.length - done} noch offen. Offene Fragen zählen null Punkte.</p>}
      <button className="btn good" onClick={submit}>Prüfung abgeben</button>
    </Sheet>}
  </div>
}

function Result({ exam }) {
  const r = exam.result, e = r.errors
  return <div className="page">
    <header className="page-top"><button className="icon" onClick={() => go('/fach/' + exam.subject_id)} aria-label="Zum Fach"><Icon name="back" /></button><h1>Prüfungsergebnis</h1></header>
    <section className={'card gradecard ' + (r.passed ? 'good' : 'bad')}>
      <span>Simulierte Note</span><b>{r.grade}</b><p>{num(r.got)} von {num(r.max)} Punkten ({num(r.percent)} %) · {r.passed ? 'bestanden' : 'nicht bestanden'}</p>
    </section>
    <p className="muted">Übliche Notenskala: Bestanden ab 50 %, 1,0 ab 95 %. Dein Lehrstuhl kann abweichen. {exam.basis === 'exam' ? 'Zusammengestellt aus deinen Altklausuren, ergänzt um Fragen aus der Theorie.' : 'Ohne Altklausuren zusammengestellt, also nur aus Theoriefragen.'}</p>
    {r.readiness && <section className="card row"><TrafficLight light={r.readiness.light} small /><div><b>Klausurbereitschaft {r.readiness.percent} %</b><p className="muted">{r.readiness.text}</p></div></section>}
    <section className="card"><h2>Nach Themen</h2>{r.topics.map((t) => <div className="line" key={t.topic}><div className="split"><span>{t.topic}</span><b>{t.percent} %</b></div><Bar value={t.percent / 100} tone={t.percent >= 75 ? 'good' : t.percent >= 50 ? 'part' : 'bad'} label={t.topic} /></div>)}</section>
    <section className="card"><h2>Fehleranalyse</h2><dl className="facts">
      <div><dt>Richtig</dt><dd>{e.right}</dd></div><div><dt>Rechenfehler</dt><dd>{e.calculation}</dd></div><div><dt>Inhaltliche Fehler</dt><dd>{e.concept}</dd></div><div><dt>Nicht bearbeitet</dt><dd>{e.skipped}</dd></div>
      {e.ungraded > 0 && <div><dt>Nicht bewertbar (zählt nicht)</dt><dd>{e.ungraded}</dd></div>}</dl></section>
    <section className="card"><h2>Alle Antworten</h2>{r.groups.map((g) => <div key={g.id} className="review">{g.title && <b>{g.label} {g.title}</b>}{g.items.map((i, k) => <details key={k}><summary><i className={'dot ' + (i.ungraded ? '' : i.score >= 0.7 ? 'good' : i.score > 0 ? 'part' : 'bad')} /><span>{i.prompt}</span><small>{i.ungraded ? '–' : num(i.score * i.max)}/{num(i.max)}</small></summary>
      <p className="sol"><b>Deine Antwort:</b> {i.given || 'keine'}</p><p className="sol"><b>Lösung:</b> {i.solution}</p>{i.feedback && <p>{i.feedback}</p>}{i.explanation && <p>{i.explanation}</p>}</details>)}</div>)}</section>
    <button className="btn" onClick={() => go(lessonUrl({ mode: 'mistakes', subject: exam.subject_id }))}>Fehler jetzt üben</button>
  </div>
}
