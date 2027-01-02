// v61.53.4 — RECIBOS de los pagos de licencia.
// Cada pago (Wompi, pago único o manual/efectivo) tiene un recibo en una página propia:
//   /recibo/<número>?k=<clave>   (la clave es una firma HMAC: sin ella no se abre, y no se puede falsificar)
// Lleva la firma del dueño (imagen que él sube o dibuja en el panel) y su nombre.
// Se envía por correo solo (si el taller tiene correo) usando el correo de la plataforma de la nube:
// el servicio firma el pedido con su clave Ed25519 y la nube lo comprueba con la clave pública que ya tiene.
// Por WhatsApp se comparte desde el panel (botón que abre WhatsApp con el mensaje y el enlace).
import { b64urlFromBytes, signLicense } from './crypto.js'

const enc = new TextEncoder()
const DEF_ORIGEN = 'https://gestionbiker-licencias.carlosmaravilla190888-fbb.workers.dev'
export const origenRecibos = env => String(env.PUBLIC_URL || DEF_ORIGEN).replace(/\/+$/, '')

async function hmac(env, texto) {
  const k = await crypto.subtle.importKey('raw', enc.encode('recibo|' + String(env.LICENSE_PRIVATE_KEY || env.ADMIN_PASSWORD || '')), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return b64urlFromBytes(await crypto.subtle.sign('HMAC', k, enc.encode(String(texto)))).slice(0, 22)
}
export async function reciboUrl(env, id) { return `${origenRecibos(env)}/recibo/${id}?k=${await hmac(env, id)}` }

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const fecha = iso => { try { return new Date(iso).toLocaleDateString('es-SV', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'America/El_Salvador' }) } catch { return String(iso || '').slice(0, 10) } }
/** v61.53.4 — La referencia de Wompi en palabras: número de transacción (pago único) o suscripción + número de cobro. */
function refWompi(p) {
  const r = String(p.referencia || '')
  if (!r) return ''
  if (p.fuente !== 'wompi') return r
  if (r.startsWith('unico:')) return 'Transacción N.º ' + r.slice(6)
  const m = r.match(/^(.*)#(\d+)(?: tx:([\w-]+))?$/)
  if (m) return (m[3] ? 'Transacción N.º ' + m[3] + ' · ' : '') + 'cobro automático N.º ' + m[2] + (m[1] ? ' de la suscripción ' + m[1] : '')
  return r
}
const money = n => '$' + (Math.round(Number(n || 0) * 100) / 100).toFixed(2)

export async function getConfig(env, clave) {
  const r = await env.DB.prepare('SELECT valor FROM config WHERE clave = ?').bind(clave).first().catch(() => null)
  return r ? String(r.valor || '') : ''
}
async function setConfig(env, clave, valor) {
  await env.DB.prepare('INSERT INTO config (clave, valor) VALUES (?, ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor').bind(clave, valor).run()
}

/** GET/POST /admin/api/firma — la firma que va en los recibos (imagen PNG/JPG pequeña + nombre). */
export async function adminFirma(env, req, json, err) {
  if (req.method === 'GET') return json({ firma: await getConfig(env, 'firma'), nombre: await getConfig(env, 'firma_nombre') || 'Carlos Maravilla', dui: await getConfig(env, 'dueno_dui'), correo: await getConfig(env, 'dueno_correo'), whatsapp: await getConfig(env, 'dueno_whatsapp') })
  const b = await req.json().catch(() => ({}))
  if (b.firma !== undefined) {
    const f = String(b.firma || '')
    if (f && !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(f)) return err(400, 'La firma debe ser una imagen PNG o JPG.')
    if (f.length > 300_000) return err(413, 'La imagen de la firma es muy grande (máximo unos 200 KB).')
    await setConfig(env, 'firma', f)
  }
  if (b.nombre !== undefined) await setConfig(env, 'firma_nombre', String(b.nombre || '').slice(0, 80))
  if (b.dui !== undefined) await setConfig(env, 'dueno_dui', String(b.dui || '').replace(/[^0-9-]/g, '').slice(0, 12))
  if (b.correo !== undefined) await setConfig(env, 'dueno_correo', String(b.correo || '').trim().slice(0, 120))
  if (b.whatsapp !== undefined) await setConfig(env, 'dueno_whatsapp', String(b.whatsapp || '').replace(/[^0-9]/g, '').slice(0, 15))
  return json({ ok: true })
}

async function datosRecibo(env, id) {
  const p = await env.DB.prepare('SELECT p.*, t.nombre AS taller, t.email, t.telefono, t.plan, t.pagado_hasta FROM pagos p LEFT JOIN talleres t ON t.id = p.taller_id WHERE p.id = ?').bind(id).first()
  return p || null
}

/** Página pública del recibo (con la clave correcta). Se puede imprimir o guardar como PDF. */
export async function paginaRecibo(env, req, id) {
  const u = new URL(req.url)
  const n = Number(id)
  if (!Number.isInteger(n) || n <= 0 || u.searchParams.get('k') !== await hmac(env, n)) return new Response('Recibo no encontrado.', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } })
  const p = await datosRecibo(env, n)
  if (!p) return new Response('Recibo no encontrado.', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } })
  const firma = await getConfig(env, 'firma')
  const nombre = (await getConfig(env, 'firma_nombre')) || 'Carlos Maravilla'
  const forma = p.fuente === 'wompi' ? 'Tarjeta (Wompi)' : 'Efectivo o transferencia'
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Recibo ${n} · GestionBiker</title><meta name="robots" content="noindex">
<style>body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f3f4f6;margin:0;padding:24px;color:#111}
.r{max-width:560px;margin:0 auto;background:#fff;border-radius:14px;padding:28px;box-shadow:0 2px 12px #0001}
h1{font-size:20px;margin:0}.m{color:#6b7280;font-size:13px}table{width:100%;border-collapse:collapse;margin:18px 0}
td{padding:8px 0;border-bottom:1px solid #eee;font-size:15px}td:first-child{color:#6b7280;width:42%}
.t{font-size:26px;font-weight:700}.f{margin-top:26px;text-align:center}.f img{max-height:90px;max-width:260px}
.l{border-top:1px solid #111;width:240px;margin:4px auto 0;padding-top:4px;font-size:14px}
.v{margin-top:22px;font-size:11px;color:#6b7280;text-align:center}button{margin:16px auto 0;display:block;padding:10px 18px;border:0;border-radius:10px;background:#111;color:#fff;font-size:15px}
@media print{body{background:#fff;padding:0}.r{box-shadow:none}button{display:none}}</style></head><body><div class="r">
<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px"><div><h1>Recibo de pago</h1><div class="m">GestionBiker · licencia de uso</div></div><div style="text-align:right"><div class="m">Recibo N.º</div><b>${String(n).padStart(5, '0')}</b></div></div>
<table><tr><td>Fecha</td><td>${esc(fecha(p.fecha))}</td></tr><tr><td>Recibí de</td><td><b>${esc(p.taller || p.taller_id)}</b></td></tr>
<tr><td>Concepto</td><td>${esc(p.nota || 'Licencia mensual de GestionBiker')}</td></tr><tr><td>Forma de pago</td><td>${forma}</td></tr>
${refWompi(p) ? `<tr><td>${p.fuente === 'wompi' ? 'Referencia de Wompi' : 'Referencia'}</td><td>${esc(refWompi(p))}</td></tr>` : ''}${p.pagado_hasta ? `<tr><td>Licencia pagada hasta</td><td>${esc(fecha(p.pagado_hasta))}</td></tr>` : ''}
<tr><td>Monto</td><td class="t">${money(p.monto)}</td></tr></table>
<div class="f">${firma ? `<img src="${firma}" alt="Firma">` : '<div style="height:60px"></div>'}<div class="l">${esc(nombre)}<br><span class="m">Recibí conforme</span></div></div>
<div class="v">Recibo electrónico. Su autenticidad se comprueba abriendo este mismo enlace: solo el servicio de licencias de GestionBiker lo puede generar.</div>
<button onclick="print()">Imprimir o guardar en PDF</button></div></body></html>`
  return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex', 'referrer-policy': 'no-referrer' } })
}

/** Texto para WhatsApp/correo. */
export async function mensajeRecibo(env, p) {
  const url = await reciboUrl(env, p.id)
  return `Hola, ${p.taller || ''}. Recibimos su pago de ${money(p.monto)} por la licencia de GestionBiker${p.pagado_hasta ? `, pagada hasta el ${fecha(p.pagado_hasta)}` : ''}. ¡Gracias!\n\nSu recibo: ${url}`
}

/** Envía el recibo por correo con el correo de la plataforma (nube). Devuelve true si se envió. */
export async function enviarReciboCorreo(env, id, destino = '') {
  try {
    const p = await datosRecibo(env, id)
    const to = String(destino || p?.email || '').trim()
    if (!p || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(to)) return false
    const texto = await mensajeRecibo(env, p)
    const token = await signLicense(env, { v: 'correo', to, asunto: `Recibo de pago GestionBiker N.º ${String(p.id).padStart(5, '0')}`, texto, exp: Date.now() + 10 * 60_000 })
    const nube = String(env.CLOUD_URL || 'https://app.gestionbiker.com').replace(/\/+$/, '')
    const f = env.__fetch || fetch
    const r = await Promise.race([f(nube + '/api/correo-servicio', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }) }), new Promise(res => setTimeout(() => res(null), 8000))])
    const ok = !!(r && r.ok)
    await env.DB.prepare('INSERT INTO eventos (taller_id, tipo, detalle) VALUES (?, ?, ?)').bind(p.taller_id, ok ? 'recibo' : 'error_recibo', ok ? `Recibo N.º ${p.id} enviado por correo a ${to}.` : `No se pudo enviar el recibo N.º ${p.id} a ${to}.`).run().catch(() => {})
    return ok
  } catch { return false }
}
