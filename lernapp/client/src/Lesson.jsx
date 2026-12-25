import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from './api.js'
import Answer, { Prompt, emptyAnswer, isComplete } from './Answer.jsx'
import Calculator from './Calculator.jsx'
import { Bar, ErrorBox, FormulaSheet, Icon, Levels, LIGHT, SourceSheet, Spinner, TrafficLight, TYPE, go } from './ui.jsx'

const PRAISE = ['Richtig!', 'Sitzt!', 'Stark!', 'Genau so!', 'Volltreffer!']

export default function Lesson({ query }) {
  const [lesson, setLesson] = useState(null)
  const [error, setError] = useState(null)
  const [queue, setQueue] = useState([])
  const [idx, setIdx] = useState(0)
  const [tally, setTally] = useState({ xp: 0, right: 0, answered: 0, ach: [], light: null, stats: null })
  const [end, setEnd] = useState(null)
  const started = useRef(false)

  useEffect(() => {
    if (started.current) return
    started.current = true
    const params = new URLSearchParams(query)
    const n = (k) => (params.get(k) ? Number(params.get(k)) : undefined)
    api.post('/lessons', { mode: params.get('mode'), subject_id: n('subject'), level: n('level'), topic_id: n('topic'), question_id: n('question'), size: n('size') })
      .then((l) => { setLesson(l); setQueue(l.questions) }, setError)
  }, [query])

  const finish = useCallback(async () => {
    try { setEnd(await api.post(`/lessons/${lesson.id}/finish`)) } catch (e) { setError(e) }
  }, [lesson])
  const advance = (list = queue) => (idx + 1 < list.length ? setIdx(idx + 1) : finish())

  function onFinal(r, q) {
    setTally((t) => ({ xp: t.xp + r.xp, right: t.right + (r.correct ? 1 : 0), answered: t.answered + 1, ach: [...t.ach, ...r.achievements], light: r.readiness, stats: r.stats, startLevel: t.startLevel ?? levelBefore(r) }))
    if (!r.correct && q.type !== 'task' && !q.again) setQueue((x) => [...x, { ...q, again: true }])
  }
  const leave = () => (window.history.length > 1 ? window.history.back() : go('/home'))

  if (error) return <div className="center"><ErrorBox error={error} /><button className="btn" onClick={leave}>Zurück</button></div>
  if (!lesson) return <div className="center"><Spinner text="Fragen werden ausgewählt …" /></div>
  if (end) return <Summary end={end} tally={tally} onClose={leave} />
  const q = queue[idx]
  return <Question key={idx + '-' + q.id} q={q} mode={lesson.mode} progress={idx / queue.length} onFinal={(r) => onFinal(r, q)} onNext={() => advance()} onHide={() => {
    const list = queue.filter((x, i) => i <= idx || x.id !== q.id); setQueue(list); advance(list)
  }} onClose={leave} />
}
const levelBefore = (r) => (r.stats.xp - r.xp < r.stats.from ? r.stats.level - 1 : r.stats.level)

function Question({ q, mode, progress, onFinal, onNext, onHide, onClose }) {
  const [item, setItem] = useState(q.item)
  const [step, setStep] = useState(q.step ?? 0)
  const [solved, setSolved] = useState(q.solved ?? [])
  const [value, setValue] = useState(() => emptyAnswer(q.item))
  const [res, setRes] = useState(null)
  const [self, setSelf] = useState(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(null)
  const [tool, setTool] = useState(null)
  const t0 = useRef(0)
  const top = useRef()
  useEffect(() => { t0.current = Date.now(); top.current?.scrollTo(0, 0) }, [item])

  useEffect(() => { if (tool === 'calc') { const m = top.current; m.scrollTop += m.querySelector('.prompt').getBoundingClientRect().top - m.getBoundingClientRect().top - 8 } }, [tool])

  async function send(confident, selfScore) {
    if (busy) return
    setBusy(true); setErr(null)
    document.activeElement?.blur?.()
    try {
      const r = await api.post(`/questions/${q.id}/answer`, { answer: value, confident, seconds: (Date.now() - t0.current) / 1000, step: q.type === 'task' ? step : undefined, self_score: selfScore, mode })
      if (r.needsSelf) setSelf(r)
      else { setSelf(null); setRes(r); setTool(null); navigator.vibrate?.(r.passed ? 15 : [30, 40, 30]); if (r.final) onFinal(r) }
    } catch (e) { setErr(e) } finally { setBusy(false) }
  }
  function next() {
    if (!res.next) return onNext()
    setSolved((s) => [...s, { prompt: item.prompt, solution: res.solution, score: res.score }])
    setItem(res.next); setStep(step + 1); setValue(emptyAnswer(res.next)); setRes(null)
  }
  const hide = async () => { try { await api.post(`/questions/${q.id}/hide`); onHide() } catch (e) { setErr(e) } }
  const ok = isComplete(item, value)
  const tone = res && (res.passed ? 'good' : res.score > 0 ? 'part' : 'bad')

  return <div className="stage">
    <header className="stage-top">
      <button className="icon" onClick={onClose} aria-label="Lerneinheit verlassen"><Icon name="x" /></button>
      <Bar value={progress} label="Fortschritt der Lerneinheit" />
      <button className="icon" onClick={() => setTool('fx')} aria-label="Formelsammlung"><Icon name="fx" /></button>
      <button className="icon" onClick={() => setTool(tool === 'calc' ? null : 'calc')} aria-label="Taschenrechner"><Icon name="calc" /></button>
    </header>
    <main className={'stage-main' + (tool === 'calc' ? ' with-calc' : '')} ref={top}>
      <div className="meta"><Levels level={q.level} /><span>{q.again ? 'Noch einmal' : q.origin === 'exam' ? 'Altklausur' : TYPE[item.type]}</span></div>
      {q.type === 'task' && <div className="task">
        <b>{q.title}</b>
        <div className="steps" aria-label={`Schritt ${step + 1} von ${q.steps_total}`}>{Array.from({ length: q.steps_total }, (_, i) => <i key={i} className={i < solved.length ? (solved[i].score >= 0.7 ? 'good' : 'bad') : i === step ? 'now' : ''} />)}<span>Schritt {step + 1} von {q.steps_total}</span></div>
      </div>}
      {q.context && <div className="context">{q.context}</div>}
      {solved.length > 0 && <details className="solved"><summary>Bisherige Ergebnisse</summary>{solved.map((s, i) => <p key={i}>{i + 1}. {s.prompt}<b>{s.solution}</b></p>)}</details>}
      <Prompt item={item} value={value} onChange={setValue} result={res} onEnter={() => ok && send(true)} />
      <Answer key={step} item={item} value={value} onChange={setValue} result={res ?? (self ? { score: 1 } : null)} onEnter={() => ok && send(true)} />
      {self && <div className="note"><p><b>Musterantwort</b></p><p>{self.solution}</p>{self.key_points?.length > 0 && <ul>{self.key_points.map((k) => <li key={k}>{k}</li>)}</ul>}</div>}
      {q.issue && <div className="note warn"><p><b>Hinweis zur Aufgabe:</b> {q.issue}</p></div>}
      {err && <ErrorBox error={err} />}
    </main>
    <footer className={'stage-foot' + (res ? ' fb ' + tone : '')} aria-live="polite">
      {res ? <>
        <div className="fb-scroll">
          <div className="fb-head"><span className="fb-ico"><Icon name={res.passed ? 'check' : 'x'} size={22} /></span>
            <b>{res.passed ? PRAISE[(q.id + step) % PRAISE.length] : res.score > 0 ? `Teilweise richtig (${Math.round(res.score * 100)} %)` : 'Leider falsch'}</b>
            {res.final && res.xp > 0 && <span className="xp-pop">+{res.xp} XP</span>}</div>
          {res.typo && <p>Achte auf die Schreibweise: <b>{res.solution}</b></p>}
          {res.feedback && <p>{res.feedback}</p>}
          {(!res.passed || item.type === 'open') && !res.typo && <p className="sol"><b>Lösung:</b> {res.solution}</p>}
          {res.explanation && <p>{res.explanation}</p>}
          {res.final && res.task_score !== undefined && <p><b>Aufgabe insgesamt: {Math.round(res.task_score * 100)} %</b></p>}
          {q.solution_origin === 'ai' && <p className="fine">Lösung von der KI berechnet, in deinen Unterlagen lag keine Musterlösung.</p>}
          <div className="fb-links">
            {res.source?.page != null && <button onClick={() => setTool('src')}><Icon name="file" size={18} />{res.source.label ?? 'Quelle'}{!res.source.verified && ' (unbestätigt)'}</button>}
            {res.final && <button onClick={hide}><Icon name="flag" size={18} />Frage fehlerhaft, ausblenden</button>}
          </div>
        </div>
        <button className={'btn ' + tone} onClick={next} autoFocus>{res.next ? 'Nächster Schritt' : 'Weiter'}</button>
      </> : self ? <><p className="ask">Wie gut war deine Antwort?</p><div className="row3">
        <button className="btn bad" disabled={busy} onClick={() => send(false, 0)}>Falsch</button>
        <button className="btn part" disabled={busy} onClick={() => send(false, 0.5)}>Teilweise</button>
        <button className="btn good" disabled={busy} onClick={() => send(true, 1)}>Gewusst</button></div></>
        : <div className="row2">
          <button className="btn ghost" disabled={!ok || busy} onClick={() => send(false)}>Bin unsicher</button>
          <button className="btn" disabled={!ok || busy} onClick={() => send(true)}>{busy ? 'Prüft …' : 'Bin sicher'}</button>
        </div>}
    </footer>
    {tool === 'calc' && <Calculator onClose={() => setTool(null)} onUse={item.type === 'numeric' && !res ? (v) => { setValue(v); setTool(null) } : undefined} />}
    {tool === 'fx' && <FormulaSheet subjectId={q.subject_id} onClose={() => setTool(null)} />}
    {tool === 'src' && <SourceSheet source={res.source} onClose={() => setTool(null)} />}
  </div>
}

function Summary({ end, tally, onClose }) {
  const s = end.stats
  const levelUp = tally.startLevel && s.level > tally.startLevel
  return <div className="stage summary">
    <main className="stage-main">
      {levelUp ? <div className="levelup"><span>{s.level}</span><h1>Level {s.level} erreicht</h1><p>Du bist jetzt {s.name}.</p></div>
        : <h1>{end.perfect ? 'Alles richtig!' : 'Einheit geschafft'}</h1>}
      <div className="tiles">
        <div><b>+{tally.xp + end.bonus}</b><span>XP{end.bonus > 0 && `, davon ${end.bonus} Bonus`}</span></div>
        <div><b>{tally.answered ? Math.round((tally.right / tally.answered) * 100) : 0} %</b><span>richtig</span></div>
        <div><b>{s.streak.count}</b><span>{s.streak.count === 1 ? 'Tag' : 'Tage'} Serie</span></div>
      </div>
      {tally.light && <div className="card row"><TrafficLight light={tally.light.light} small /><div><b>Klausurbereitschaft {tally.light.percent} %</b><p className="muted">{LIGHT[tally.light.light]}</p></div></div>}
      <div className="card"><div className="split"><b>Tagesziel</b><span>{Math.min(s.goal.done, s.goal.value)} / {s.goal.value} {s.goal.type === 'minutes' ? 'Minuten' : 'Fragen'}</span></div><Bar value={s.goal.done / s.goal.value} tone="good" label="Tagesziel" /></div>
      <div className="card"><div className="split"><b>Level {s.level} · {s.name}</b><span>{s.to - s.xp} XP bis Level {s.level + 1}</span></div><Bar value={s.progress} label="Level" /></div>
      {tally.ach.map((a) => <div className="card row ach on" key={a.key}><Icon name="trophy" size={30} /><div><b>{a.title}</b><p className="muted">{a.text}</p></div></div>)}
    </main>
    <footer className="stage-foot"><button className="btn" onClick={onClose}>Fertig</button></footer>
  </div>
}
