import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from './api.js'

const P = {
  home: 'M3 11.5 12 4l9 7.5M5.5 10v10h13V10M10 20v-5.5h4V20',
  learn: 'M4 5.5C7 4 10 4.5 12 6.5c2-2 5-2.5 8-1v13c-3-1.5-6-1-8 1-2-2-5-2.5-8-1zM12 6.5v13',
  folder: 'M3 7a2 2 0 0 1 2-2h4l2.5 2.5H19a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  stats: 'M4 20h16M7 20v-7M12 20V5M17 20v-10',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 20.5c1-4 4-6 7.500-6s6.500 2 7.500 6',
  x: 'M6 6l12 12M18 6 6 18', check: 'M5 12.500l4.500 4.500L19 7', back: 'M15 5l-7 7 7 7', next: 'M9 5l7 7-7 7',
  calc: 'M6 3h12a1.500 1.500 0 0 1 1.500 1.500v15A1.500 1.500 0 0 1 18 21H6a1.500 1.500 0 0 1-1.500-1.500v-15A1.500 1.500 0 0 1 6 3zM8 7.500h8M8.500 12h.01M12 12h.01M15.500 12h.01M8.500 16.500h.01M12 16.500h.01M15.500 16.500h.01',
  fx: 'M15 4.500c-3-1-4 .5-4.500 3L8.500 17c-.5 2.500-1.500 3.500-4 2.500M6.500 10.500h7M14 13l5.500 6.500M19.500 13 14 19.500',
  flame: 'M12 3c.5 3.500 5.500 5.500 5.500 11a5.500 5.500 0 0 1-11 0c0-2.500 1.200-4 2.500-5 .2 1.500.8 2.300 1.700 2.800C10.500 8.500 10.500 5.500 12 3z',
  bolt: 'M13 3 5.500 13.500H11L10 21l8-11h-5.500z', plus: 'M12 5v14M5 12h14', trash: 'M5 7h14M10 7V4.500h4V7M7 7l1 13h8l1-13',
  file: 'M7 3h7l4.500 4.500V21H7zM14 3v4.500h4.500', repeat: 'M4.500 11a7.500 7.500 0 0 1 13-4.500L20 9M20 4.500V9h-4.500M19.500 13a7.500 7.500 0 0 1-13 4.500L4 15M4 19.500V15h4.500',
  flag: 'M6 21V4M6 5c4-2 7 2 12 0v9c-5 2-8-2-12 0', clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5.500l3.500 2', lock: 'M7 11V8a5 5 0 0 1 10 0v3M5.500 11h13v9.500h-13z',
  grid: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z', warn: 'M12 4 2.500 20h19zM12 10v4.500M12 17.300h.01', trophy: 'M8 4h8v6a4 4 0 0 1-8 0zM8 6H4.500c0 3 1 5 3.500 5M16 6h3.500c0 3-1 5-3.500 5M12 14v3.500M8.500 20.500h7l-1-3h-5z',
}
export const Icon = ({ name, size = 24 }) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={P[name]} /></svg>

export const LIGHT = { red: 'Rot: noch nicht bereit', yellow: 'Gelb: auf dem Weg', green: 'Grün: gut vorbereitet' }
export const LEVELS = ['', 'Grundlagen', 'Verständnis', 'Anwendung', 'Klausurniveau', 'Experte']
export const TYPE = { mc: 'Multiple Choice', tf: 'Richtig/Falsch', cloze: 'Lückentext', match: 'Zuordnung', numeric: 'Rechnen', open: 'Freitext', task: 'Schrittaufgabe' }

export const TrafficLight = ({ light, small, off }) => (
  <div className={'tl' + (small ? ' tl-s' : '')} role="img" aria-label={off ? 'Ampel aus: noch keine Daten' : 'Ampel ' + LIGHT[light]}>
    {['red', 'yellow', 'green'].map((c) => <i key={c} className={c + (!off && light === c ? ' on' : '')} />)}
  </div>
)
export const Bar = ({ value, tone = '', label }) => <div className={'bar ' + tone} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value * 100)}><i style={{ width: `${Math.min(1, Math.max(0, value)) * 100}%` }} /></div>
export const Spinner = ({ text }) => <div className="spin" role="status"><i /><span>{text ?? 'Lädt …'}</span></div>
export const ErrorBox = ({ error, retry }) => <div className="note bad" role="alert"><p>{error.message ?? String(error)}</p>{retry && <button className="btn ghost sm" onClick={retry}>Erneut versuchen</button>}</div>
export const Levels = ({ level }) => <span className="lv" title={`Level ${level}: ${LEVELS[level]}`}>Level {level} · {LEVELS[level]}</span>
export const daysUntil = (d) => (d ? Math.round((Date.parse(d + 'T00:00') - new Date().setHours(0, 0, 0, 0)) / 86400_000) : null)
export const examLabel = (d) => { const n = daysUntil(d); return n === null ? null : n > 1 ? `Klausur in ${n} Tagen` : n === 1 ? 'Klausur morgen' : n === 0 ? 'Klausur heute' : 'Klausur vorbei' }

export function Sheet({ title, onClose, children, passive }) {
  const ref = useRef()
  useEffect(() => {
    const k = (e) => e.key === 'Escape' && onClose()
    const before = document.activeElement
    window.addEventListener('keydown', k)
    if (!passive) ref.current?.focus()
    return () => { window.removeEventListener('keydown', k); if (!passive) before?.focus?.() }
  }, [onClose, passive])
  return <>
    {!passive && <div className="scrim" onClick={onClose} />}
    <div className={'sheet' + (passive ? ' passive' : '')} role="dialog" aria-modal={!passive} aria-label={title} tabIndex={-1} ref={ref}>
      <header><h2>{title}</h2><button className="icon" onClick={onClose} aria-label="Schließen"><Icon name="x" /></button></header>
      <div className="sheet-body">{children}</div>
    </div>
  </>
}

export function useLoad(url) {
  const [state, set] = useState({ url: null, data: null, error: null })
  const seq = useRef(0)
  const load = useCallback(() => {
    const n = ++seq.current
    return api.get(url).then((data) => n === seq.current && set({ url, data, error: null }), (error) => n === seq.current && set((s) => ({ url, data: s.url === url ? s.data : null, error })))
  }, [url])
  useEffect(() => { load() }, [load])
  return { data: state.url === url ? state.data : null, error: state.url === url ? state.error : null, reload: load }
}

export const go = (path) => { window.location.hash = '#' + path }
export const lessonUrl = (o) => '/lektion?' + new URLSearchParams(Object.entries(o).filter(([, v]) => v != null))

/* ---------- Quellen & Formeln ---------- */
function Marked({ text, quote }) {
  const w = quote.match(/[\p{L}\p{N}]+/gu) ?? []
  const m = w.length ? new RegExp(w.join('[^\\p{L}\\p{N}]+'), 'iu').exec(text) : null
  const ref = useRef()
  useEffect(() => { ref.current?.scrollIntoView({ block: 'center' }) }, [])
  return m ? <>{text.slice(0, m.index)}<mark ref={ref}>{m[0]}</mark>{text.slice(m.index + m[0].length)}</> : text
}
export function SourceSheet({ source, onClose }) {
  const { data, error } = useLoad(`/documents/${source.document_id}/pages/${source.page}`)
  return <Sheet title={`${source.document}, ${source.label ?? ''}`} onClose={onClose}>
    {!source.verified && <div className="note warn"><p><b>Fundstelle nicht bestätigt.</b> Das Zitat der KI wurde auf dieser Seite nicht wörtlich gefunden. Prüfe die Frage im Zweifel selbst.</p></div>}
    {source.quote && <blockquote>„{source.quote}“</blockquote>}
    {error ? <ErrorBox error={error} /> : !data ? <Spinner /> : <>
      {!!data.transcribed && <p className="muted">Text per KI aus dem Scan gelesen.</p>}
      <div className="pagetext"><Marked text={data.text} quote={source.quote ?? ''} /></div>
      <a className="btn ghost" target="_blank" rel="noreferrer" href={`/api/documents/${source.document_id}/file${data.mime === 'application/pdf' ? '#page=' + source.page : ''}`}>Original öffnen</a>
    </>}
  </Sheet>
}
export function FormulaSheet({ subjectId, onClose }) {
  const { data, error } = useLoad(`/subjects/${subjectId}/formulas`)
  return <Sheet title="Formelsammlung" onClose={onClose}>
    {error ? <ErrorBox error={error} /> : !data ? <Spinner /> : !data.length ? <p className="muted">In deinen Unterlagen wurden noch keine Formeln erkannt. Formeln werden nur mit KI ausgelesen.</p>
      : data.map((f) => <div className="formula" key={f.id}><small>{f.topic}</small><b>{f.name}</b><code>{f.formula}</code><p>{f.explanation}</p><small>{f.document}{f.page ? `, S. ${f.page}` : ''}</small></div>)}
  </Sheet>
}
