import { createHash, randomBytes, scrypt as _scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
const scrypt = promisify(_scrypt)
const DAYS = 60
const hash = (t) => createHash('sha256').update(t).digest('hex')

export async function hashPassword(pw) {
  const salt = randomBytes(16)
  return salt.toString('hex') + ':' + (await scrypt(pw, salt, 64)).toString('hex')
}
export async function checkPassword(pw, stored) {
  // Auch ohne Treffer rechnen, damit die Antwortzeit keine Konten verrät
  const [salt, key] = (stored ?? '00:' + '00'.repeat(64)).split(':')
  return timingSafeEqual(await scrypt(pw, Buffer.from(salt, 'hex'), 64), Buffer.from(key, 'hex')) && !!stored
}
const cookie = (req) => /(?:^|; )sid=([a-f0-9]{64})/.exec(req.headers.cookie ?? '')?.[1]

export function startSession(db, req, res, userId) {
  const token = randomBytes(32).toString('hex')
  db.run('DELETE FROM sessions WHERE expires_at<?', Date.now())
  db.insert('sessions', { token: hash(token), user_id: userId, expires_at: Date.now() + DAYS * 86400_000 })
  res.cookie('sid', token, { httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge: DAYS * 86400_000, path: '/' })
}
export function endSession(db, req, res) {
  const t = cookie(req)
  if (t) db.run('DELETE FROM sessions WHERE token=?', hash(t))
  res.clearCookie('sid', { path: '/' })
}
export function currentUser(db, req) {
  const t = cookie(req)
  return t ? db.get('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires_at>?', hash(t), Date.now()) : undefined
}

export function rateLimiter(max, windowMs) {
  const hits = new Map()
  return (key) => {
    const now = Date.now()
    if (hits.size > 5000) for (const [k, v] of hits) if (v.until < now) hits.delete(k)
    const h = hits.get(key)
    if (!h || h.until < now) { hits.set(key, { n: 1, until: now + windowMs }); return true }
    return ++h.n <= max
  }
}
