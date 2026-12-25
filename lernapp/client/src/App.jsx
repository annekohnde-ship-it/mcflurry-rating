import { useEffect, useState } from 'react'
import { api } from './api.js'
import Exam from './Exam.jsx'
import Lesson from './Lesson.jsx'
import Profile from './Profile.jsx'
import Stats, { Columns } from './Stats.jsx'
import Subject, { SubjectForm } from './Subject.jsx'
import { Bar, ErrorBox, Icon, LEVELS, LIGHT, Spinner, TrafficLight, examLabel, go, lessonUrl, useLoad } from './ui.jsx'

function Auth({ config, onUser }) {
  const [reg, setReg] = useState(true), [f, setF] = useState({ name: '', email: '', password: '', code: '' }), [error, setError] = useState(null), [busy, setBusy] = useState(false)
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value })
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setError(null)
    try { onUser(await api.post(reg ? '/register' : '/login', reg ? { ...f, tz: Intl.DateTimeFormat().resolvedOptions().timeZone } : { email: f.email, password: f.password })) } catch (x) { setError(x); setBusy(false) }
  }
  return <div className="auth"><div className="auth-art"><TrafficLight light="green" /><div><h1>Klausurampel</h1><p>Lerne mit Fragen aus deinen eigenen Unterlagen und sieh jederzeit, ob du bereit für die Klausur bist.</p></div></div>
    <form className="card form" onSubmit={submit}>
      <div className="seg">{[[true, 'Neu hier'], [false, 'Anmelden']].map(([v, t]) => <button type="button" key={t} aria-pressed={reg === v} className={reg === v ? 'on' : ''} onClick={() => { setReg(v); setError(null) }}>{t}</button>)}</div>
      {reg && <label>Vorname<input value={f.name} onChange={set('name')} autoComplete="given-name" required /></label>}
      <label>E-Mail<input type="email" value={f.email} onChange={set('email')} autoComplete="email" required /></label>
      <label>Passwort<input type="password" value={f.password} onChange={set('password')} autoComplete={reg ? 'new-password' : 'current-password'} minLength={reg ? 8 : undefined} required />{reg && <small>Mindestens 8 Zeichen</small>}</label>
      {reg && config.registration_code && <label>Einladungscode<input value={f.code} onChange={set('code')} required /></label>}
      {error && <ErrorBox error={error} />}
      <button className="btn" disabled={busy}>{reg ? 'Konto erstellen' : 'Anmelden'}</button>
    </form></div>
}

const SubjectCard = ({ s }) => <a className="card hero" href={'#/fach/' + s.id}>
  <TrafficLight light={s.light} off={!s.answered} />
  <div><div className="split"><h2>{s.name}</h2></div>{s.exam_date && <span className="pill">{examLabel(s.exam_date)}</span>}
    {s.total ? <><p className="pct"><b>{s.percent}<small> %</small></b><span>{s.answered ? LIGHT[s.light].split(': ')[1] : 'noch nicht gestartet'}</span></p><p>{s.text}</p><small className="muted">{s.mastered} von {s.topics} Themen beherrscht{s.due > 0 && ` · ${s.due} fällig`}</small></>
      : <p className="muted">{s.processing ? 'Unterlagen werden gerade ausgewertet …' : 'Noch keine Fragen. Lade Unterlagen hoch.'}</p>}</div></a>

function NewSubject({ first }) {
  const [open, setOpen] = useState(false)
  return <>{first ? <section className="card start"><h2>Los geht’s in drei Schritten</h2><ol><li>Fach anlegen</li><li>Skript oder Altklausur hochladen</li><li>Fragen beantworten und die Ampel auf Grün bringen</li></ol><button className="btn" onClick={() => setOpen(true)}>Erstes Fach anlegen</button></section>
    : <button className="btn ghost" onClick={() => setOpen(true)}><Icon name="plus" size={20} />Fach hinzufügen</button>}
  {open && <SubjectForm onClose={() => setOpen(false)} onSave={(r) => go(`/fach/${r.id}/unterlagen`)} />}</>
}

function Home() {
  const { data, error, reload } = useLoad('/home')
  if (error) return <div className="page"><ErrorBox error={error} retry={reload} /></div>
  if (!data) return <div className="page"><Spinner /></div>
  const { stats: s, subjects } = data, due = data.forecast[0].count, has = subjects.some((x) => x.total)
  const left = s.goal.value - s.goal.done
  return <div className="page">
    <header className="page-top home"><h1>Hallo {data.name}</h1><a className={'stat' + (s.streak.today ? ' lit' : '')} href="#/profil" aria-label={`${s.streak.count} Tage Serie`}><Icon name="flame" size={22} />{s.streak.count}</a><a className="stat xp" href="#/profil" aria-label={`Level ${s.level}, ${s.xp} XP`}><Icon name="bolt" size={22} />{s.xp}</a></header>
    {data.open_exam && <a className="note warn" href={'#/pruefung/' + data.open_exam.id}><p><b>Deine Prüfung in {data.open_exam.name} läuft noch.</b> Tippe hier, um weiterzuschreiben.</p></a>}
    {has && <section className="card"><div className="split"><b>Tagesziel</b><span>{s.goal.done} / {s.goal.value} {s.goal.type === 'minutes' ? 'Minuten' : 'Fragen'}</span></div><Bar value={s.goal.done / s.goal.value} tone="good" label="Tagesziel" />
      <small className="muted">{left <= 0 ? 'Geschafft! Alles Weitere ist Bonus.' : !s.streak.today && s.streak.count > 0 ? `Lerne heute noch, damit deine Serie von ${s.streak.count} ${s.streak.count === 1 ? 'Tag' : 'Tagen'} hält.` : `Noch ${left} ${s.goal.type === 'minutes' ? 'Minuten' : left === 1 ? 'Frage' : 'Fragen'} bis zum Ziel.`}</small></section>}
    {due > 0 && <a className="card row cta" href={'#' + lessonUrl({ mode: 'review', size: 20 })}><Icon name="repeat" size={28} /><div><b>Heute wiederholen</b><p>{due} {due === 1 ? 'Frage ist' : 'Fragen sind'} fällig</p></div><Icon name="next" /></a>}
    {subjects.map((x) => <SubjectCard key={x.id} s={x} />)}
    <NewSubject first={!subjects.length} />
  </div>
}

function Learn() {
  const { data, error, reload } = useLoad('/home')
  const [picked, setSid] = useState(null)
  const subjects = data?.subjects.filter((s) => s.total) ?? []
  const sid = picked ?? subjects[0]?.id
  if (error) return <div className="page"><ErrorBox error={error} retry={reload} /></div>
  if (!data) return <div className="page"><Spinner /></div>
  if (!subjects.length) return <div className="page"><header className="page-top"><h1>Lernen</h1></header><div className="empty"><p>Sobald du Unterlagen hochgeladen hast, findest du hier deine Lernmodi.</p><a className="btn" href="#/faecher">Zu den Fächern</a></div></div>
  const L = (o) => '#' + lessonUrl({ subject: sid, ...o }), due = data.forecast[0].count
  return <div className="page">
    <header className="page-top"><h1>Lernen</h1></header>
    <section className="card"><h2>Heute wiederholen</h2><p>{due ? `${due} ${due === 1 ? 'Frage ist' : 'Fragen sind'} in allen Fächern fällig.` : 'Für heute ist alles wiederholt.'}</p>
      {due > 0 && <a className="btn" href={'#' + lessonUrl({ mode: 'review', size: 20 })}><Icon name="repeat" size={20} />Wiederholung starten</a>}
      <Columns name="Wiederholungsplan der nächsten 7 Tage" data={data.forecast} value={(d) => d.count} label={(d, i) => (i ? new Date(d.day + 'T12:00').toLocaleDateString('de-DE', { weekday: 'short' }).slice(0, 2) : 'Heute')} tip={(d) => `${new Date(d.day + 'T12:00').toLocaleDateString('de-DE', { weekday: 'long' })}: ${d.count} fällig`} /></section>
    <div className="filters"><select aria-label="Fach" value={sid} onChange={(e) => setSid(+e.target.value)}>{subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
    <a className="card row cta" href={L({ mode: 'adaptive' })}><Icon name="learn" size={28} /><div><b>Adaptiv lernen</b><p>10 Fragen, passend zu deinem Stand</p></div><Icon name="next" /></a>
    <section className="card"><h2>Level selbst wählen</h2><LevelList sid={sid} link={(l) => L({ mode: 'level', level: l })} /></section>
    <div className="actions"><a href={L({ mode: 'mistakes', size: 15 })}><Icon name="warn" /><b>Fehler üben</b></a><a href={L({ mode: 'exam_tasks', size: 3 })}><Icon name="file" /><b>Altklausur-Aufgaben</b></a><a href={`#/fach/${sid}/fragen`}><Icon name="grid" /><b>Fragenkatalog</b></a><a href={`#/fach/${sid}/themen`}><Icon name="clock" /><b>Prüfung und Themen</b></a></div>
  </div>
}
function LevelList({ sid, link }) {
  const { data } = useLoad('/subjects/' + sid)
  return [1, 2, 3, 4, 5].map((l) => { const n = data?.per_level[l - 1]; return <a key={l} className="qrow" aria-disabled={n === 0} href={n ? link(l) : undefined}><span className="lvnum">{l}</span><span>{LEVELS[l]}<small>{n === undefined ? ' ' : n ? `${n} ${n === 1 ? 'Frage' : 'Fragen'}` : 'noch keine Fragen'}{data && Math.round(data.ability) === l && ' · empfohlen'}</small></span>{n > 0 && <Icon name="next" size={18} />}</a> })
}

function Subjects() {
  const { data, error, reload } = useLoad('/home')
  return <div className="page"><header className="page-top"><h1>Fächer</h1></header>
    {error ? <ErrorBox error={error} retry={reload} /> : !data ? <Spinner /> : <>{data.subjects.map((s) => <a className="card row" key={s.id} href={'#/fach/' + s.id}><TrafficLight light={s.light} small off={!s.answered} /><div><div className="split"><b>{s.name}</b><b>{s.total ? s.percent + ' %' : ''}</b></div>{s.total > 0 && <Bar value={s.percent / 100} label="Klausurbereitschaft" />}<small className="muted">{s.processing ? 'Wird ausgewertet …' : `${s.total} Fragen · ${s.mastered}/${s.topics} Themen beherrscht`}</small></div></a>)}<NewSubject first={!data.subjects.length} /></>}</div>
}

const NAV = [['home', 'Home', 'home'], ['lernen', 'Lernen', 'learn'], ['faecher', 'Fächer', 'folder'], ['statistik', 'Statistik', 'stats'], ['profil', 'Profil', 'user']]
const readHash = () => window.location.hash.slice(1) || '/home'

export default function App() {
  const [hash, setHash] = useState(readHash), [user, setUser] = useState(undefined), [config, setConfig] = useState(null), [error, setError] = useState(null)
  useEffect(() => {
    const h = () => { setHash(readHash()); window.scrollTo(0, 0) }, out = () => setUser(null)
    window.addEventListener('hashchange', h); window.addEventListener('logout', out)
    api.get('/config').then(setConfig, setError)
    api.get('/me').then(setUser, (e) => (e.status === 401 ? setUser(null) : setError(e)))
    return () => { window.removeEventListener('hashchange', h); window.removeEventListener('logout', out) }
  }, [])
  const [path, query = ''] = hash.split('?')
  const [, page, id, tab] = path.split('/')
  if (error) return <div className="center"><ErrorBox error={error} retry={() => window.location.reload()} /></div>
  if (user === undefined || !config) return <div className="center"><Spinner /></div>
  if (!user) return <Auth config={config} onUser={(u) => { go('/home'); setUser(u) }} />
  if (page === 'lektion') return <Lesson key={query} query={query} />
  if (page === 'pruefung') return <Exam key={id} id={id} />
  const V = { lernen: Learn, faecher: Subjects, statistik: Stats }[page] ?? Home
  return <>
    {page === 'fach' ? <Subject key={id} id={id} tab={tab} config={config} /> : page === 'profil' ? <Profile onLogout={() => setUser(null)} /> : <V />}
    <nav className="nav" aria-label="Hauptnavigation">{NAV.map(([p, t, i]) => <a key={p} href={'#/' + p} aria-current={(page === 'fach' ? 'faecher' : page) === p ? 'page' : undefined}><Icon name={i} /><span>{t}</span></a>)}</nav>
  </>
}
