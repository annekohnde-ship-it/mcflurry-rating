import { readFile } from 'node:fs/promises'
import path from 'node:path'
import JSZip from 'jszip'
import mammoth from 'mammoth'
import { extractText, getDocumentProxy } from 'unpdf'
import { PDFDocument } from 'pdf-lib'

export const TYPES = {
  '.pdf': 'application/pdf',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.txt': 'text/plain', '.md': 'text/plain',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
}
export const mimeFor = (name) => TYPES[path.extname(name).toLowerCase()]
export class UserError extends Error {}

const unxml = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&amp;/g, '&')
const xmlText = (xml) => [...xml.matchAll(/<a:p[ >].*?<\/a:p>/gs)]
  .map((m) => [...m[0].matchAll(/<(?:a|m):t(?: [^>]*)?>([^<]*)<\/(?:a|m):t>/g)].map((x) => unxml(x[1])).join('').trim()).filter(Boolean).join('\n')

const MAX_UNZIPPED = 200e6
async function openZip(buf) {
  const zip = await JSZip.loadAsync(buf).catch(() => { throw new UserError('Die Datei ist beschädigt oder passwortgeschützt.') })
  let total = 0
  zip.forEach((_, f) => { total += f._data?.uncompressedSize ?? 0 })
  if (total > MAX_UNZIPPED) throw new UserError('Die Datei ist entpackt zu groß.')
  return zip
}

async function pptx(buf) {
  const zip = await openZip(buf)
  const pres = await zip.file('ppt/presentation.xml')?.async('string')
  const rels = await zip.file('ppt/_rels/presentation.xml.rels')?.async('string')
  if (!pres || !rels) throw new UserError('Keine gültige PowerPoint-Datei.')
  const target = Object.fromEntries([...rels.matchAll(/<Relationship\b[^>]*>/g)].map(([r]) => [/\bId="([^"]+)"/.exec(r)?.[1], /\bTarget="([^"]+)"/.exec(r)?.[1]]))
  const out = []
  for (const m of pres.matchAll(/<p:sldId\b[^>]*r:id="([^"]+)"/g)) {
    const file = 'ppt/' + target[m[1]]?.replace(/^\/?(ppt\/)?/, '')
    let text = xmlText((await zip.file(file)?.async('string')) ?? '')
    const r = await zip.file(file.replace('slides/', 'slides/_rels/') + '.rels')?.async('string')
    const notes = r && /Target="\.\.\/(notesSlides\/[^"]+)"/.exec(r)?.[1]
    if (notes) {
      const n = xmlText((await zip.file('ppt/' + notes)?.async('string')) ?? '').replace(/^\d+$/gm, '').trim()
      if (n) text += '\nNotizen: ' + n
    }
    out.push({ page: out.length + 1, label: `Folie ${out.length + 1}`, text })
  }
  return out
}

/** Dokumente ohne echte Seiten werden in Abschnitte (~2500 Zeichen) geteilt. */
export function toSections(text) {
  const out = []
  let cur = ''
  for (const para of text.replace(/\r/g, '').split(/\n{2,}/)) {
    if (cur && cur.length + para.length > 2500) { out.push(cur); cur = '' }
    cur += (cur ? '\n\n' : '') + para.trim()
  }
  if (cur.trim()) out.push(cur)
  return out.map((t, i) => ({ page: i + 1, label: `Abschnitt ${i + 1}`, text: t }))
}

/** → [{page, label, text}]; leerer Text bedeutet: Bild/Scan, braucht KI-Texterkennung. */
export async function extract(file, mime) {
  const buf = await readFile(file)
  if (mime === 'application/pdf') {
    try {
      const pdf = await getDocumentProxy(new Uint8Array(buf), { verbosity: 0 }) // keine harmlosen Schriftart-Warnungen
      const { text } = await extractText(pdf, { mergePages: false })
      return text.map((t, i) => ({ page: i + 1, label: `Seite ${i + 1}`, text: t.trim() }))
    } catch (e) {
      throw new UserError(/password/i.test(e.message) ? 'Das PDF ist passwortgeschützt.' : 'Das PDF konnte nicht gelesen werden.')
    }
  }
  if (mime === TYPES['.pptx']) return pptx(buf)
  if (mime === TYPES['.docx']) {
    await openZip(buf)
    return toSections((await mammoth.extractRawText({ buffer: buf })).value)
  }
  if (mime === 'text/plain') return toSections(buf.toString('utf8'))
  if (mime.startsWith('image/')) return [{ page: 1, label: 'Bild', text: '' }]
  throw new UserError('Dateiformat wird nicht unterstützt.')
}

export async function openPdf(file) {
  try { return await PDFDocument.load(await readFile(file)) } catch { return null }
}
/** Teil-PDF mit den angegebenen (1-basierten) Seiten als Base64. */
export async function pdfPart(src, pages) {
  const doc = await PDFDocument.create()
  for (const p of await doc.copyPages(src, pages.map((x) => x - 1))) doc.addPage(p)
  return Buffer.from(await doc.save()).toString('base64')
}

/* ---------- Quellenprüfung ---------- */
const squash = (s) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
const words = (s) => s.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []

/** Prüft, ob ein Zitat wirklich im Dokument steht, und korrigiert die Seitenzahl. */
export function verifyQuote(pages, page, quote) {
  const q = squash(quote ?? '')
  if (q.length < 8) return { page: pages.some((p) => p.page === page) ? page : null, verified: false }
  const order = [...pages].sort((a, b) => Math.abs(a.page - page) - Math.abs(b.page - page))
  for (const p of order) if (squash(p.text).includes(q)) return { page: p.page, verified: true }
  // Formeln und Zeilenumbrüche zerreißen Zitate: hohe Wortüberdeckung auf der genannten Seite genügt.
  const w = words(quote)
  const near = order[0]
  if (near && w.length >= 5) {
    const have = new Set(words(near.text))
    if (w.filter((x) => have.has(x)).length / w.length >= 0.85) return { page: near.page, verified: true }
  }
  return { page: near?.page ?? null, verified: false }
}
