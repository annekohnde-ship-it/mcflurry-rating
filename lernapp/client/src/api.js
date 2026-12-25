export class ApiError extends Error { constructor(status, msg) { super(msg); this.status = status } }

async function call(method, url, data) {
  const form = data instanceof FormData
  let r
  try {
    r = await fetch('/api' + url, { method, headers: data && !form ? { 'content-type': 'application/json' } : undefined, body: form ? data : data && JSON.stringify(data) })
  } catch { throw new ApiError(0, 'Keine Verbindung. Prüfe dein Internet und versuche es erneut.') }
  const body = await r.json().catch(() => null)
  if (!r.ok) {
    if (r.status === 401 && url !== '/login' && url !== '/me') window.dispatchEvent(new Event('logout'))
    throw new ApiError(r.status, body?.error ?? 'Der Server antwortet nicht wie erwartet.')
  }
  return body
}
export const api = {
  get: (u) => call('GET', u), post: (u, d = {}) => call('POST', u, d), patch: (u, d) => call('PATCH', u, d), del: (u, d) => call('DELETE', u, d),
}

export const ACCEPT = '.pdf,.pptx,.docx,.txt,.md,.png,.jpg,.jpeg,.webp,image/*'
/** Handyfotos verkleinern und (z. B. HEIC) nach JPEG wandeln. */
async function prepare(file) {
  if (!file.type.startsWith('image/') || (file.size < 2.5e6 && /\.(png|jpe?g|webp)$/i.test(file.name))) return file
  let bmp
  try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }) } catch { throw new ApiError(415, `„${file.name}“ kann dieser Browser nicht lesen. Bitte als JPG speichern.`) }
  const f = Math.min(1, 2200 / Math.max(bmp.width, bmp.height))
  const c = document.createElement('canvas')
  c.width = bmp.width * f; c.height = bmp.height * f
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height)
  const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.88))
  return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' })
}
export async function uploadFiles(subjectId, kind, files) {
  const f = new FormData()
  for (const x of files) f.append('files', await prepare(x))
  return api.post(`/subjects/${subjectId}/documents/${kind}`, f)
}
