import { useEffect, useRef, useState } from 'react'
import { ACCEPT, api, uploadFiles } from './api.js'
import { Bar, ErrorBox, FormulaSheet, Icon, LEVELS, Sheet, Spinner, TYPE, TrafficLight, examLabel, go, lessonUrl, useLoad } from './ui.jsx'

const STATUS = { mastered: ['Beherrscht', 'good'], learning: ['In Arbeit', 'part'], weak: ['Unsicher', 'bad'], open: ['Offen', ''], empty: ['Ohne Fragen', ''] }
const QS = { new: ['neu', ''], wrong: ['falsch', 'bad'], fresh: ['frisch', 'part'], solid: ['gefestigt', 'good'] }

export function SubjectForm({ initial, onSave, onClose }) {
  const [name, setName] = useState(initial?.name ?? ''), [date, setDate] = useState(initial?.exam_date ?? ''), [error, setError] = useState(null), [busy, setBusy] = useState(false)
  const save = async (e) => {
    e.preventDefault(); setBusy(true)
    const d = { name, exam_date: date || null }
    try { await onSave(initial ? await api.patch('/subjects/' + initial.id, d) : await api.post('/subjects', d)) } catch (x) { setError(x); setBusy(false) }
  }
  return <Sheet title={initial ? 'Fach bearbeiten' : 'Neues Fach'} onClose={onClose}><form onSubmit={save} className="form">
    <label>Name<input value={name} onChange={(e) => setName(e.target.value)} placeholder="z. B. Bilanzierung" maxLength={80} required /></label>
    <label>Klausurtermin (optional)<input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
    {error && <ErrorBox error={error} />}
    <button className="btn" disabled={busy || !name.trim()}>{initial ? 'Speichern' : 'Fach anlegen'}</button>
  </form></Sheet>
}

function UploadBox({ subjectId, kind, docs, ai, maxMb, reload }) {
  const input = useRef(), [error, setError] = useState(null), [busy, setBusy] = useState(false), [del, setDel] = useState(null)
  const exam = kind === 'exam'
  async function send(files) {
    if (!files.length) return
    setBusy(true); setError(null)
    try { await uploadFiles(subjectId, kind, files); await reload() } catch (e) { setError(e) } finally { setBusy(false); if (input.current) input.current.value = '' }
  }
  const act = (f) => async () => { try { await f(); setDel(null); await reload() } catch (e) { setError(e) } }
  return <section className={'card upload ' + kind} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); send([...e.dataTransfer.files]) }}>
    <h2>{exam ? 'Altklausuren' : 'Theorie'}</h2>
    <p className="muted">{exam ? 'Alte Klausuren, Übungsblätter und Musterlösungen. Daraus entstehen Aufgaben in kleinen Schritten.' : 'Skripte, Folien, Zusammenfassungen und Mitschriften. Daraus entsteht dein Fragenkatalog.'}</p>
    {exam && !ai ? <div className="note warn"><p>Altklausuren lassen sich nur mit KI umwandeln. Auf diesem Server ist keine eingerichtet.</p></div>
      : <button className="btn ghost" disabled={busy} onClick={() => input.current.click()}><Icon name="plus" size={20} />{busy ? 'Wird hochgeladen …' : exam ? 'Altklausur hochladen' : 'Unterlagen hochladen'}</button>}
    <input ref={input} type="file" multiple hidden accept={ACCEPT} aria-label={exam ? 'Altklausur auswählen' : 'Unterlagen auswählen'} onChange={(e) => send([...e.target.files])} />
    <small className="muted">PDF, PPTX, DOCX, TXT, JPG, PNG bis {maxMb} MB{!ai && !exam && '. Fotos und Scans brauchen KI'}</small>
    {error && <ErrorBox error={error} />}
    {docs.map((d) => <div className="doc" key={d.id}><Icon name="file" /><div>
      <a href={`/api/documents/${d.id}/file`} target="_blank" rel="noreferrer">{d.name}</a>
      <p className={d.status === 'error' ? 'errtext' : 'muted'}>{d.message}</p>
      {(d.status === 'queued' || d.status === 'processing') && <Bar value={d.progress} label="Verarbeitung" />}
      {d.status === 'error' && <button className="link" onClick={act(() => api.post(`/documents/${d.id}/retry`))}>Erneut versuchen</button>}
      {d.status === 'done' && d.mode === 'basic' && ai && <button className="link" onClick={act(() => api.post(`/documents/${d.id}/retry`))}>Mit KI neu auswerten (ersetzt die bisherigen Fragen)</button>}
    </div><button className="icon" aria-label={`${d.name} löschen`} onClick={() => setDel(d)}><Icon name="trash" size={20} /></button></div>)}
    {del && <Sheet title="Dokument löschen?" onClose={() => setDel(null)}><p>„{del.name}“ wird mit {del.questions} Fragen und deinem Lernstand dazu gelöscht.</p><button className="btn bad" onClick={act(() => api.del('/documents/' + del.id))}>Endgültig löschen</button></Sheet>}
  </section>
}

function Questions({ id }) {
  const { data, error } = useLoad(`/subjects/${id}/questions`)
  const [level, setLevel] = useState(0), [st, setSt] = useState(''), [n, setN] = useState(40)
  if (error) return <ErrorBox error={error} />
  if (!data) return <Spinner />
  const list = data.filter((q) => (!level || q.level === level) && (!st || q.status === st))
  return <section>
    <div className="filters"><select aria-label="Level" value={level} onChange={(e) => setLevel(+e.target.value)}><option value={0}>Alle Level</option>{[1, 2, 3, 4, 5].map((l) => <option key={l} value={l}>{l} · {LEVELS[l]}</option>)}</select>
      <select aria-label="Status" value={st} onChange={(e) => setSt(e.target.value)}><option value="">Jeder Stand</option>{Object.entries(QS).map(([k, v]) => <option key={k} value={k}>{v[0]}</option>)}</select></div>
    <p className="muted">{list.length} {list.length === 1 ? 'Frage' : 'Fragen'}</p>
    {list.slice(0, n).map((q) => <button className="qrow" key={q.id} onClick={() => go(lessonUrl({ mode: 'single', subject: id, question: q.id }))}><i className={'dot ' + QS[q.status][1]} /><span>{q.prompt}<small>{q.topic} · Level {q.level} · {q.origin === 'exam' ? 'Altklausur' : TYPE[q.type]} · {QS[q.status][0]}</small></span><Icon name="next" size={18} /></button>)}
    {list.length > n && <button className="btn ghost" onClick={() => setN(n + 40)}>Mehr anzeigen</button>}
  </section>
}

export function ExamStart({ s, onClose }) {
  const full = s.profile?.duration_minutes || 90
  const opts = [...new Set([20, 45, full])].sort((a, b) => a - b)
  const [m, setM] = useState(opts[0]), [error, setError] = useState(null), [busy, setBusy] = useState(false)
  const start = async () => { setBusy(true); try { go('/pruefung/' + (await api.post(`/subjects/${s.id}/exams`, { minutes: m })).id) } catch (e) { setError(e); setBusy(false) } }
  return <Sheet title="Probeklausur" onClose={onClose}>
    {s.exam_tasks > 0 ? <p>Aufgaben, Themenanteile und Punkte richten sich nach deinen Altklausuren.{s.profile?.duration_minutes > 0 && ` Das Original dauert ${full} Minuten${s.profile.total_points ? ` bei ${s.profile.total_points} Punkten` : ''}.`}</p>
      : <div className="note warn"><p>Du hast noch keine Altklausur hochgeladen. Diese Prüfung besteht nur aus Theoriefragen und bildet die echte Klausur nicht nach.</p></div>}
    <div className="seg" role="radiogroup" aria-label="Dauer">{opts.map((o) => <button key={o} role="radio" aria-checked={m === o} className={m === o ? 'on' : ''} onClick={() => setM(o)}>{o} Min{o === s.profile?.duration_minutes ? ' (Original)' : ''}</button>)}</div>
    <p className="muted">Die Zeit läuft ab dem Start, auch wenn du die App verlässt. Reichen die Fragen nicht, wird die Prüfung kürzer.</p>
    {error && <ErrorBox error={error} />}
    <button className="btn" disabled={busy} onClick={start}>Prüfung starten</button>
  </Sheet>
}

export default function Subject({ id, tab, config }) {
  const { data: s, error, reload } = useLoad('/subjects/' + id)
  const [sheet, setSheet] = useState(null), [delErr, setDelErr] = useState(null)
  const working = s?.documents.some((d) => d.status === 'queued' || d.status === 'processing')
  useEffect(() => { if (!working) return; const t = setInterval(reload, 2000); return () => clearInterval(t) }, [working, reload])
  if (error && !s) return <div className="page"><ErrorBox error={error} retry={reload} /><button className="btn ghost" onClick={() => go('/faecher')}>Alle Fächer</button></div>
  if (!s) return <div className="page"><Spinner /></div>
  const r = s.readiness
  const cur = tab ?? (r.total ? 'themen' : 'unterlagen')
  const weak = r.topics.filter((t) => t.status === 'weak').sort((a, b) => a.score - b.score)
  const chapters = [...new Set(r.topics.map((t) => t.chapter))]
  const L = (o) => () => go(lessonUrl({ subject: s.id, ...o }))
  return <div className="page">
    <header className="page-top"><button className="icon" onClick={() => go('/faecher')} aria-label="Alle Fächer"><Icon name="back" /></button><h1>{s.name}</h1><button className="link" onClick={() => setSheet('edit')}>Bearbeiten</button></header>
    <section className="card hero"><TrafficLight light={r.light} off={!r.answered} /><div>
      {s.exam_date && <span className="pill">{examLabel(s.exam_date)}</span>}
      <p className="pct"><b>{r.percent}<small> %</small></b><span>Klausurbereitschaft</span></p>
      <p>{r.text}</p></div></section>
    {r.answered > 0 && <details className="card"><summary>So entsteht dein Wert</summary>
      {r.components.map((c) => <div className="line" key={c.key}><div className="split"><span>{c.label} <small>({c.weight} %)</small></span><b>{c.value === null ? 'keine Daten' : c.value + ' %'}</b></div>{c.value !== null && <Bar value={c.value / 100} label={c.label} />}<small className="muted">{c.hint}</small></div>)}
      {r.notes.map((n) => <div className="note warn" key={n}><p>{n}</p></div>)}</details>}
    {r.total > 0 && <>
      <button className="btn" onClick={L({ mode: 'adaptive' })}><Icon name="learn" size={20} />Jetzt lernen</button>
      <div className="actions">
        <button disabled={!s.due} onClick={L({ mode: 'review', size: 20 })}><Icon name="repeat" /><b>Wiederholen</b><small>{s.due} fällig</small></button>
        <button disabled={!s.mistakes} onClick={L({ mode: 'mistakes', size: 15 })}><Icon name="warn" /><b>Fehler üben</b><small>{s.mistakes} offen</small></button>
        <button disabled={!s.exam_tasks} onClick={L({ mode: 'exam_tasks', size: 3 })}><Icon name="file" /><b>Altklausur</b><small>{s.exam_tasks} {s.exam_tasks === 1 ? 'Aufgabe' : 'Aufgaben'}</small></button>
        <button onClick={() => setSheet('exam')}><Icon name="clock" /><b>Prüfung</b><small>auf Zeit</small></button>
      </div></>}
    <nav className="tabs">{[['themen', 'Themen'], ['unterlagen', 'Unterlagen'], ['fragen', `Fragen (${r.total})`]].map(([k, t]) => <a key={k} href={`#/fach/${s.id}/${k}`} aria-current={cur === k ? 'page' : undefined} onClick={(e) => { e.preventDefault(); window.location.replace(e.currentTarget.href) }}>{t}</a>)}</nav>

    {cur === 'themen' && (r.topics.length ? <>
      <dl className="facts three"><div><dt>beherrscht</dt><dd>{r.topics.filter((t) => t.status === 'mastered').length}</dd></div><div><dt>offen</dt><dd>{r.topics.filter((t) => t.status === 'open').length}</dd></div><div><dt>bearbeitet</dt><dd>{r.answered}/{r.total}</dd></div></dl>
      {weak.length > 0 && <section className="card"><h2>Deine Schwächen</h2>{weak.slice(0, 3).map((t) => <button className="qrow" key={t.id} onClick={L({ mode: 'topic', topic: t.id })}><i className="dot bad" /><span>{t.title}<small>{Math.round(t.score * 100)} % beherrscht</small></span><b className="link">Üben</b></button>)}</section>}
      {chapters.map((c) => { const ts = r.topics.filter((t) => t.chapter === c); return <section className="card" key={c}>
        <div className="split"><h2>{c}</h2><b>{Math.round(ts.reduce((a, t) => a + t.score, 0) / ts.length * 100)} %</b></div>
        {ts.map((t) => <button className="topic" key={t.id} disabled={!t.total} onClick={L({ mode: 'topic', topic: t.id })}><div className="split"><b>{t.title}</b><span className={'tag ' + STATUS[t.status][1]}>{STATUS[t.status][0]}</span></div>{t.summary && <small>{t.summary}</small>}<Bar value={t.score} tone={STATUS[t.status][1]} label={t.title} /><small>{t.seen} von {t.total} Fragen bearbeitet{t.exam_share > 0 && ' · klausurrelevant'}</small></button>)}
      </section> })}
      <button className="btn ghost" onClick={() => setSheet('fx')}><Icon name="fx" size={20} />Formelsammlung ({s.formulas})</button>
      {s.profile && <details className="card"><summary>Klausurstil aus {s.profile.documents} {s.profile.documents === 1 ? 'Dokument' : 'Dokumenten'}</summary><p>{s.profile.structure}</p><p>{s.profile.difficulty}</p>{s.profile.task_types.length > 0 && <p><b>Aufgabentypen:</b> {s.profile.task_types.map((t) => `${t.name} (${t.count})`).join(', ')}</p>}{s.profile.methods.length > 0 && <p><b>Erwartete Methoden:</b> {s.profile.methods.join(', ')}</p>}</details>}
      {s.exams.length > 0 && <section className="card"><h2>Prüfungen</h2>{s.exams.map((e) => <button className="qrow" key={e.id} onClick={() => go('/pruefung/' + e.id)}><i className={'dot ' + (e.percent == null ? '' : e.percent >= 50 ? 'good' : 'bad')} /><span>{new Date(e.started_at).toLocaleDateString('de-DE')}<small>{e.minutes} Minuten</small></span><b>{e.percent == null ? 'offen' : e.percent + ' %'}</b></button>)}</section>}
    </> : <div className="empty"><p>Noch keine Themen. Lade Unterlagen hoch, dann entstehen Kapitel und Fragen automatisch.</p><a className="btn" href={`#/fach/${s.id}/unterlagen`}>Unterlagen hochladen</a></div>)}
    {cur === 'unterlagen' && <>
      {!config.ai && <div className="note warn"><p><b>Basis-Modus ohne KI.</b> Fragen werden regelbasiert nur aus klaren Definitionssätzen gebildet (Level 1 und 2). Für vollständige Fragen, Rechenaufgaben und Altklausuren muss auf dem Server ein KI-Schlüssel hinterlegt sein.</p></div>}
      {['theory', 'exam'].map((k) => <UploadBox key={k} subjectId={s.id} kind={k} docs={s.documents.filter((d) => d.kind === k)} ai={config.ai} maxMb={config.max_mb} reload={reload} />)}
      {config.ai && <p className="muted">Deine Dateien werden zur Auswertung an die Claude-API von Anthropic übertragen. Prüfe die Fragen: Auch geprüfte KI-Ergebnisse können Fehler enthalten.</p>}
    </>}
    {cur === 'fragen' && <Questions key={r.total} id={s.id} />}
    {sheet === 'edit' && <SubjectForm initial={s} onClose={() => setSheet(null)} onSave={async () => { await reload(); setSheet(null) }} />}
    {sheet === 'fx' && <FormulaSheet subjectId={s.id} onClose={() => setSheet(null)} />}
    {sheet === 'exam' && <ExamStart s={s} onClose={() => setSheet(null)} />}
    {sheet === 'del' && <Sheet title="Fach löschen?" onClose={() => setSheet(null)}><p>„{s.name}“ wird mit allen Unterlagen, Fragen und deinem Lernstand gelöscht.</p>{delErr && <ErrorBox error={delErr} />}<button className="btn bad" onClick={async () => { try { await api.del('/subjects/' + s.id); go('/faecher') } catch (e) { setDelErr(e) } }}>Endgültig löschen</button></Sheet>}
    <button className="link danger" onClick={() => setSheet('del')}>Fach löschen</button>
  </div>
}
