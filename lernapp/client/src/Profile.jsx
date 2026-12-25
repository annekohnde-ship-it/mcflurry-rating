import { useState } from 'react'
import { api } from './api.js'
import { Bar, ErrorBox, Icon, Sheet, Spinner, useLoad } from './ui.jsx'

/** Tägliche Erinnerung als Kalendertermin – funktioniert ohne Push-Dienst auf jedem Handy. */
function downloadReminder(time) {
  const [h, m] = time.split(':'), d = new Date(), p = (n) => String(n).padStart(2, '0')
  const start = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}T${h}${m}00`
  const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Klausurampel//DE', 'BEGIN:VEVENT', `UID:${crypto.randomUUID?.() ?? Date.now()}@klausurampel`, `DTSTAMP:${new Date().toISOString().replace(/[-:]|\.\d+/g, '')}`, `DTSTART:${start}`, 'DURATION:PT15M', 'RRULE:FREQ=DAILY', 'SUMMARY:Klausurampel: Zeit zum Lernen', `DESCRIPTION:${location.origin}`, 'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Deine Lernserie wartet', 'TRIGGER:PT0M', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([ics], { type: 'text/calendar' })); a.download = 'lernerinnerung.ics'; a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}

export default function Profile({ onLogout }) {
  const { data, error, reload } = useLoad('/profile')
  const [time, setTime] = useState('18:00'), [del, setDel] = useState(false), [pw, setPw] = useState(''), [err, setErr] = useState(null)
  if (error) return <div className="page"><ErrorBox error={error} retry={reload} /></div>
  if (!data) return <div className="page"><Spinner /></div>
  const { user, stats: s, achievements } = data
  const goal = async (goal_type, goal_value) => { try { await api.patch('/me', { goal_type, goal_value }); setErr(null); await reload() } catch (e) { setErr(e) } }
  const sizes = user.goal_type === 'minutes' ? [10, 20, 40] : [10, 20, 30]
  return <div className="page">
    <header className="page-top"><h1>{user.name}</h1></header>
    <section className="card"><div className="lvl"><span>{s.level}</span><div><b>{s.name}</b><p className="muted">{s.xp} XP gesamt</p></div></div><Bar value={s.progress} label="Fortschritt zum nächsten Level" /><small className="muted">Noch {s.to - s.xp} XP bis Level {s.level + 1}</small></section>
    <div className="tiles"><div><b>{s.streak.count}</b><span>{s.streak.count === 1 ? 'Tag' : 'Tage'} Serie</span></div><div><b>{s.day.xp}</b><span>XP heute</span></div><div><b>{achievements.filter((a) => a.at).length}</b><span>Erfolge</span></div></div>
    {err && <ErrorBox error={err} />}
    <section className="card"><h2>Tagesziel</h2>
      <div className="seg">{[['questions', 'Fragen'], ['minutes', 'Lernzeit']].map(([k, t]) => <button key={k} aria-pressed={user.goal_type === k} className={user.goal_type === k ? 'on' : ''} onClick={() => goal(k, k === 'minutes' ? 20 : 10)}>{t}</button>)}</div>
      <div className="seg">{sizes.map((n) => <button key={n} aria-pressed={user.goal_value === n} className={user.goal_value === n ? 'on' : ''} onClick={() => goal(user.goal_type, n)}>{n} {user.goal_type === 'minutes' ? 'Min' : ''}</button>)}</div></section>
    <section className="card"><h2>Erinnerung</h2><p className="muted">Lege dir einen täglichen Termin im Handykalender an. Push-Nachrichten gibt es noch nicht.</p><div className="inline"><input type="time" aria-label="Uhrzeit" value={time} onChange={(e) => setTime(e.target.value)} /><button className="btn ghost" disabled={!time} onClick={() => downloadReminder(time)}>In den Kalender</button></div></section>
    <section className="card"><h2>Erfolge</h2>{achievements.map((a) => <div className={'row ach' + (a.at ? ' on' : '')} key={a.key}><Icon name={a.at ? 'trophy' : 'lock'} size={26} /><div><b>{a.title}</b><p className="muted">{a.text}</p>{!a.at && a.goal > 1 && <><Bar value={a.value / a.goal} label={a.title} /><small className="muted">{a.value} / {a.goal}</small></>}</div></div>)}</section>
    <section className="card"><h2>Konto</h2><p className="muted">{user.email}</p><p className="muted">Passwort zurücksetzen per E-Mail ist noch nicht eingebaut. Bewahre dein Passwort gut auf.</p><button className="btn ghost" onClick={async () => { try { await api.post('/logout'); onLogout() } catch (e) { setErr(e) } }}>Abmelden</button><button className="link danger" onClick={() => setDel(true)}>Konto löschen</button></section>
    {del && <Sheet title="Konto löschen?" onClose={() => setDel(false)}><form className="form" onSubmit={async (e) => { e.preventDefault(); try { await api.del('/me', { password: pw }); onLogout() } catch (x) { setErr(x) } }}><p>Alle Fächer, Dateien und Lernstände werden sofort gelöscht. Das lässt sich nicht rückgängig machen.</p><label>Passwort zur Bestätigung<input type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} required /></label>{err && <ErrorBox error={err} />}<button className="btn bad">Konto endgültig löschen</button></form></Sheet>}
  </div>
}
