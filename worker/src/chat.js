// ============================================================================
// CHAT CON SOPORTE DE GESTIONBIKER (v61.53)
// ----------------------------------------------------------------------------
// · VISITANTES de app.gestionbiker.com (sin taller): abren una conversación con
//   nombre y contacto; reciben un token secreto (aquí se guarda solo su huella).
// · TALLERES (desde el programa): entran con su llave de instalación (Bearer),
//   así el panel SABE quién es, su plan y si paga o está en prueba.
// · El dueño responde desde el panel (/admin → Chat de soporte).
// SEGURIDAD: solo texto (sin HTML), límites de tamaño y de cantidad, ids y
// tokens aleatorios, comparación en tiempo constante, topes globales para que
// nadie llene la base, y el panel muestra todo como texto (nunca como HTML).
// ============================================================================
import { sha256Hex, safeEqual } from './crypto.js'

const MAX_TEXTO = 1500
const MAX_MSGS_CONV = 400
const TOPE_VISITANTES_HORA = 40      // conversaciones nuevas de visitantes por hora (en total)
const TOPE_MSGS_10MIN = 20           // mensajes por conversación cada 10 minutos
const TOPE_CONV_ABIERTAS = 3000

const nowIso = () => new Date().toISOString()
const hex = n => [...crypto.getRandomValues(new Uint8Array(n))].map(b => b.toString(16).padStart(2, '0')).join('')

// Solo texto: quita caracteres de control (deja saltos de línea), recorta.
export function limpiarTexto(v, max = MAX_TEXTO) {
  return String(v ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000B-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, '').replace(/\n{4,}/g, '\n\n\n').trim().slice(0, max)
}

export async function asegurarTablas(env) {
  await env.DB.batch([
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS chat_conv (id TEXT PRIMARY KEY, token_hash TEXT, origen TEXT NOT NULL, taller_id TEXT, nombre TEXT NOT NULL DEFAULT '', contacto TEXT NOT NULL DEFAULT '', usuario TEXT NOT NULL DEFAULT '', creado TEXT NOT NULL, actualizado TEXT NOT NULL, sin_leer INTEGER NOT NULL DEFAULT 0, sin_leer_cliente INTEGER NOT NULL DEFAULT 0, cerrado INTEGER NOT NULL DEFAULT 0)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS chat_msg (id INTEGER PRIMARY KEY AUTOINCREMENT, conv_id TEXT NOT NULL, de TEXT NOT NULL, texto TEXT NOT NULL, creado TEXT NOT NULL)`),
    env.DB.prepare(`CREATE INDEX IF NOT EXISTS chat_msg_conv ON chat_msg(conv_id, id)`),
    env.DB.prepare(`CREATE INDEX IF NOT EXISTS chat_conv_taller ON chat_conv(taller_id)`),
  ])
}

async function mensajesDe(env, convId, desde) {
  const r = await env.DB.prepare('SELECT id, de, texto, creado FROM chat_msg WHERE conv_id = ? AND id > ? ORDER BY id LIMIT 200').bind(convId, Number(desde) || 0).all()
  return r.results || []
}

async function puedeEscribir(env, convId) {
  const hace = new Date(Date.now() - 10 * 60000).toISOString()
  const a = await env.DB.prepare("SELECT COUNT(*) n FROM chat_msg WHERE conv_id = ? AND creado > ? AND de = 'cliente'").bind(convId, hace).first()
  if ((a?.n || 0) >= TOPE_MSGS_10MIN) return 'Está escribiendo muy rápido. Espere unos minutos.'
  const t = await env.DB.prepare('SELECT COUNT(*) n FROM chat_msg WHERE conv_id = ?').bind(convId).first()
  if ((t?.n || 0) >= MAX_MSGS_CONV) return 'Esta conversación llegó a su límite. Abra una nueva.'
  return ''
}

async function agregar(env, convId, de, texto) {
  const ahora = nowIso()
  await env.DB.batch([
    env.DB.prepare('INSERT INTO chat_msg (conv_id, de, texto, creado) VALUES (?, ?, ?, ?)').bind(convId, de, texto, ahora),
    de === 'cliente'
      ? env.DB.prepare('UPDATE chat_conv SET actualizado = ?, sin_leer = sin_leer + 1, cerrado = 0 WHERE id = ?').bind(ahora, convId)
      : env.DB.prepare('UPDATE chat_conv SET actualizado = ?, sin_leer_cliente = sin_leer_cliente + 1 WHERE id = ?').bind(ahora, convId),
  ])
}

// ---------------------------- VISITANTES (página) ----------------------------
async function convVisitante(env, b) {
  const conv = String(b.conv || ''), token = String(b.token || '')
  if (!/^[0-9a-f]{32}$/.test(conv) || !/^[0-9a-f]{64}$/.test(token)) return null
  const c = await env.DB.prepare("SELECT * FROM chat_conv WHERE id = ? AND origen = 'pagina'").bind(conv).first()
  if (!c || !c.token_hash || !safeEqual(c.token_hash, await sha256Hex(token))) return null
  return c
}

export async function rutaVisitante(env, req, accion, { json, err }) {
  await asegurarTablas(env)
  const b = await req.json().catch(() => ({}))
  if (accion === 'abrir') {
    const nombre = limpiarTexto(b.nombre, 80), contacto = limpiarTexto(b.contacto, 120)
    if (nombre.length < 2) return err(400, 'Escriba su nombre.')
    if (contacto.length < 6) return err(400, 'Escriba su WhatsApp o correo para poder responderle.')
    const hora = new Date(Date.now() - 3600000).toISOString()
    const n = await env.DB.prepare("SELECT COUNT(*) n FROM chat_conv WHERE origen = 'pagina' AND creado > ?").bind(hora).first()
    if ((n?.n || 0) >= TOPE_VISITANTES_HORA) return err(429, 'Hay muchas conversaciones abiertas. Intente en un rato o escríbanos por WhatsApp.')
    const tot = await env.DB.prepare('SELECT COUNT(*) n FROM chat_conv WHERE cerrado = 0').first()
    if ((tot?.n || 0) >= TOPE_CONV_ABIERTAS) return err(429, 'El chat está lleno en este momento. Intente más tarde.')
    const id = hex(16), token = hex(32), ahora = nowIso()
    await env.DB.prepare("INSERT INTO chat_conv (id, token_hash, origen, nombre, contacto, creado, actualizado) VALUES (?, ?, 'pagina', ?, ?, ?, ?)").bind(id, await sha256Hex(token), nombre, contacto, ahora, ahora).run()
    const primero = limpiarTexto(b.texto)
    if (primero) await agregar(env, id, 'cliente', primero)
    return json({ conv: id, token, mensajes: await mensajesDe(env, id, 0) })
  }
  const c = await convVisitante(env, b)
  if (!c) return err(401, 'Conversación no encontrada. Abra una nueva.')
  if (accion === 'mensajes') {
    const msgs = await mensajesDe(env, c.id, b.desde)
    if (c.sin_leer_cliente) await env.DB.prepare('UPDATE chat_conv SET sin_leer_cliente = 0 WHERE id = ?').bind(c.id).run()
    return json({ mensajes: msgs })
  }
  if (accion === 'enviar') {
    const texto = limpiarTexto(b.texto)
    if (!texto) return err(400, 'Escriba un mensaje.')
    const no = await puedeEscribir(env, c.id); if (no) return err(429, no)
    await agregar(env, c.id, 'cliente', texto)
    return json({ ok: true, mensajes: await mensajesDe(env, c.id, b.desde) })
  }
  return err(404, 'No encontrado.')
}

// ------------------------------ TALLERES (app) ------------------------------
async function convTaller(env, t, crear) {
  let c = await env.DB.prepare("SELECT * FROM chat_conv WHERE origen = 'app' AND taller_id = ? ORDER BY actualizado DESC LIMIT 1").bind(t.id).first()
  if (!c && crear) {
    const id = hex(16), ahora = nowIso()
    await env.DB.prepare("INSERT INTO chat_conv (id, origen, taller_id, nombre, creado, actualizado) VALUES (?, 'app', ?, ?, ?, ?)").bind(id, t.id, limpiarTexto(t.nombre, 120), ahora, ahora).run()
    c = await env.DB.prepare('SELECT * FROM chat_conv WHERE id = ?').bind(id).first()
  }
  return c
}

export async function rutaTaller(env, t, req, accion, { json, err }) {
  await asegurarTablas(env)
  const b = await req.json().catch(() => ({}))
  if (accion === 'mensajes') {
    const c = await convTaller(env, t, false)
    if (!c) return json({ mensajes: [], sinLeer: 0 })
    const msgs = await mensajesDe(env, c.id, b.desde)
    const sinLeer = c.sin_leer_cliente || 0
    if (b.marcarLeido && sinLeer) await env.DB.prepare('UPDATE chat_conv SET sin_leer_cliente = 0 WHERE id = ?').bind(c.id).run()
    return json({ mensajes: msgs, sinLeer })
  }
  if (accion === 'enviar') {
    const texto = limpiarTexto(b.texto)
    if (!texto) return err(400, 'Escriba un mensaje.')
    const c = await convTaller(env, t, true)
    const no = await puedeEscribir(env, c.id); if (no) return err(429, no)
    const usuario = limpiarTexto(b.usuario, 60)
    await env.DB.prepare('UPDATE chat_conv SET usuario = ?, nombre = ? WHERE id = ?').bind(usuario, limpiarTexto(t.nombre, 120) || c.nombre, c.id).run()
    await agregar(env, c.id, 'cliente', texto)
    return json({ ok: true, mensajes: await mensajesDe(env, c.id, b.desde) })
  }
  return err(404, 'No encontrado.')
}

// --------------------------------- PANEL ---------------------------------
function clasificar(c, t, ahora) {
  if (c.origen === 'pagina') return { tipo: 'visitante', etiqueta: 'Visitante de la página (sin taller registrado)' }
  if (!t) return { tipo: 'taller', etiqueta: 'Taller (ya no existe en el panel)' }
  const vence = t.pagado_hasta ? Date.parse(t.pagado_hasta) : 0
  const plan = String(t.plan || 'basico')
  const PL = { basico: 'Básica', intermedio: 'Intermedia', profesional: 'Profesional', empresarial: 'Empresarial' }[plan] || plan
  if (t.estado === 'suscrito') return { tipo: 'suscrito', etiqueta: `Con suscripción · plan ${PL}` + (vence && vence < ahora ? ' · PAGO VENCIDO' : '') }
  if (t.estado === 'manual') return { tipo: 'manual', etiqueta: `Licencia manual · plan ${PL}` }
  if (t.estado === 'suspendido') return { tipo: 'suspendido', etiqueta: `Suspendido · plan ${PL}` }
  if (t.estado === 'cancelado') return { tipo: 'cancelado', etiqueta: `Suscripción cancelada · plan ${PL}` }
  return { tipo: 'prueba', etiqueta: `Sin suscripción (prueba gratis) · ${vence && vence > ahora ? 'le quedan ' + Math.ceil((vence - ahora) / 86400000) + ' días' : 'prueba vencida'}` }
}

export async function rutaPanel(env, req, p, M, { json, err }) {
  await asegurarTablas(env)
  const ahora = Date.now()
  if (p === '/admin/api/chat' && M === 'GET') {
    const r = await env.DB.prepare('SELECT c.*, (SELECT texto FROM chat_msg m WHERE m.conv_id = c.id ORDER BY m.id DESC LIMIT 1) ultimo FROM chat_conv c ORDER BY c.cerrado ASC, c.actualizado DESC LIMIT 300').all()
    const convs = r.results || []
    const ids = [...new Set(convs.filter(c => c.taller_id).map(c => c.taller_id))]
    const talleres = {}
    for (const id of ids) { const t = await env.DB.prepare('SELECT id, nombre, plan, estado, pagado_hasta FROM talleres WHERE id = ?').bind(id).first(); if (t) talleres[id] = t }
    return json({ convs: convs.map(c => ({ id: c.id, origen: c.origen, tallerId: c.taller_id, nombre: c.nombre || (talleres[c.taller_id]?.nombre || ''), contacto: c.contacto, usuario: c.usuario, actualizado: c.actualizado, sinLeer: c.sin_leer, cerrado: !!c.cerrado, ultimo: String(c.ultimo || '').slice(0, 140), ...clasificar(c, talleres[c.taller_id], ahora) })), sinLeer: convs.reduce((a, c) => a + (c.cerrado ? 0 : c.sin_leer), 0) })
  }
  const m = p.match(/^\/admin\/api\/chat\/([0-9a-f]{32})(\/cerrar|\/abrir)?$/)
  if (!m) return err(404, 'No encontrado.')
  const c = await env.DB.prepare('SELECT * FROM chat_conv WHERE id = ?').bind(m[1]).first()
  if (!c) return err(404, 'Conversación no encontrada.')
  if (M === 'GET' && !m[2]) {
    await env.DB.prepare('UPDATE chat_conv SET sin_leer = 0 WHERE id = ?').bind(c.id).run()
    const t = c.taller_id ? await env.DB.prepare('SELECT id, nombre, plan, estado, pagado_hasta FROM talleres WHERE id = ?').bind(c.taller_id).first() : null
    return json({ conv: { id: c.id, origen: c.origen, tallerId: c.taller_id, nombre: c.nombre, contacto: c.contacto, usuario: c.usuario, cerrado: !!c.cerrado, ...clasificar(c, t, ahora) }, mensajes: await mensajesDe(env, c.id, 0) })
  }
  if (M === 'POST' && !m[2]) {
    const b = await req.json().catch(() => ({}))
    const texto = limpiarTexto(b.texto)
    if (!texto) return err(400, 'Escriba la respuesta.')
    await agregar(env, c.id, 'soporte', texto)
    return json({ ok: true, mensajes: await mensajesDe(env, c.id, 0) })
  }
  if (M === 'POST' && m[2]) {
    await env.DB.prepare('UPDATE chat_conv SET cerrado = ? WHERE id = ?').bind(m[2] === '/cerrar' ? 1 : 0, c.id).run()
    return json({ ok: true })
  }
  if (M === 'DELETE' && !m[2]) {
    await env.DB.batch([env.DB.prepare('DELETE FROM chat_msg WHERE conv_id = ?').bind(c.id), env.DB.prepare('DELETE FROM chat_conv WHERE id = ?').bind(c.id)])
    return json({ ok: true })
  }
  return err(404, 'No encontrado.')
}
