import { useState } from 'react'
import { Bar, ErrorBox, Icon, LEVELS, Spinner, TYPE, go, lessonUrl, useLoad } from './ui.jsx'

const short = (d) => new Date(d + 'T12:00').toLocaleDateString('de-DE', { day: 'numeric', month: 'numeric' })
const wd = (d) => new Date(d + 'T12:00').toLocaleDateString('de-DE', { weekday: 'short' }).slice(0, 2)

/** Säulen mit einer Datenreihe; Tippen/Hovern zeigt den Wert. */
export function Columns({ data, value, label, tip, name }) {
  const [on, setOn] = useState(null)
  const max = Math.max(1, ...data.map(value))
  return <div className="cols-wrap">
    <p className="cols-tip" aria-live="polite">{on !== null ? tip(data[on]) : `Höchstwert: ${Math.max(...data.map(value))}`}</p>
    <div className="cols" onMouseLeave={() => setOn(null)}>{data.map((d, i) => <button key={d.day} className={on === i ? 'on' : ''} aria-label={tip(d)} onMouseEnter={() => setOn(i)} onFocus={() => setOn(i)} onClick={() => setOn(i)}><span><i style={{ height: value(d) ? `max(4px, ${(value(d) / max) * 100}%)` : 0 }} /></span><small>{label(d, i)}</small></button>)}</div>
    <span className="sr">{name}</span>
  </div>
}

function Line({ data }) {
  const [on, setOn] = useState(null)
  if (data.length < 2) return <p className="muted">Der Verlauf erscheint, sobald du an zwei verschiedenen Tagen gelernt hast.</p>
  const W = 320, H = 130, x0 = 28, t = data.map((d) => Date.parse(d.day))
  const x = (i) => x0 + ((t[i] - t[0]) / (t.at(-1) - t[0])) * (W - x0 - 12), y = (p) => 8 + (1 - p / 100) * (H - 28)
  const move = (e) => { const b = e.currentTarget.getBoundingClientRect(); const px = ((e.clientX - b.left) / b.width) * W; setOn(data.reduce((a, _, i) => (Math.abs(x(i) - px) < Math.abs(x(a) - px) ? i : a), 0)) }
  const k = on ?? data.length - 1
  return <><p className="cols-tip" aria-live="polite">{short(data[k].day)}: <b>{data[k].percent} %</b></p>
    <svg className="linechart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Klausurbereitschaft von ${data[0].percent} auf ${data.at(-1).percent} Prozent`} onPointerMove={move} onPointerDown={move} onPointerLeave={() => setOn(null)}>
      {[0, 50, 100].map((p) => <g key={p}><line x1={x0} x2={W - 12} y1={y(p)} y2={y(p)} className="gridl" /><text x={x0 - 6} y={y(p) + 3.5} textAnchor="end">{p}</text></g>)}
      <polyline points={data.map((d, i) => `${x(i)},${y(d.percent)}`).join(' ')} />
      <line x1={x(k)} x2={x(k)} y1={8} y2={H - 20} className="cross" /><circle cx={x(k)} cy={y(data[k].percent)} r="5" />
      <text x={x0} y={H - 4}>{short(data[0].day)}</text><text x={W - 12} y={H - 4} textAnchor="end">{short(data.at(-1).day)}</text>
    </svg></>
}

export default function Stats() {
  const [sid, setSid] = useState('')
  const { data, error, reload } = useLoad('/stats' + (sid ? '?subject=' + sid : ''))
  if (error) return <div className="page"><ErrorBox error={error} retry={reload} /></div>
  if (!data) return <div className="page"><Spinner /></div>
  const t = data.totals, rate = (x) => Math.round((x.correct / x.answered) * 100)
  return <div className="page">
    <header className="page-top"><h1>Statistik</h1></header>
    {data.subjects.length > 0 && <div className="filters"><select aria-label="Fach" value={sid} onChange={(e) => setSid(e.target.value)}><option value="">Alle Fächer</option>{data.subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>}
    {!t.answered ? <div className="empty"><p>Hier siehst du nach deiner ersten Lerneinheit, wie du vorankommst und wo du Fehler machst.</p><a className="btn" href="#/lernen">Lernen starten</a></div> : <>
      <div className="tiles"><div><b>{t.answered}</b><span>Antworten</span></div><div><b>{rate(t)} %</b><span>richtig</span></div><div><b>{Math.max(1, Math.round(t.seconds / 60))}</b><span>Min. Lernzeit</span></div></div>
      {sid && <section className="card"><h2>Klausurbereitschaft in Prozent</h2><Line data={data.history} /></section>}
      <section className="card"><h2>Fragen pro Tag</h2><Columns name="Letzte 14 Tage" data={data.days} value={(d) => d.answered} label={(d, i) => (i % 2 ? wd(d.day) : '')} tip={(d) => `${short(d.day)}: ${d.answered} beantwortet, ${d.correct} richtig`} />
        <details><summary>Als Tabelle</summary><table><thead><tr><th>Tag</th><th>Beantwortet</th><th>Richtig</th></tr></thead><tbody>{data.days.map((d) => <tr key={d.day}><td>{short(d.day)}</td><td>{d.answered}</td><td>{d.correct}</td></tr>)}</tbody></table></details></section>
      <section className="card"><h2>Richtig nach Level</h2>{data.levels.map((l) => <div className="line" key={l.level}><div className="split"><span>{l.level} · {LEVELS[l.level]}</span><b>{rate(l)} %</b></div><Bar value={l.correct / l.answered} label={LEVELS[l.level]} /></div>)}</section>
      <section className="card"><h2>Richtig nach Aufgabentyp</h2>{data.types.map((l) => <div className="line" key={l.type}><div className="split"><span>{TYPE[l.type]}</span><b>{rate(l)} %</b></div><Bar value={l.correct / l.answered} label={TYPE[l.type]} /></div>)}</section>
      {data.topics.length > 0 && <section className="card"><h2>Hier machst du Fehler</h2>{data.topics.map((x) => <button className="qrow" key={x.id} onClick={() => go(lessonUrl({ mode: 'topic', subject: x.subject_id, topic: x.id }))}><span>{x.title}<small>{x.subject} · {x.wrong} von {x.answered} falsch</small></span><b className="link">Üben</b></button>)}</section>}
      {data.repeated.length > 0 && <section className="card"><h2>Mehrfach falsch</h2>{data.repeated.map((x) => <button className="qrow" key={x.id} onClick={() => go(lessonUrl({ mode: 'single', subject: x.subject_id, question: x.id }))}><span>{x.prompt}<small>{x.topic} · {x.wrong}-mal falsch</small></span><Icon name="next" size={18} /></button>)}</section>}
      <section className="card"><h2>Selbsteinschätzung</h2><p>{t.overconfident ? `${t.overconfident}-mal warst du dir sicher und lagst falsch. Solche Fragen kommen schnell wieder.` : 'Wenn du dir sicher warst, lagst du immer richtig.'}{t.underconfident > 0 && ` ${t.underconfident}-mal wusstest du mehr, als du dachtest.`}</p></section>
      {data.exams.length > 0 && <section className="card"><h2>Probeklausuren</h2>{data.exams.map((e) => <button className="qrow" key={e.id} onClick={() => go('/pruefung/' + e.id)}><i className={'dot ' + (e.percent >= 50 ? 'good' : 'bad')} /><span>{e.subject}<small>{new Date(e.submitted_at).toLocaleDateString('de-DE')}</small></span><b>{e.percent} %</b></button>)}</section>}
    </>}
  </div>
}
