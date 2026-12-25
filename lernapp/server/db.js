import { DatabaseSync } from 'node:sqlite'

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL, password TEXT NOT NULL,
  goal_type TEXT NOT NULL DEFAULT 'questions', goal_value INTEGER NOT NULL DEFAULT 10, tz TEXT NOT NULL DEFAULT 'Europe/Berlin',
  xp INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users ON DELETE CASCADE, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS subjects(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users ON DELETE CASCADE, name TEXT NOT NULL,
  color INTEGER NOT NULL DEFAULT 0, exam_date TEXT, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS chapters(id INTEGER PRIMARY KEY, subject_id INTEGER NOT NULL REFERENCES subjects ON DELETE CASCADE, title TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS topics(id INTEGER PRIMARY KEY, subject_id INTEGER NOT NULL REFERENCES subjects ON DELETE CASCADE,
  chapter_id INTEGER NOT NULL REFERENCES chapters ON DELETE CASCADE, title TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '', importance INTEGER NOT NULL DEFAULT 2);
CREATE TABLE IF NOT EXISTS documents(id INTEGER PRIMARY KEY, subject_id INTEGER NOT NULL REFERENCES subjects ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('theory','exam')), name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, path TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued', progress REAL NOT NULL DEFAULT 0, message TEXT NOT NULL DEFAULT '', mode TEXT, analysis TEXT, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS pages(document_id INTEGER NOT NULL REFERENCES documents ON DELETE CASCADE, page INTEGER NOT NULL, label TEXT NOT NULL,
  text TEXT NOT NULL, transcribed INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(document_id, page));
CREATE TABLE IF NOT EXISTS formulas(id INTEGER PRIMARY KEY, subject_id INTEGER NOT NULL REFERENCES subjects ON DELETE CASCADE,
  document_id INTEGER NOT NULL REFERENCES documents ON DELETE CASCADE, topic_id INTEGER REFERENCES topics ON DELETE SET NULL,
  name TEXT NOT NULL, formula TEXT NOT NULL, explanation TEXT NOT NULL, page INTEGER);
CREATE TABLE IF NOT EXISTS questions(id INTEGER PRIMARY KEY, subject_id INTEGER NOT NULL REFERENCES subjects ON DELETE CASCADE,
  topic_id INTEGER NOT NULL REFERENCES topics ON DELETE CASCADE, document_id INTEGER NOT NULL REFERENCES documents ON DELETE CASCADE,
  origin TEXT NOT NULL, type TEXT NOT NULL, level INTEGER NOT NULL, context TEXT NOT NULL DEFAULT '', prompt TEXT NOT NULL, payload TEXT NOT NULL,
  explanation TEXT NOT NULL DEFAULT '', source_page INTEGER, source_quote TEXT NOT NULL DEFAULT '', source_verified INTEGER NOT NULL DEFAULT 0,
  issue TEXT NOT NULL DEFAULT '', generator TEXT NOT NULL, points REAL NOT NULL DEFAULT 1, hidden INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS q_subject ON questions(subject_id);
CREATE TABLE IF NOT EXISTS reviews(question_id INTEGER PRIMARY KEY REFERENCES questions ON DELETE CASCADE, stability REAL NOT NULL, due_at INTEGER NOT NULL,
  last_at INTEGER NOT NULL, last_score REAL NOT NULL, reps INTEGER NOT NULL, lapses INTEGER NOT NULL, streak INTEGER NOT NULL,
  correct INTEGER NOT NULL, wrong INTEGER NOT NULL, last_confident INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS attempts(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
  subject_id INTEGER NOT NULL REFERENCES subjects ON DELETE CASCADE, question_id INTEGER REFERENCES questions ON DELETE SET NULL, topic_id INTEGER,
  type TEXT NOT NULL, level INTEGER NOT NULL, origin TEXT NOT NULL, mode TEXT NOT NULL, at INTEGER NOT NULL, day TEXT NOT NULL,
  score REAL NOT NULL, correct INTEGER NOT NULL, confident INTEGER NOT NULL, seconds INTEGER NOT NULL, xp INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS a_user ON attempts(user_id, at);
CREATE TABLE IF NOT EXISTS task_progress(question_id INTEGER PRIMARY KEY REFERENCES questions ON DELETE CASCADE, scores TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS days(user_id INTEGER NOT NULL REFERENCES users ON DELETE CASCADE, day TEXT NOT NULL, answered INTEGER NOT NULL DEFAULT 0,
  correct INTEGER NOT NULL DEFAULT 0, xp INTEGER NOT NULL DEFAULT 0, seconds INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(user_id, day));
CREATE TABLE IF NOT EXISTS achievements(user_id INTEGER NOT NULL REFERENCES users ON DELETE CASCADE, key TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(user_id, key));
CREATE TABLE IF NOT EXISTS lessons(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users ON DELETE CASCADE, mode TEXT NOT NULL,
  question_ids TEXT NOT NULL, started_at INTEGER NOT NULL, finished_at INTEGER);
CREATE TABLE IF NOT EXISTS exams(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
  subject_id INTEGER NOT NULL REFERENCES subjects ON DELETE CASCADE, started_at INTEGER NOT NULL, minutes INTEGER NOT NULL, basis TEXT NOT NULL,
  items TEXT NOT NULL, answers TEXT NOT NULL DEFAULT '{}', submitted_at INTEGER, percent REAL, result TEXT);
CREATE TABLE IF NOT EXISTS readiness_log(subject_id INTEGER NOT NULL REFERENCES subjects ON DELETE CASCADE, day TEXT NOT NULL, percent INTEGER NOT NULL,
  light TEXT NOT NULL, PRIMARY KEY(subject_id, day));
`

export function openDb(file) {
  const raw = new DatabaseSync(file)
  raw.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=4000;')
  raw.exec(SCHEMA)
  const cache = new Map()
  const st = (sql) => { let s = cache.get(sql); if (!s) cache.set(sql, (s = raw.prepare(sql))); return s }
  let depth = 0
  return {
    all: (sql, ...p) => st(sql).all(...p),
    get: (sql, ...p) => st(sql).get(...p),
    run: (sql, ...p) => st(sql).run(...p),
    insert(table, row) {
      const k = Object.keys(row)
      return Number(st(`INSERT INTO ${table}(${k.join(',')}) VALUES(${k.map(() => '?').join(',')})`).run(...Object.values(row)).lastInsertRowid)
    },
    tx(fn) { // nur synchrone Funktionen
      if (depth) return fn()
      raw.exec('BEGIN IMMEDIATE'); depth++
      try { const r = fn(); raw.exec('COMMIT'); return r } catch (e) { raw.exec('ROLLBACK'); throw e } finally { depth-- }
    },
    close: () => raw.close(),
  }
}
