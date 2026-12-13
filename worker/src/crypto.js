// Firma de licencias (Ed25519), secretos de instalación y sesión del panel.
const enc = new TextEncoder()

export function b64urlFromBytes(bytes) {
  let s = ''
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i])
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
export function bytesFromB64(s) {
  const t = String(s || '').replace(/-/g, '+').replace(/_/g, '/')
  const pad = t.length % 4 ? '='.repeat(4 - (t.length % 4)) : ''
  const bin = atob(t + pad)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

let keyCache = null
async function signingKey(env) {
  const raw = String(env.LICENSE_PRIVATE_KEY || '').trim()
  if (!raw) throw new Error('Falta LICENSE_PRIVATE_KEY')
  if (keyCache && keyCache.raw === raw) return keyCache.key
  const key = await crypto.subtle.importKey('pkcs8', bytesFromB64(raw), { name: 'Ed25519' }, false, ['sign'])
  keyCache = { raw, key }
  return key
}

/** Licencia = base64url(JSON) + "." + base64url(firma Ed25519 de ese texto). */
export async function signLicense(env, payload) {
  const body = b64urlFromBytes(enc.encode(JSON.stringify(payload)))
  const sig = await crypto.subtle.sign({ name: 'Ed25519' }, await signingKey(env), enc.encode(body))
  return body + '.' + b64urlFromBytes(sig)
}

export async function sha256Hex(text) {
  const d = await crypto.subtle.digest('SHA-256', enc.encode(String(text)))
  return [...new Uint8Array(d)].map(x => x.toString(16).padStart(2, '0')).join('')
}

async function hmacKey(secret) {
  return crypto.subtle.importKey('raw', enc.encode(String(secret)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
}
export async function hmacHex(secret, text) {
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(String(text)))
  return [...new Uint8Array(sig)].map(x => x.toString(16).padStart(2, '0')).join('')
}

/** Comparación de tiempo constante. */
export function safeEqual(a, b) {
  const x = String(a || ''), y = String(b || '')
  let diff = x.length ^ y.length
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x.charCodeAt(i) || 0) ^ (y.charCodeAt(i) || 0)
  return diff === 0
}

/** Clave de las sesiones del panel: depende de la contraseña (cambiarla cierra todas las sesiones). */
function sessionSecret(env) { return 'panel|' + String(env.ADMIN_PASSWORD || '') + '|' + String(env.LICENSE_PRIVATE_KEY || '') }

export async function makeSession(env, hours = 12) {
  const exp = Date.now() + hours * 3600e3
  return exp + '.' + (await hmacHex(sessionSecret(env), 'sesion:' + exp))
}
export async function checkSession(env, value) {
  const [exp, sig] = String(value || '').split('.')
  if (!exp || !sig || !(Number(exp) > Date.now())) return false
  return safeEqual(sig, await hmacHex(sessionSecret(env), 'sesion:' + exp))
}
