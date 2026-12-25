import { existsSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createAi } from './ai.js'
import { createApp } from './app.js'
import { openDb } from './db.js'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const env = process.env
const dataDir = path.resolve(env.DATA_DIR || path.join(root, 'data'))
mkdirSync(dataDir, { recursive: true })
const clientDir = path.join(root, 'dist')

const ai = env.ANTHROPIC_API_KEY ? createAi({ apiKey: env.ANTHROPIC_API_KEY, baseURL: env.ANTHROPIC_BASE_URL || undefined, model: env.ANTHROPIC_MODEL || undefined }) : null
const db = openDb(path.join(dataDir, 'app.db'))
const { app, processor } = createApp({
  db, ai, uploadDir: path.join(dataDir, 'uploads'), clientDir: existsSync(clientDir) ? clientDir : null,
  registrationCode: env.REGISTRATION_CODE, trustProxy: env.TRUST_PROXY === '1', docsPerDay: Number(env.DOCS_PER_DAY) || 30,
})
processor.resume()
const port = Number(env.PORT) || 3000
app.listen(port, () => console.log(`Klausurampel: http://localhost:${port} – ${ai ? `KI aktiv (${ai.model})` : 'Basis-Modus ohne KI (ANTHROPIC_API_KEY fehlt)'}`))
