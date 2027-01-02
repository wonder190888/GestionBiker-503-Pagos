// ============================================================================
// SERVICIO DE LICENCIAS DE GESTION BIKER +503 (Cloudflare Worker + D1)
// ----------------------------------------------------------------------------
// · Cada instalación de Gestion Biker se registra sola (installId + un secreto
//   propio) y pide aquí su licencia FIRMADA (Ed25519). La app solo acepta
//   licencias con esta firma: nadie puede inventarlas.
// · El dueño (Carlos) maneja todo desde /admin: plan de cada taller, precio
//   propio, usuarios extra y su costo, días manuales, suspender.
// · Suscripción mensual: un enlace de pago RECURRENTE de Wompi por taller, con
//   el monto de ese taller. Wompi guarda la tarjeta y cobra cada mes; aquí se
//   revisa (cada hora y cuando llega el webhook) cuántos pagos lleva y se
//   renueva la licencia. «Cancelar» desactiva el enlace y corta la licencia
//   de inmediato (entra a los 7 días de aviso de la app).
// ============================================================================
import { adminAcuerdo, paginaAcuerdo, firmarAcuerdo } from './contratos.js'
import { adminFirma, paginaRecibo, enviarReciboCorreo, reciboUrl, mensajeRecibo } from './recibos.js'
import { rutaVisitante, rutaTaller, rutaPanel } from './chat.js'
import { PLAN_KEYS, CAP_KEYS, normalizePlans, normalizeExtras, effectivePrice, effectiveCaps, planFromEdition } from './plans.js'
import { signLicense, sha256Hex, safeEqual, makeSession, checkSession } from './crypto.js'
import { wompiConfigured, createRecurringLink, updateRecurringLink, disableRecurringLink, listSubscriptions, validWebhook, createPaymentLink, approvedPayment } from './wompi.js'
import { PANEL_HTML } from './panel.js'
import { appEmpresa, syncPush, syncPull, adminEmpresas, adminEmpresaAction, empresaInfo, cobertura, guardarNombreSucursal, empresaDe } from './empresas.js'

// El plan Empresarial NO se contrata solo: el precio se acuerda según las sucursales.
export const COTIZAR_MSG = 'El plan Empresarial tiene precio personalizado según el número de sucursales. Solicite su cotización a Soporte y nosotros lo activamos.'

const DAY = 86400e3
const MARGIN_DAYS = 3 // días de margen después de cada fecha de cobro
const FIRST_CHARGE_WAIT_DAYS = 3 // al suscribirse, días de espera para el primer cobro
const MANAGED = ['suscrito', 'cancelado', 'manual', 'suspendido']

// ------------------------------- utilidades -------------------------------
const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } })
const err = (status, error) => json({ error }, status)
const nowIso = () => new Date().toISOString()
const str = (v, max = 200) => String(v ?? '').trim().slice(0, max)
const fx = env => env.__fetch || fetch

export function addMonths(iso, n) {
  const d = new Date(iso)
  const day = d.getUTCDate()
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1, d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()))
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate()
  t.setUTCDate(Math.min(day, last))
  return t.toISOString()
}
const maxIso = (a, b) => (!a ? b : !b ? a : (Date.parse(a) >= Date.parse(b) ? a : b))

async function plans(env) {
  const row = await env.DB.prepare('SELECT valor FROM config WHERE clave = ?').bind('planes').first()
  let saved = null
  try { saved = row ? JSON.parse(row.valor) : null } catch {}
  return normalizePlans(saved)
}
/** v61.53.4 — Número de transacción de Wompi del último aviso (cobro automático), para el recibo. Se usa una vez. */
async function txPendiente(env, tallerId, ultimo) {
  if (!ultimo) return ''
  const r = await env.DB.prepare('SELECT valor FROM config WHERE clave = ?').bind('txpend:' + tallerId).first().catch(() => null)
  if (!r) return ''
  await env.DB.prepare('DELETE FROM config WHERE clave = ?').bind('txpend:' + tallerId).run().catch(() => {})
  return /^[\w-]{1,60}$/.test(String(r.valor)) ? ' tx:' + r.valor : ''
}

/** v61.53.4 — Al registrar un pago: el recibo se envía solo por correo si el taller tiene correo. Nunca frena el pago. */
async function reciboAuto(env, res) {
  const id = Number(res && res.meta && res.meta.last_row_id)
  if (!id) return
  const job = enviarReciboCorreo(env, id).catch(() => false)
  if (env.__ctx && env.__ctx.waitUntil) env.__ctx.waitUntil(job); else await job
}

async function event(env, tallerId, tipo, detalle) {
  await env.DB.prepare('INSERT INTO eventos (taller_id, tipo, detalle) VALUES (?, ?, ?)').bind(tallerId || '', tipo, String(detalle || '').slice(0, 1000)).run()
}
const getTaller = (env, id) => env.DB.prepare('SELECT * FROM talleres WHERE id = ?').bind(id).first()
const getTallerPanel = (env, id) => env.DB.prepare('SELECT t.*, o.data AS opciones_data, o.actualizado AS opciones_fecha FROM talleres t LEFT JOIN taller_opciones o ON o.taller_id = t.id WHERE t.id = ?').bind(id).first()
// v61.53.3 — base de los meses pagados (ver cobro_base en schema.sql).
const getBase = (env, id) => env.DB.prepare('SELECT * FROM cobro_base WHERE taller_id = ?').bind(id).first().catch(() => null)
/** v61.53.4 — Pagos con enlace de una sola vez ya cobrados (primer mes y meses atrasados). */
async function unicosPagados(env, id) {
  const r = await env.DB.prepare("SELECT (SELECT COUNT(*) FROM enlaces_unicos WHERE taller_id = ?1 AND pagado_ref IS NOT NULL) + (SELECT COUNT(*) FROM pagos WHERE taller_id = ?1 AND fuente = 'manual') AS n").bind(id).first().catch(() => null)
  return Number(r?.n || 0) // v61.53.4: también los pagos en efectivo registrados a mano
}

async function setBase(env, id, base, unicos) {
  await env.DB.prepare('INSERT INTO cobro_base (taller_id, base, unicos) VALUES (?, ?, ?) ON CONFLICT(taller_id) DO UPDATE SET base = excluded.base, unicos = excluded.unicos').bind(id, base, unicos).run()
}
const vigente = x => !!(x && x.pagado_hasta && Date.parse(x.pagado_hasta) > Date.now())
const OPC_BOOL = ['whatsappPlus', 'asistente'], OPC_NUM = ['dispositivos', 'rolesExtra', 'rolesPropios']

// --------------------------- licencia firmada ----------------------------
/** Lo que la app debe hacer con su licencia. managed=false → la app sigue con su licencia local (prueba / Soporte). */
async function licenseFor(env, t, P, cob) {
  const caps = effectiveCaps(t, P)
  const plan = P[t.plan] || P.basico
  // v2: si la empresa paga en UN SOLO PAGO, esta sucursal vence cuando vence la casa matriz.
  const m = cob && cob.matriz
  const fuente = m && t.estado !== 'suspendido' ? m : t
  // v61.53.3: quien ya pagó su primer mes queda administrado aunque todavía no termine la suscripción.
  const managed = MANAGED.includes(fuente.estado) || !!(await getBase(env, fuente.id))
  let hasta = fuente.pagado_hasta || null
  if (t.estado === 'suspendido' || fuente.estado === 'suspendido') hasta = nowIso()
  // v61.53.4: fin de la prueba puesto por el dueño en el panel (la app lo aplica mientras no esté administrada).
  const pf = managed ? null : await env.DB.prepare('SELECT hasta FROM prueba_forzada WHERE taller_id = ?').bind(t.id).first().catch(() => null)
  const payload = {
    v: 1, iid: t.id, managed, estado: fuente.estado, plan: t.plan, nivel: plan.nivel, caps,
    hasta: managed ? hasta : null, precio: m ? 0 : effectivePrice(t, P), emitida: nowIso(),
    ...(pf && pf.hasta ? { pruebaHasta: pf.hasta } : {}),
  }
  return { token: await signLicense(env, payload), payload }
}

function publicSubscription(t, P, cob, base = null, unicosPagados = 0) {
  const plan = P[t.plan] || P.basico
  const m = cob && cob.matriz
  return {
    estado: m ? m.estado : t.estado, plan: t.plan, planNombre: plan.nombre, precio: m ? 0 : effectivePrice(t, P), caps: effectiveCaps(t, P),
    pagadoHasta: (m ? m.pagado_hasta : t.pagado_hasta) || null, pagos: (t.pagos_contados || 0) + unicosPagados, // v61.53.4: cuenta también el primer mes y los meses pagados aparte
    puedeSuscribirse: !m && t.estado !== 'suspendido' && t.estado !== 'suscrito',
    puedeCancelar: !m && t.estado === 'suscrito',
    enlace: !m && t.estado !== 'suscrito' && t.wompi_enlace_url && t.estado !== 'cancelado' ? t.wompi_enlace_url : '',
    // v2: forma de pago de la empresa y si esta sucursal la paga la casa matriz.
    formaPago: cob ? cob.cond.formaPago : null,
    pagadaPorMatriz: !!m, matriz: m ? (m.nombre || 'Casa matriz') : '',
    // v61.53.3: 1) se paga el primer mes al momento; 2) se activa el cobro automático de cada mes.
    primerMesPagado: !!base && vigente(t), paso: t.estado === 'suscrito' ? 0 : (base && vigente(t) ? 2 : 1),
  }
}

// ------------------------- revisión de suscripciones ------------------------
/** Lee en Wompi cuántos cobros lleva la suscripción del taller y renueva su licencia. */
export async function refreshTaller(env, t) {
  if (!t.wompi_enlace_id || !wompiConfigured(env)) return t
  let subs
  try { subs = await listSubscriptions(env, fx(env), t.wompi_enlace_id) } catch (e) {
    await event(env, t.id, 'error_wompi', String(e.message || e)); return t
  }
  const now = nowIso()
  if (!subs.length) { await env.DB.prepare('UPDATE talleres SET revisado = ? WHERE id = ?').bind(now, t.id).run(); return t }
  subs.sort((a, b) => Date.parse(b.fechaCreacion || b.fechaInicio || 0) - Date.parse(a.fechaCreacion || a.fechaInicio || 0))
  const s = subs[0]
  // Se cuentan los cobros de TODAS las suscripciones del enlace: si el cliente se suscribió
  // dos veces (p. ej. la página de Wompi se envió dos veces), ningún cobro queda sin registrar.
  const n = subs.reduce((acc, x) => acc + Math.max(0, Math.round(Number(x.pagosRealizados) || 0)), 0)
  const dobles = subs.filter(x => !/cancel|inactiv|desactiv/i.test(String(x.estadoDescripcion || x.estadoNombre || '')) && Number(x.estado) !== 0).length
  const inicio = s.fechaInicio || s.fechaCreacion || t.inicio_suscripcion || now
  const monto = Number(s.monto ?? t.wompi_monto) || 0
  const nuevos = n - (t.pagos_contados || 0)
  let estado = t.estado
  let alerta = t.alerta || ''
  // Si ya quedó UNA sola suscripción activa, el aviso de doble cobro se quita solo.
  if (/suscripciones en Wompi/.test(alerta) && dobles <= 1) {
    alerta = ''
    await event(env, t.id, 'alerta', 'Resuelto: ya queda una sola suscripción activa en Wompi.')
  }
  if (subs.length > 1 && dobles > 1 && !/suscripciones en Wompi/.test(alerta)) {
    alerta = `Este taller tiene ${subs.length} suscripciones en Wompi al mismo enlace (posible DOBLE COBRO). Cancele en Wompi las que sobran y deje una sola.`
    await event(env, t.id, 'alerta', alerta)
  }
  let hasta = t.pagado_hasta
  // El cliente CANCELÓ desde la página de Wompi (no desde la app): ya no queda ninguna
  // suscripción activa en el enlace. Pasa a «cancelado» y CONSERVA lo que ya pagó (no se
  // corta como cuando cancela desde la app). Wompi deja de cobrar solo.
  if (t.estado === 'suscrito' && subs.length && dobles === 0) {
    estado = 'cancelado'
    const hastaTxt = String(hasta || '').slice(0, 10) || '—'
    alerta = `El cliente CANCELÓ la suscripción desde la página de Wompi (${now.slice(0, 10)}). Conserva lo pagado hasta ${hastaTxt}; después la app se bloquea.`
    await event(env, t.id, 'cancelado', alerta)
  }
  if (t.estado === 'nuevo' || t.estado === 'manual') {
    // Primera vez que aparece la tarjeta afiliada: queda suscrito.
    estado = 'suscrito'
    await event(env, t.id, 'suscrito', `Se suscribió en Wompi (${s.nombreSuscriptor || s.alias || 'cliente'}). Monto $${monto.toFixed(2)}.`)
    if (n === 0) hasta = maxIso(hasta, new Date(Date.now() + FIRST_CHARGE_WAIT_DAYS * DAY).toISOString())
  }
  if (nuevos > 0) {
    for (let k = (t.pagos_contados || 0) + 1; k <= n; k++) {
      const __pg1 = await env.DB.prepare('INSERT INTO pagos (taller_id, monto, fuente, referencia, nota) VALUES (?, ?, ?, ?, ?)')
        .bind(t.id, monto, 'wompi', `${s.id || ''}#${k}` + (await txPendiente(env, t.id, k === n)), `Cobro mensual ${k} de la suscripción`).run()
      await reciboAuto(env, __pg1) // v61.53.4: recibo por correo
    }
    if (t.estado === 'cancelado') {
      alerta = `Wompi hizo ${nuevos} cobro(s) DESPUÉS de cancelar (${now.slice(0, 10)}). Revise en Wompi y reembolse si corresponde. Se dio el tiempo pagado.`
      await event(env, t.id, 'alerta', alerta)
    } else await event(env, t.id, 'pago', `${nuevos} cobro(s) nuevo(s) de $${monto.toFixed(2)}. Total de cobros: ${n}.`)
    // v61.53.3: con primer mes cobrado aparte, los meses cuentan desde la base: base + (cobros + pagos únicos).
    const b = await getBase(env, t.id)
    const meses = b ? addMonths(b.base, n + (b.unicos || 0)) : addMonths(inicio, n)
    hasta = maxIso(hasta, new Date(Date.parse(meses) + MARGIN_DAYS * DAY).toISOString())
  }
  await env.DB.prepare(`UPDATE talleres SET estado = ?, pagos_contados = ?, inicio_suscripcion = ?, wompi_suscripcion_id = ?, wompi_estado = ?,
      pagado_hasta = ?, alerta = ?, revisado = ? WHERE id = ?`)
    .bind(estado, Math.max(n, t.pagos_contados || 0), inicio, String(s.id || ''), Number.isFinite(Number(s.estado)) ? Number(s.estado) : null, hasta || null, alerta, now, t.id).run()
  if (estado !== t.estado || nuevos > 0 || (hasta || null) !== (t.pagado_hasta || null)) await avisarNube(env, t.id) // v61.53.4
  return getTaller(env, t.id)
}

export async function refreshAll(env) {
  const { results } = await env.DB.prepare("SELECT * FROM talleres WHERE wompi_enlace_id <> '' AND estado IN ('nuevo','manual','suscrito','cancelado')").all()
  for (const t of results || []) await refreshTaller(env, t)
  return (results || []).length
}

// ------------------------------ API de la app ------------------------------
async function appAuth(env, req) {
  const h = req.headers.get('authorization') || ''
  const m = h.match(/^Bearer\s+([\w-]{8,80}):([\w-]{20,200})$/)
  if (!m) return null
  const t = await getTaller(env, m[1])
  if (!t || !t.secret_hash || !safeEqual(t.secret_hash, await sha256Hex(m[2]))) return null
  return t
}

async function appRegister(env, req) {
  const b = await req.json().catch(() => ({}))
  const id = str(b.installId, 80), secret = str(b.secret, 200)
  if (!/^[\w-]{8,80}$/.test(id) || !/^[\w-]{20,200}$/.test(secret)) return err(400, 'Datos de registro inválidos.')
  // v61.53.4: un taller que el dueño borró definitivamente no vuelve a aparecer solo en el panel.
  const borrado = await env.DB.prepare('SELECT fecha FROM borrados WHERE install_id = ?').bind(id).first().catch(() => null)
  if (borrado) return err(410, 'Este taller fue eliminado del panel de licencias.')
  const hash = await sha256Hex(secret)
  const t = await getTaller(env, id)
  // v61.53.4: fin de la prueba (solo se usa para mostrarlo en el panel mientras no paga).
  { const h = Date.parse(str(b.licenciaHasta, 40)); if (Number.isFinite(h) && (!t || !t.secret_hash || t.secret_hash === hash)) await env.DB.prepare('INSERT INTO taller_prueba (taller_id, hasta) VALUES (?, ?) ON CONFLICT(taller_id) DO UPDATE SET hasta = excluded.hasta, actualizado = excluded.actualizado').bind(id, new Date(h).toISOString()).run().catch(() => {}) }
  const info = [str(b.nombre, 120), str(b.telefono, 40), str(b.email, 120), str(b.version, 30)]
  if (!t) {
    await env.DB.prepare('INSERT INTO talleres (id, nombre, telefono, email, version, plan, secret_hash, estado, visto) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(id, ...info, planFromEdition(b.edition), hash, 'nuevo', nowIso()).run()
    await event(env, id, 'registro', `Nueva instalación: ${info[0] || 'sin nombre'} (v${info[3]}).`)
  } else if (!t.secret_hash) {
    await env.DB.prepare('UPDATE talleres SET secret_hash = ?, nombre = COALESCE(NULLIF(?, \'\'), nombre), version = ?, visto = ? WHERE id = ?').bind(hash, info[0], info[3], nowIso(), id).run()
    await event(env, id, 'revinculado', 'La instalación se volvió a vincular.')
  } else if (!safeEqual(t.secret_hash, hash)) {
    return err(409, 'Esta instalación ya está vinculada con otra clave. Pida a Soporte que la vuelva a vincular.')
  }
  return appSync(env, await getTaller(env, id), b)
}

async function appSync(env, t, b = {}) {
  const info = { nombre: str(b.nombre, 120), telefono: str(b.telefono, 40), email: str(b.email, 120), version: str(b.version, 30) }
  if (b.sucursal) await guardarNombreSucursal(env, t.id, b.sucursal) // v2: nombre propio de la sucursal
  await env.DB.prepare(`UPDATE talleres SET nombre = COALESCE(NULLIF(?, ''), nombre), telefono = COALESCE(NULLIF(?, ''), telefono),
      email = COALESCE(NULLIF(?, ''), email), version = COALESCE(NULLIF(?, ''), version), visto = ? WHERE id = ?`)
    .bind(info.nombre, info.telefono, info.email, info.version, nowIso(), t.id).run()
  // Si lleva más de una hora sin revisar Wompi, se revisa ahora.
  if (t.wompi_enlace_id && (!t.revisado || Date.now() - Date.parse(t.revisado) > 3600e3)) t = await refreshTaller(env, t)
  await revisarUnicos(env, t.id).catch(() => {})
  t = await getTaller(env, t.id)
  const P = await plans(env)
  const cob = await cobertura(env, t.id)
  const lic = await licenseFor(env, t, P, cob)
  const emp = await empresaInfo(env, t)
  return json({ license: lic.token, suscripcion: publicSubscription(t, P, cob, await getBase(env, t.id), await unicosPagados(env, t.id)), planes: plansFor(t, P), pagosDisponibles: wompiConfigured(env),
    empresa: emp.empresa ? { id: emp.empresa.id, nombre: emp.empresa.nombre, formaPago: emp.empresa.formaPago, maxSucursales: emp.empresa.maxSucursales } : null,
    sucursal: emp.miSucursal })
}

/** Los 4 planes con el precio que pagaría ESTE taller (su precio propio solo vale para el plan que le asignó el dueño).
 *  v2: el Empresarial NO lleva precio (precio null + cotizar) salvo para el taller que ya lo tiene asignado. */
const verNum = v => String(v || '').split('.').map(n => parseInt(n, 10) || 0).reduce((a, n, i) => a + n * [1e6, 1e3, 1][i] || a, 0)
function plansFor(t, P) {
  // Versiones de la app anteriores a 61.48.4 no saben mostrar «precio a convenir» (verían $0.00):
  // a esas no se les manda el Empresarial, salvo al taller que ya lo tiene.
  const vieja = verNum(t.version) < verNum('61.48.4')
  return PLAN_KEYS.filter(k => !(vieja && k === 'empresarial' && t.plan !== 'empresarial')).map(k => {
    const x = { ...t, plan: k, precio: k === t.plan ? t.precio : null }
    const cotizar = k === 'empresarial' && t.plan !== 'empresarial'
    return { key: k, nombre: P[k].nombre, nivel: P[k].nivel, precio: cotizar ? null : effectivePrice(x, P), cotizar, caps: effectiveCaps(x, P), actual: k === t.plan }
  })
}

/** El taller eligió otro plan: el precio propio que tenía era del plan anterior, así que se quita. */
async function switchPlan(env, t, plan, origen) {
  if (!plan || plan === t.plan) return t
  if (!PLAN_KEYS.includes(plan)) throw Object.assign(new Error('Plan inválido.'), { status: 400 })
  const P = await plans(env)
  await env.DB.prepare('UPDATE talleres SET plan = ?, precio = NULL WHERE id = ?').bind(plan, t.id).run()
  await event(env, t.id, 'plan', `${origen}: cambió del plan ${P[t.plan].nombre} al ${P[plan].nombre}.`)
  return getTaller(env, t.id)
}

/** Origen público del servicio (para los avisos y la página de regreso de Wompi). */
const origenDe = req => { try { return new URL(req.url).origin } catch { return '' } }
const aleatorio = () => [...crypto.getRandomValues(new Uint8Array(18))].map(x => x.toString(16).padStart(2, '0')).join('')

/** Enlace de suscripción mensual (cobro automático) del taller, creado o reutilizado. */
async function enlaceRecurrente(env, t, P, monto) {
  const plan = P[t.plan] || P.basico
  const nombre = `Gestion Biker ${plan.nombre} - ${t.nombre || 'Taller'}`
  const descripcion = `Licencia mensual de Gestion Biker +503, plan ${plan.nombre}, para ${t.nombre || 'el taller'}. Se cobra automáticamente cada mes con la tarjeta registrada (el primer cobro automático es un mes después de suscribirse, cuando vence el mes ya pagado). Puede cancelar en cualquier momento desde la app (Configuración → Mi suscripción).`
  let url = t.wompi_enlace_url, id = t.wompi_enlace_id
  const reuse = id && t.estado === 'nuevo' && Math.abs((t.wompi_monto || 0) - monto) < 0.005
  if (!reuse) {
    if (id && (t.estado === 'nuevo' || t.estado === 'cancelado')) { try { await disableRecurringLink(env, fx(env), id) } catch {} }
    // Día de pago según la fecha de El Salvador (UTC-6): quien se suscribe de noche no queda con el día siguiente.
    const dia = Math.min(28, new Date(Date.now() - 6 * 3600_000).getUTCDate())
    const link = await createRecurringLink(env, fx(env), { nombre, monto, diaDePago: dia, descripcion })
    id = link.id; url = link.url
    await env.DB.prepare(`UPDATE talleres SET wompi_enlace_id = ?, wompi_enlace_url = ?, wompi_monto = ?, wompi_suscripcion_id = '', wompi_estado = NULL,
        pagos_contados = 0, inicio_suscripcion = NULL, estado = CASE WHEN estado = 'cancelado' THEN 'nuevo' ELSE estado END WHERE id = ?`)
      .bind(id, url, monto, t.id).run()
    await event(env, t.id, 'enlace', `Enlace de suscripción creado por $${monto.toFixed(2)} al mes.`)
  }
  return { url, monto }
}

/** Enlace de pago ÚNICO: «primer» (primer mes, cobra al momento) o «mes» (un mes atrasado). */
async function enlaceUnico(env, t, P, monto, tipo, origen, basePropuesta = null) {
  // Se reutiliza el último enlace sin pagar del mismo tipo y monto (menos de 2 días).
  const prev = await env.DB.prepare('SELECT * FROM enlaces_unicos WHERE taller_id = ? AND tipo = ? AND pagado_ref IS NULL ORDER BY creado DESC LIMIT 1').bind(t.id, tipo).first()
  if (prev && Math.abs(prev.monto - monto) < 0.005 && Date.now() - Date.parse(prev.creado) < 2 * DAY) {
    if (basePropuesta) await env.DB.prepare('UPDATE enlaces_unicos SET base_propuesta = ? WHERE enlace_id = ?').bind(basePropuesta, prev.enlace_id).run()
    return { url: prev.url, monto }
  }
  const plan = P[t.plan] || P.basico
  const token = aleatorio()
  const link = await createPaymentLink(env, fx(env), {
    referencia: `gb-${tipo}-${t.id}-${Date.now()}`.slice(0, 100), monto,
    nombre: `Gestion Biker ${plan.nombre} - ${tipo === 'primer' ? 'primer mes' : 'mes pendiente'} - ${t.nombre || 'Taller'}`,
    descripcion: tipo === 'primer'
      ? `Primer mes de la licencia de Gestion Biker +503, plan ${plan.nombre}. Después de pagar se abre la página para activar el cobro automático de los meses siguientes.`
      : `Mes pendiente de la licencia de Gestion Biker +503, plan ${plan.nombre} (el cobro automático no pudo hacerse).`,
    urlWebhook: origen + '/wompi/webhook', urlRedirect: origen + '/pago/listo?k=' + token,
  })
  await env.DB.prepare('INSERT INTO enlaces_unicos (enlace_id, taller_id, tipo, monto, url, token, base_propuesta) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(link.id, t.id, tipo, monto, link.url, token, basePropuesta).run()
  await event(env, t.id, 'enlace', `Enlace de pago único (${tipo === 'primer' ? 'primer mes' : 'mes pendiente'}) por $${monto.toFixed(2)}.`)
  return { url: link.url, monto }
}

/** Registra un pago único aprobado (una sola vez por transacción) y extiende la licencia. */
async function procesarPagoUnico(env, row, tx) {
  if (!row || row.pagado_ref || !tx) return false
  if (tx.monto && tx.monto + 0.01 < row.monto) {
    await event(env, row.taller_id, 'alerta', `Pago único con monto menor al esperado ($${tx.monto} de $${row.monto}). No se aplicó; revíselo en Wompi.`)
    return false
  }
  const ya = await env.DB.prepare("SELECT id FROM pagos WHERE referencia = ?").bind('unico:' + tx.id).first()
  const marca = await env.DB.prepare('UPDATE enlaces_unicos SET pagado_ref = ?, pagado_en = ? WHERE enlace_id = ? AND pagado_ref IS NULL').bind(tx.id, nowIso(), row.enlace_id).run()
  if (ya || (marca && marca.meta && marca.meta.changes === 0)) return false
  const t = await getTaller(env, row.taller_id)
  if (!t) return false
  const __pg2 = await env.DB.prepare('INSERT INTO pagos (taller_id, monto, fuente, referencia, nota) VALUES (?, ?, ?, ?, ?)')
    .bind(t.id, row.monto, 'wompi', 'unico:' + tx.id, row.tipo === 'primer' ? 'Primer mes (pago único)' : 'Mes pendiente (pago único)').run()
  await reciboAuto(env, __pg2) // v61.53.4: recibo por correo
  const ahora = Date.now()
  let hasta
  if (row.tipo === 'primer') {
    // Los meses cuentan desde el fin de la prueba (si todavía no terminó) o desde hoy: no se pierde la prueba.
    const bp = Date.parse(row.base_propuesta || '')
    const base = new Date(Number.isFinite(bp) && bp > ahora && bp < ahora + 70 * DAY ? bp : ahora).toISOString()
    await setBase(env, t.id, base, 1)
    hasta = maxIso(vigente(t) ? t.pagado_hasta : null, new Date(Date.parse(addMonths(base, 1)) + MARGIN_DAYS * DAY).toISOString())
    await env.DB.prepare("UPDATE talleres SET pagado_hasta = ?, alerta = '', estado = CASE WHEN estado = 'cancelado' THEN 'nuevo' ELSE estado END WHERE id = ?").bind(hasta, t.id).run()
    await event(env, t.id, 'pago', `Pagó el primer mes ($${row.monto.toFixed(2)}). Licencia hasta ${hasta.slice(0, 10)}. Falta activar el cobro automático.`)
  } else {
    let b = await getBase(env, t.id)
    if (!b) b = { base: t.inicio_suscripcion || nowIso(), unicos: 0 } // suscriptor de antes del cambio
    const unicos = (b.unicos || 0) + 1
    await setBase(env, t.id, b.base, unicos)
    hasta = maxIso(t.pagado_hasta, new Date(Date.parse(addMonths(b.base, (t.pagos_contados || 0) + unicos)) + MARGIN_DAYS * DAY).toISOString())
    await env.DB.prepare("UPDATE talleres SET pagado_hasta = ?, alerta = '' WHERE id = ?").bind(hasta, t.id).run()
    await event(env, t.id, 'pago', `Pagó un mes pendiente ($${row.monto.toFixed(2)}). Licencia hasta ${hasta.slice(0, 10)}.`)
  }
  await avisarNube(env, row.taller_id) // v61.53.4: la nube se desbloquea al momento
  return true
}

/** Revisa en Wompi los enlaces únicos sin pagar de los últimos 3 días (por si el aviso no llegó). */
async function revisarUnicos(env, tallerId = null) {
  if (!wompiConfigured(env)) return 0
  const desde = new Date(Date.now() - 3 * DAY).toISOString()
  const q = tallerId
    ? env.DB.prepare('SELECT * FROM enlaces_unicos WHERE taller_id = ? AND pagado_ref IS NULL AND creado > ? ORDER BY creado DESC LIMIT 2').bind(tallerId, desde)
    : env.DB.prepare('SELECT * FROM enlaces_unicos WHERE pagado_ref IS NULL AND creado > ? LIMIT 50').bind(desde)
  const { results } = await q.all()
  let n = 0
  for (const row of results || []) {
    try { if (await procesarPagoUnico(env, row, await approvedPayment(env, fx(env), row.enlace_id))) n++ } catch (e) { await event(env, row.taller_id, 'error_wompi', 'Revisar pago único: ' + (e.message || e)) }
  }
  return n
}

/** Página a la que vuelve el cliente después de pagar en Wompi. */
async function paginaPagoListo(env, req) {
  const k = String(new URL(req.url).searchParams.get('k') || '')
  const pagina = (titulo, texto, boton = '') => new Response(`<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Gestion Biker</title></head>
<body style="margin:0;font-family:system-ui,Arial,sans-serif;background:#0f172a;color:#0f172a;display:flex;min-height:100vh;align-items:center;justify-content:center;padding:16px">
<div style="background:#fff;border-radius:16px;max-width:440px;padding:28px;text-align:center"><h1 style="font-size:22px;margin:0 0 10px">${titulo}</h1><p style="color:#475569;line-height:1.5">${texto}</p>${boton}</div></body></html>`,
    { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } })
  if (!/^[a-f0-9]{36}$/.test(k)) return pagina('Enlace no válido', 'Vuelva a la app Gestion Biker y abra Configuración → Mi suscripción.')
  let row = await env.DB.prepare('SELECT * FROM enlaces_unicos WHERE token = ?').bind(k).first()
  if (!row) return pagina('Enlace no válido', 'Vuelva a la app Gestion Biker y abra Configuración → Mi suscripción.')
  if (!row.pagado_ref) {
    try { await procesarPagoUnico(env, row, await approvedPayment(env, fx(env), row.enlace_id)) } catch {}
    row = await env.DB.prepare('SELECT * FROM enlaces_unicos WHERE token = ?').bind(k).first()
  }
  if (!row.pagado_ref) return pagina('Todavía no vemos su pago', 'Si ya pagó, espere un minuto y recargue esta página. Si no, vuelva a la app Gestion Biker y toque de nuevo el botón de pago.')
  if (row.tipo !== 'primer') return pagina('¡Pago recibido! ✅', 'Su licencia ya quedó al día. Vuelva a la app Gestion Biker: se actualiza sola en unos segundos.')
  const t = await getTaller(env, row.taller_id)
  if (!t || t.estado === 'suscrito') return pagina('¡Pago recibido! ✅', 'Su mes ya quedó pagado. Vuelva a la app Gestion Biker.')
  try {
    const P = await plans(env)
    const r = await enlaceRecurrente(env, t, P, row.monto)
    return new Response(null, { status: 302, headers: { location: r.url, 'cache-control': 'no-store' } })
  } catch {
    return pagina('¡Primer mes pagado! ✅', 'Ahora active el cobro automático de los meses siguientes: vuelva a la app Gestion Biker, Configuración → Mi suscripción, y toque «Activar cobro mensual».')
  }
}

async function appSubscribe(env, t, req) {
  if (!wompiConfigured(env)) return err(503, 'Los pagos en línea todavía no están configurados. Contacte a Soporte.')
  if (t.estado === 'suspendido') return err(403, 'Su cuenta está suspendida. Contacte a Soporte.')
  const origen = origenDe(req)
  const P0 = await plans(env)
  if (t.estado === 'suscrito') {
    // SUSCRITO PERO VENCIDO (Wompi no pudo cobrar: tarjeta rechazada, vencida…). Wompi reintenta 3 veces el
    // mismo día y si no, espera al mes siguiente; v61.53.3: se paga ESE mes con un enlace único (la suscripción
    // sigue igual y el mes siguiente cobra solo un mes). Primero se pregunta a Wompi por si el cobro ya entró.
    if (!vigente(t)) { try { t = await refreshTaller(env, t) || t; t = await getTaller(env, t.id) || t } catch {} }
    if (!vigente(t)) {
      const monto = t.wompi_monto || effectivePrice(t, P0)
      try {
        const r = await enlaceUnico(env, t, P0, monto, 'mes', origen)
        await event(env, t.id, 'alerta', 'El taller está VENCIDO sin cobro de Wompi y abrió el pago del mes pendiente.')
        return json({ ...r, renovar: true, paso: 0 })
      } catch (e) { await event(env, t.id, 'error_wompi', String(e.message || e)); return err(502, 'No se pudo abrir el pago en Wompi en este momento. Intente de nuevo en unos minutos.') }
    }
    return err(409, 'Su suscripción está al día: Wompi cobra solo cada mes. Para cambiar de plan use «Cambiar de plan».')
  }
  const b = req ? await req.json().catch(() => ({})) : {}
  if (b.plan === 'empresarial' && t.plan !== 'empresarial') return err(403, COTIZAR_MSG)
  const cob = await cobertura(env, t.id)
  if (cob && cob.matriz) return err(409, `Esta sucursal está incluida en el pago de la casa matriz (${cob.matriz.nombre || 'casa matriz'}). No necesita suscribirse aparte.`)
  if (b.plan) { try { t = await switchPlan(env, t, String(b.plan), 'El taller, al suscribirse') } catch (e) { return err(e.status || 400, e.message) } }
  const P = await plans(env)
  const monto = effectivePrice(t, P)
  if (!(monto > 0)) return err(400, 'Su plan no tiene precio configurado. Contacte a Soporte.')
  try {
    // Paso 2: ya pagó (primer mes o tiempo vigente de antes) → activar el cobro automático.
    if ((await getBase(env, t.id)) && vigente(t)) return json({ ...(await enlaceRecurrente(env, t, P, monto)), paso: 2 })
    // Paso 1: el primer mes se cobra al momento. La app manda hasta cuándo va su prueba para no perderla.
    const fin = Date.parse(str(b.licenciaHasta, 40))
    const basePropuesta = Number.isFinite(fin) && fin > Date.now() ? new Date(fin).toISOString() : null
    return json({ ...(await enlaceUnico(env, t, P, monto, 'primer', origen, basePropuesta)), paso: 1 })
  } catch (e) {
    await event(env, t.id, 'error_wompi', String(e.message || e))
    return err(502, String(e.message || 'No se pudo abrir el pago en Wompi.'))
  }
}

/** Cambiar de plan con la suscripción activa: el enlace de Wompi pasa al monto del plan nuevo. */
async function appChangePlan(env, t, req) {
  const b = await req.json().catch(() => ({}))
  const plan = String(b.plan || '')
  if (!PLAN_KEYS.includes(plan)) return err(400, 'Plan inválido.')
  if (plan === t.plan) return err(409, 'Ya está en ese plan.')
  if (t.estado === 'suspendido') return err(403, 'Su cuenta está suspendida. Contacte a Soporte.')
  if (plan === 'empresarial') return err(403, COTIZAR_MSG)
  if (t.plan === 'empresarial' && (await empresaDe(env, t.id))) return err(409, 'Este taller es sucursal de una empresa. Para bajar de plan contacte a Soporte (sus datos no se pierden).')
  const before = t
  t = await switchPlan(env, t, plan, 'El taller desde la app')
  // Apps anteriores a 61.53.3 no saben abrir el enlace nuevo: con ellas se sigue cambiando el monto del enlace.
  if (before.estado === 'suscrito' && t.wompi_enlace_id && wompiConfigured(env) && verNum(t.version) < verNum('61.53.3')) {
    const P = await plans(env)
    const monto = effectivePrice(t, P)
    try {
      await updateRecurringLink(env, fx(env), t.wompi_enlace_id, { nombre: `Gestion Biker ${P[plan].nombre} - ${t.nombre || 'Taller'}`, monto })
      await env.DB.prepare('UPDATE talleres SET wompi_monto = ?, alerta = ? WHERE id = ?')
        .bind(monto, `Cambió al plan ${P[plan].nombre} ($${monto.toFixed(2)}/mes) desde una app vieja. Confirme en Wompi que el próximo cobro ya sale con ese monto.`, t.id).run()
    } catch (e) {
      await env.DB.prepare('UPDATE talleres SET plan = ?, precio = ? WHERE id = ?').bind(before.plan, before.precio, t.id).run()
      await event(env, t.id, 'error_wompi', 'No se pudo cambiar el monto en Wompi: ' + (e.message || e))
      return err(502, 'No se pudo cambiar el plan en Wompi en este momento. Intente más tarde.')
    }
    return appSync(env, await getTaller(env, t.id))
  }
  if (before.estado === 'suscrito' && t.wompi_enlace_id && wompiConfigured(env)) {
    // v61.53.3: Wompi no cambia el monto de una suscripción ya hecha: hay que desactivar el enlace viejo
    // (deja de cobrar) y suscribirse en uno nuevo con el monto del plan nuevo. Lo ya pagado se conserva:
    // los cobros nuevos cuentan desde el fin del tiempo pagado.
    const P = await plans(env)
    const monto = effectivePrice(t, P)
    try { await disableRecurringLink(env, fx(env), t.wompi_enlace_id) } catch (e) {
      await env.DB.prepare('UPDATE talleres SET plan = ?, precio = ? WHERE id = ?').bind(before.plan, before.precio, t.id).run()
      await event(env, t.id, 'error_wompi', 'No se pudo desactivar el enlace viejo en Wompi: ' + (e.message || e))
      return err(502, 'No se pudo cambiar el plan en Wompi en este momento. Intente más tarde.')
    }
    const base = vigente(t) ? t.pagado_hasta : nowIso()
    await setBase(env, t.id, base, 0)
    await env.DB.prepare("UPDATE talleres SET estado = 'nuevo', alerta = ? WHERE id = ?")
      .bind(`Cambió al plan ${P[plan].nombre} ($${monto.toFixed(2)}/mes). Se desactivó el cobro anterior; falta que se suscriba en el enlace nuevo.`, t.id).run()
    await event(env, t.id, 'plan', `Cambio de plan con suscripción: enlace viejo desactivado. Conserva lo pagado hasta ${String(t.pagado_hasta || '').slice(0, 10) || '—'}.`)
    let url = ''
    try { url = (await enlaceRecurrente(env, await getTaller(env, t.id), P, monto)).url } catch (e) { await event(env, t.id, 'error_wompi', String(e.message || e)) }
    const data = await (await appSync(env, await getTaller(env, t.id))).json()
    return json({ ...data, url, paso: 2 })
  }
  return appSync(env, await getTaller(env, t.id))
}

async function appCancel(env, t) {
  if (t.estado !== 'suscrito') return err(409, 'No tiene una suscripción activa.')
  if (t.wompi_enlace_id && wompiConfigured(env)) {
    try { await disableRecurringLink(env, fx(env), t.wompi_enlace_id) } catch (e) {
      await event(env, t.id, 'error_wompi', 'No se pudo desactivar en Wompi: ' + (e.message || e))
      return err(502, 'No se pudo cancelar en Wompi en este momento. Intente de nuevo en unos minutos.')
    }
  }
  const now = nowIso()
  // v61.53.3: con el mes pagado por adelantado, al cancelar se conserva lo ya pagado (antes se cortaba de inmediato).
  if (await getBase(env, t.id)) {
    await env.DB.prepare("UPDATE talleres SET estado = 'cancelado' WHERE id = ?").bind(t.id).run()
    await event(env, t.id, 'cancelado', `El taller canceló su suscripción desde la app. Conserva lo pagado hasta ${String(t.pagado_hasta || '').slice(0, 10) || '—'}.`)
  } else {
    await env.DB.prepare("UPDATE talleres SET estado = 'cancelado', pagado_hasta = ? WHERE id = ?").bind(now, t.id).run()
    await event(env, t.id, 'cancelado', 'El taller canceló su suscripción desde la app. Licencia cortada de inmediato.')
  }
  return appSync(env, await getTaller(env, t.id))
}

/**
 * Cambio hecho por SOPORTE dentro de la app del taller (nivel, cupos, días o pago).
 * Una sola fuente de verdad: se guarda aquí igual que si se hubiera hecho en el panel,
 * y queda en el historial como «Soporte (en la app)».
 */
async function appSupportChange(env, t, req) {
  const b = await req.json().catch(() => ({}))
  const P = await plans(env)
  const sets = [], vals = [], notes = []
  let plan = t.plan
  if (b.edition !== undefined) {
    plan = planFromEdition(b.edition)
    if (plan !== t.plan) { sets.push('plan = ?'); vals.push(plan); notes.push(`plan ${P[plan].nombre}`) }
  }
  if (b.caps && typeof b.caps === 'object') {
    // Cupos ABSOLUTOS que puso Soporte → usuarios EXTRA sobre los del plan.
    let cur = {}; try { cur = normalizeExtras(JSON.parse(t.extras || '{}')) } catch { cur = normalizeExtras({}) }
    const base = P[plan]
    const ex = { ...cur }
    for (const k of CAP_KEYS) if (b.caps[k] !== undefined && b.caps[k] !== null) ex[k] = Math.max(0, Math.round(Number(b.caps[k]) || 0) - base[k])
    const nx = normalizeExtras(ex)
    if (JSON.stringify(nx) !== JSON.stringify(cur)) { sets.push('extras = ?'); vals.push(JSON.stringify(nx)); notes.push('cupos ' + CAP_KEYS.map(k => `${k} ${base[k] + nx[k]}`).join(', ')) }
  }
  if (b.hasta !== undefined) {
    const h = b.hasta ? new Date(b.hasta) : null
    if (h && !Number.isNaN(h.getTime())) {
      sets.push('pagado_hasta = ?'); vals.push(h.toISOString()); notes.push(`licencia hasta ${h.toISOString().slice(0, 10)}`)
      if (t.estado === 'nuevo' || t.estado === 'cancelado') { sets.push("estado = 'manual'") }
    } else if (b.hasta === null && t.estado === 'manual') {
      sets.push("estado = 'nuevo'", 'pagado_hasta = NULL'); notes.push('sin vencimiento')
    }
  }
  if (b.pago && Number(b.pago.monto) > 0) {
    const __pg3 = await env.DB.prepare('INSERT INTO pagos (taller_id, monto, fuente, referencia, nota) VALUES (?, ?, ?, ?, ?)')
      .bind(t.id, Math.round(Number(b.pago.monto) * 100) / 100, 'manual', str(b.pago.referencia, 80), ('Soporte (en la app): ' + str(b.pago.nota, 250)).slice(0, 300)).run()
    await reciboAuto(env, __pg3) // v61.53.4: recibo por correo
    notes.push(`pago $${Number(b.pago.monto).toFixed(2)}`)
  }
  if (b.opciones && typeof b.opciones === 'object') {
    let cur = {}
    try { cur = JSON.parse((await env.DB.prepare('SELECT data FROM taller_opciones WHERE taller_id = ?').bind(t.id).first())?.data || '{}') } catch { cur = {} }
    const nx = { ...cur }
    for (const k of OPC_BOOL) if (typeof b.opciones[k] === 'boolean' && nx[k] !== b.opciones[k]) { nx[k] = b.opciones[k]; notes.push(`${k === 'asistente' ? 'asistente Biker' : 'PLUS de estados de WhatsApp'} ${b.opciones[k] ? 'activado' : 'desactivado'}`) }
    for (const k of OPC_NUM) {
      const v = b.opciones[k]
      if (v === undefined || v === null) continue
      const n = Math.max(0, Math.min(999, Math.round(Number(v) || 0)))
      if (nx[k] !== n) { nx[k] = n; notes.push(`${{ dispositivos: 'dispositivos por usuario', rolesExtra: 'tope de roles extra', rolesPropios: 'roles propios' }[k]} ${n}`) }
    }
    if (JSON.stringify(nx) !== JSON.stringify(cur)) await env.DB.prepare(`INSERT INTO taller_opciones (taller_id, data, actualizado) VALUES (?, ?, ?)
        ON CONFLICT(taller_id) DO UPDATE SET data = excluded.data, actualizado = excluded.actualizado`).bind(t.id, JSON.stringify(nx), nowIso()).run()
  }
  for (const e of Array.isArray(b.pagosEditados) ? b.pagosEditados.slice(0, 50) : []) {
    const ref = str(e && e.referencia, 80)
    if (!ref) continue
    const s2 = [], v2 = []
    if (e.monto !== undefined && Number(e.monto) >= 0) { s2.push('monto = ?'); v2.push(Math.round(Number(e.monto) * 100) / 100) }
    if (e.nota !== undefined) { s2.push('nota = ?'); v2.push(('Soporte (en la app): ' + str(e.nota, 250)).slice(0, 300)) }
    if (!s2.length) continue
    const r = await env.DB.prepare(`UPDATE pagos SET ${s2.join(', ')} WHERE taller_id = ? AND fuente = 'manual' AND referencia = ?`).bind(...v2, t.id, ref).run()
    if (r && r.meta && r.meta.changes) notes.push(`nota de pago ${ref} editada`)
  }
  for (const x of Array.isArray(b.pagosBorrados) ? b.pagosBorrados.slice(0, 50) : []) {
    const ref = str(x, 80)
    if (!ref) continue
    const r = await env.DB.prepare("DELETE FROM pagos WHERE taller_id = ? AND fuente = 'manual' AND referencia = ?").bind(t.id, ref).run()
    if (r && r.meta && r.meta.changes) notes.push(`nota de pago ${ref} eliminada`)
  }
  if (sets.length) await env.DB.prepare(`UPDATE talleres SET ${sets.join(', ')} WHERE id = ?`).bind(...vals, t.id).run()
  if (notes.length) await event(env, t.id, 'soporte_app', 'Soporte (en la app): ' + notes.join(', ') + '.')
  return appSync(env, await getTaller(env, t.id))
}

// ------------------------------ panel del dueño ------------------------------
const COOKIE = 'gb_panel'
function cookieOf(req, name) {
  const m = (req.headers.get('cookie') || '').match(new RegExp('(?:^|;\\s*)' + name + '=([^;]+)'))
  return m ? decodeURIComponent(m[1]) : ''
}
const loginFails = new Map()

async function adminLogin(env, req) {
  if (!env.ADMIN_PASSWORD) return err(503, 'Falta configurar ADMIN_PASSWORD.')
  const ip = req.headers.get('cf-connecting-ip') || 'x'
  const f = loginFails.get(ip)
  if (f && f.n >= 8 && Date.now() - f.t < 15 * 60e3) return err(429, 'Demasiados intentos. Espere 15 minutos.')
  const b = await req.json().catch(() => ({}))
  if (!safeEqual(String(b.password || ''), String(env.ADMIN_PASSWORD))) {
    loginFails.set(ip, { n: (f && Date.now() - f.t < 15 * 60e3 ? f.n : 0) + 1, t: Date.now() })
    await new Promise(r => setTimeout(r, 600))
    return err(401, 'Contraseña incorrecta.')
  }
  loginFails.delete(ip)
  const s = await makeSession(env)
  return json({ ok: true }, 200, { 'set-cookie': `${COOKIE}=${encodeURIComponent(s)}; Path=/admin; HttpOnly; Secure; SameSite=Strict; Max-Age=43200` })
}

function tallerOut(t, P) {
  let extras = {}
  try { extras = normalizeExtras(JSON.parse(t.extras || '{}')) } catch { extras = normalizeExtras({}) }
  return {
    id: t.id, nombre: t.nombre, telefono: t.telefono, email: t.email, version: t.version, plan: t.plan,
    precio: t.precio, costoExtras: t.costo_extras || 0, extras, precioEfectivo: effectivePrice(t, P), caps: effectiveCaps(t, P),
    estado: t.estado, pagadoHasta: t.pagado_hasta, pagos: (t.pagos_contados || 0) + Number(t.unicos_pagados || 0), enlace: t.wompi_enlace_url, wompiMonto: t.wompi_monto || 0,
    wompiEstado: t.wompi_estado, alerta: t.alerta || '', notas: t.notas || '', creado: t.creado, visto: t.visto, revisado: t.revisado,
    vinculado: !!t.secret_hash, papelera: t.papelera || null, pruebaHasta: t.prueba_hasta || null, pruebaForzada: t.prueba_forzada || null,
    opciones: (() => { try { return JSON.parse(t.opciones_data || '{}') } catch { return {} } })(), opcionesFecha: t.opciones_fecha || null,
  }
}

// Última versión publicada del escritorio (la misma que usa la actualización automática). Caché 10 min.
let ultimaVer = { v: '', at: 0 }
async function ultimaVersionPublicada() {
  if (ultimaVer.v && Date.now() - ultimaVer.at < 10 * 60_000) return ultimaVer.v
  try {
    const r = await fetch('https://api.github.com/repos/wonder190888/gestionbiker-releases/releases/latest', { headers: { 'User-Agent': 'GestionBiker-Licencias', Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(5000) })
    if (r.ok) { const j = await r.json(); const v = String(j.tag_name || '').replace(/^v/i, ''); if (v) ultimaVer = { v, at: Date.now() } }
  } catch {}
  return ultimaVer.v
}

async function adminState(env) {
  const P = await plans(env)
  const { results: ts } = await env.DB.prepare('SELECT t.*, o.data AS opciones_data, o.actualizado AS opciones_fecha, pp.borrado AS papelera, COALESCE(pf.hasta, tp.hasta) AS prueba_hasta, pf.hasta AS prueba_forzada, ((SELECT COUNT(*) FROM enlaces_unicos eu WHERE eu.taller_id = t.id AND eu.pagado_ref IS NOT NULL) + (SELECT COUNT(*) FROM pagos pm WHERE pm.taller_id = t.id AND pm.fuente = \'manual\')) AS unicos_pagados FROM talleres t LEFT JOIN taller_opciones o ON o.taller_id = t.id LEFT JOIN papelera pp ON pp.taller_id = t.id LEFT JOIN taller_prueba tp ON tp.taller_id = t.id LEFT JOIN prueba_forzada pf ON pf.taller_id = t.id ORDER BY t.creado DESC').all()
  const { results: ev } = await env.DB.prepare('SELECT e.*, t.nombre FROM eventos e LEFT JOIN talleres t ON t.id = e.taller_id ORDER BY e.id DESC LIMIT 80').all()
  const { results: pg } = await env.DB.prepare('SELECT p.*, t.nombre FROM pagos p LEFT JOIN talleres t ON t.id = p.taller_id ORDER BY p.id DESC LIMIT 200').all()
  return json({ planes: P, talleres: (ts || []).map(t => tallerOut(t, P)), eventos: ev || [], pagos: pg || [], wompi: wompiConfigured(env), ahora: nowIso(), ultimaVersion: await ultimaVersionPublicada(), ...(await adminEmpresas(env)) })
}

async function adminUpdateTaller(env, id, req) {
  const t = await getTaller(env, id)
  if (!t) return err(404, 'Taller no encontrado.')
  const b = await req.json().catch(() => ({}))
  const P = await plans(env)
  const sets = [], vals = [], notes = []
  if (b.plan !== undefined) { if (!PLAN_KEYS.includes(b.plan)) return err(400, 'Plan inválido.'); sets.push('plan = ?'); vals.push(b.plan); notes.push(`plan ${b.plan}`) }
  if (b.precio !== undefined) {
    const v = b.precio === null || b.precio === '' ? null : Math.round(Number(b.precio) * 100) / 100
    if (v !== null && !(v >= 0)) return err(400, 'Precio inválido.')
    sets.push('precio = ?'); vals.push(v); notes.push(v === null ? 'precio del plan' : `precio $${v}`)
  }
  if (b.extras !== undefined) { sets.push('extras = ?'); vals.push(JSON.stringify(normalizeExtras(b.extras))); notes.push('usuarios extra') }
  if (b.costoExtras !== undefined) { const v = Math.round(Number(b.costoExtras) * 100) / 100; if (!(v >= 0)) return err(400, 'Costo inválido.'); sets.push('costo_extras = ?'); vals.push(v); notes.push(`extras $${v}`) }
  if (b.notas !== undefined) { sets.push('notas = ?'); vals.push(str(b.notas, 2000)) }
  if (b.nombre !== undefined) { sets.push('nombre = ?'); vals.push(str(b.nombre, 120)) }
  if (b.limpiarAlerta) { sets.push("alerta = ''") }
  if (b.revincular) { sets.push("secret_hash = ''"); notes.push('permitir volver a vincular') }
  if (b.estado !== undefined) {
    if (!['nuevo', 'manual', 'suspendido'].includes(b.estado)) return err(400, 'Estado inválido.')
    if (t.estado === 'suscrito' && b.estado !== 'suspendido') return err(409, 'El taller tiene una suscripción activa en Wompi: cancélela primero.')
    if (t.estado === 'suscrito' && b.estado === 'suspendido' && t.wompi_enlace_id && wompiConfigured(env)) {
      // Suspender también detiene los cobros.
      try { await disableRecurringLink(env, fx(env), t.wompi_enlace_id) } catch (e) { return err(502, 'No se pudo detener el cobro en Wompi: ' + (e.message || e)) }
    }
    sets.push('estado = ?'); vals.push(b.estado); notes.push(`estado ${b.estado}`)
  }
  let hasta = t.pagado_hasta
  if (b.pagadoHasta !== undefined) { hasta = b.pagadoHasta ? new Date(b.pagadoHasta + (String(b.pagadoHasta).length <= 10 ? 'T23:59:59Z' : '')).toISOString() : null; notes.push(`hasta ${hasta ? hasta.slice(0, 10) : '—'}`) }
  if (b.agregarDias) {
    const d = Math.round(Number(b.agregarDias))
    if (!(d > 0 && d <= 3660)) return err(400, 'Días inválidos.')
    const base = hasta && Date.parse(hasta) > Date.now() ? Date.parse(hasta) : Date.now()
    hasta = new Date(base + d * DAY).toISOString(); notes.push(`+${d} días`)
    if (t.estado === 'nuevo' && b.estado === undefined) { sets.push("estado = 'manual'") }
  }
  if (b.agregarMeses) {
    // v2: el cliente paga uno o VARIOS meses por adelantado (siempre mensual).
    const n = Math.round(Number(b.agregarMeses))
    if (!(n > 0 && n <= 36)) return err(400, 'Meses inválidos (1 a 36).')
    const base = hasta && Date.parse(hasta) > Date.now() ? hasta : nowIso()
    hasta = addMonths(base, n); notes.push(`+${n} mes(es) pagado(s)`)
    // v61.53.4: los meses pagados a mano cuentan como meses ya pagados (igual que el primer mes con enlace).
    // Así, si después se suscribe a Wompi, NO se le cobra otra vez el primer mes: va directo al cobro automático,
    // y los cobros de Wompi se suman al final de lo ya pagado.
    if (t.estado !== 'suscrito') {
      const bb = await getBase(env, id)
      if (bb && vigente(t)) await setBase(env, id, bb.base, (bb.unicos || 0) + n)
      else await setBase(env, id, base, n)
    }
    if (t.estado === 'nuevo' && b.estado === undefined && !sets.includes("estado = 'manual'")) { sets.push("estado = 'manual'") }
  }
  if (hasta !== t.pagado_hasta) { sets.push('pagado_hasta = ?'); vals.push(hasta) }
  if (b.pagoManual && Number(b.pagoManual.monto) > 0) {
    const __pg4 = await env.DB.prepare('INSERT INTO pagos (taller_id, monto, fuente, referencia, nota) VALUES (?, ?, ?, ?, ?)')
      .bind(id, Math.round(Number(b.pagoManual.monto) * 100) / 100, 'manual', str(b.pagoManual.referencia, 80), str(b.pagoManual.nota, 300)).run()
    await reciboAuto(env, __pg4) // v61.53.4: recibo por correo
    notes.push(`pago manual $${Number(b.pagoManual.monto).toFixed(2)}`)
  }
  if (sets.length) await env.DB.prepare(`UPDATE talleres SET ${sets.join(', ')} WHERE id = ?`).bind(...vals, id).run()
  let warn = ''
  // Si cambió el precio y ya tiene enlace en Wompi, se actualiza el monto del enlace.
  const after = await getTaller(env, id)
  const nuevo = effectivePrice(after, P)
  // v61.49: un precio de $0 (sucursal que paga la casa matriz) NUNCA se manda a Wompi: el enlace conserva su monto.
  if (after.wompi_enlace_id && ['nuevo', 'suscrito'].includes(after.estado) && !(nuevo > 0) && (after.wompi_monto || 0) > 0) {
    warn = `Este taller quedó en $0 pero tiene un cobro en Wompi de $${Number(after.wompi_monto).toFixed(2)}. Si ya no debe pagar, toque «Cancelar su suscripción»; si sí debe pagar, póngale su precio.`
  }
  if (nuevo > 0 && after.wompi_enlace_id && ['nuevo', 'suscrito'].includes(after.estado) && Math.abs((after.wompi_monto || 0) - nuevo) >= 0.005 && wompiConfigured(env)) {
    try {
      const plan = P[after.plan] || P.basico
      await updateRecurringLink(env, fx(env), after.wompi_enlace_id, { nombre: `Gestion Biker ${plan.nombre} - ${after.nombre || 'Taller'}`, monto: nuevo })
      await env.DB.prepare('UPDATE talleres SET wompi_monto = ? WHERE id = ?').bind(nuevo, id).run()
      notes.push(`Wompi actualizado a $${nuevo.toFixed(2)}`)
      if (after.estado === 'suscrito') warn = 'El monto se cambió en Wompi. Confirme en el panel de Wompi que el próximo cobro de este cliente ya sale con el monto nuevo.'
    } catch (e) { warn = 'No se pudo cambiar el monto en Wompi: ' + (e.message || e) }
  }
  if (notes.length) await event(env, id, 'panel', 'Cambio desde el panel: ' + notes.join(', ') + '.')
  return json({ ok: true, aviso: warn, taller: tallerOut(await getTallerPanel(env, id), P) })
}

/**
 * v2: TALLER DUPLICADO (p. ej. la app se volvió a registrar con otra identidad después de
 * restaurar un respaldo o reinstalar). Se pasa TODO lo del duplicado al taller que sigue en uso
 * —cobros, historial, días pagados, suscripción de Wompi y su lugar en la empresa— y luego se
 * borra el duplicado. No se pierde ningún dato.
 */
async function adminMergeTaller(env, fromId, req) {
  const b = await req.json().catch(() => ({}))
  const toId = str(b.destino, 80)
  if (!toId || toId === fromId) return err(400, 'Elija el taller que sigue en uso.')
  const a = await getTaller(env, fromId), d = await getTaller(env, toId)
  if (!a || !d) return err(404, 'Taller no encontrado.')
  if (a.wompi_enlace_id && d.wompi_enlace_id && a.estado === 'suscrito' && d.estado === 'suscrito') return err(409, 'Los dos tienen una suscripción activa en Wompi: cancele primero la que sobra.')
  const sets = [], vals = []
  const hasta = maxIso(a.pagado_hasta, d.pagado_hasta)
  if (hasta !== d.pagado_hasta) { sets.push('pagado_hasta = ?'); vals.push(hasta) }
  if (a.wompi_enlace_id && (!d.wompi_enlace_id || (a.estado === 'suscrito' && d.estado !== 'suscrito'))) {
    // La suscripción de Wompi pasa al taller en uso (sigue cobrando igual, sin que el cliente haga nada).
    for (const k of ['wompi_enlace_id', 'wompi_enlace_url', 'wompi_monto', 'wompi_suscripcion_id', 'wompi_estado', 'pagos_contados', 'inicio_suscripcion', 'estado']) { sets.push(k + ' = ?'); vals.push(a[k]) }
  } else if (['manual', 'suscrito'].includes(a.estado) && d.estado === 'nuevo') { sets.push('estado = ?'); vals.push('manual') }
  if (a.notas) { sets.push('notas = ?'); vals.push(str([d.notas, a.notas].filter(Boolean).join('\n'), 2000)) }
  if (a.alerta && !d.alerta) { sets.push('alerta = ?'); vals.push(a.alerta) }
  if (sets.length) await env.DB.prepare(`UPDATE talleres SET ${sets.join(', ')} WHERE id = ?`).bind(...vals, toId).run()
  await env.DB.prepare('UPDATE pagos SET taller_id = ? WHERE taller_id = ?').bind(toId, fromId).run()
  await env.DB.prepare('UPDATE eventos SET taller_id = ? WHERE taller_id = ?').bind(toId, fromId).run()
  // Empresa: si el duplicado era sucursal y el que sigue no, ocupa su lugar (mismo código y nombre).
  const sa = await env.DB.prepare('SELECT * FROM sucursales WHERE taller_id = ?').bind(fromId).first()
  const sd = await env.DB.prepare('SELECT * FROM sucursales WHERE taller_id = ?').bind(toId).first()
  if (sa && !sd) {
    await env.DB.prepare('UPDATE sucursales SET taller_id = ? WHERE taller_id = ?').bind(toId, fromId).run()
    const da = await env.DB.prepare('SELECT * FROM sucursal_datos WHERE taller_id = ?').bind(fromId).first()
    const dd = await env.DB.prepare('SELECT * FROM sucursal_datos WHERE taller_id = ?').bind(toId).first()
    if (da) await env.DB.prepare(`INSERT INTO sucursal_datos (taller_id, nombre, codigo, direccion, telefono) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(taller_id) DO UPDATE SET codigo = excluded.codigo, nombre = CASE WHEN sucursal_datos.nombre = '' THEN excluded.nombre ELSE sucursal_datos.nombre END`)
      .bind(toId, (dd && dd.nombre) || da.nombre, da.codigo, da.direccion, da.telefono).run()
  } else if (sa) await env.DB.prepare('DELETE FROM sucursales WHERE taller_id = ?').bind(fromId).run()
  await env.DB.prepare('UPDATE empresas SET matriz_id = ? WHERE matriz_id = ?').bind(toId, fromId).run()
  await env.DB.prepare('UPDATE sync_registros SET origen = ? WHERE origen = ?').bind(toId, fromId).run()
  await env.DB.prepare('UPDATE solicitudes SET taller_id = ? WHERE taller_id = ?').bind(toId, fromId).run()
  await env.DB.prepare('DELETE FROM sucursal_datos WHERE taller_id = ?').bind(fromId).run()
  if (!(await env.DB.prepare('SELECT 1 FROM taller_opciones WHERE taller_id = ?').bind(toId).first())) await env.DB.prepare('UPDATE taller_opciones SET taller_id = ? WHERE taller_id = ?').bind(toId, fromId).run()
  await env.DB.prepare('DELETE FROM taller_opciones WHERE taller_id = ?').bind(fromId).run()
  await env.DB.prepare('DELETE FROM talleres WHERE id = ?').bind(fromId).run()
  await event(env, toId, 'panel', `Panel: se unió el taller duplicado «${a.nombre || fromId}» (${fromId}, plan ${a.plan}) en este. Se pasaron sus cobros, historial y días pagados; se conserva el plan ${d.plan}.`)
  return json({ ok: true })
}

export const DIAS_PAPELERA = 30
/** Panel: manda un taller a la PAPELERA (se puede restaurar; se borra solo a los 30 días). Nunca uno con suscripción activa o con cobros. */
async function adminDeleteTaller(env, id) {
  const t = await getTaller(env, id)
  if (!t) return err(404, 'Taller no encontrado.')
  if (t.estado === 'suscrito') return err(409, 'Tiene una suscripción activa en Wompi: primero toque «Cancelar su suscripción».')
  const np = await env.DB.prepare('SELECT COUNT(*) AS n FROM pagos WHERE taller_id = ?').bind(id).first()
  if (np && np.n > 0) return err(409, `Tiene ${np.n} cobro(s) registrado(s). Si es un duplicado, use «Unir» para pasar sus cobros al taller correcto.`)
  await env.DB.prepare('INSERT INTO papelera (taller_id, borrado) VALUES (?, ?) ON CONFLICT(taller_id) DO UPDATE SET borrado = excluded.borrado').bind(id, nowIso()).run()
  await event(env, id, 'panel', `Panel: «${t.nombre || id}» se mandó a la papelera (se borra solo en ${DIAS_PAPELERA} días).`)
  return json({ ok: true, papelera: true })
}

// v61.52.5 — CÓDIGO DE SOPORTE: entrada de Soporte sin contraseña fija. Firmado con la misma
// llave Ed25519 de las licencias, para UN taller (iid), vence en 30 minutos y la app lo acepta
// una sola vez (guarda el número usado en su bitácora).
async function adminCodigoSoporte(env, id) {
  const t = await env.DB.prepare('SELECT id FROM talleres WHERE id = ?').bind(id).first()
  if (!t) return err(404, 'Taller no encontrado.')
  const vence = new Date(Date.now() + 30 * 60 * 1000).toISOString()
  const n = [...crypto.getRandomValues(new Uint8Array(12))].map(b => b.toString(16).padStart(2, '0')).join('')
  const codigo = await signLicense(env, { v: 'sop1', iid: id, exp: vence, n })
  return json({ ok: true, codigo, vence })
}

/** v61.53.4 — Panel: borrar YA de la papelera (sin esperar los 30 días). Solo talleres que están en la papelera;
 *  nunca uno con suscripción activa (Wompi le seguiría cobrando). Los pagos registrados se conservan como historial. */
async function adminBorrarDefinitivo(env, ids) {
  const lista = [...new Set((Array.isArray(ids) ? ids : []).map(String).filter(x => /^[\w-]{8,80}$/.test(x)))].slice(0, 200)
  if (!lista.length) return err(400, 'No hay talleres seleccionados.')
  const borrados = [], saltados = []
  for (const id of lista) {
    const r = await env.DB.prepare('SELECT p.taller_id, t.nombre, t.estado FROM papelera p LEFT JOIN talleres t ON t.id = p.taller_id WHERE p.taller_id = ?').bind(id).first()
    if (!r) { saltados.push({ id, motivo: 'No está en la papelera.' }); continue }
    if (r.estado === 'suscrito') { saltados.push({ id, nombre: r.nombre, motivo: 'Tiene suscripción activa en Wompi: cancélela primero.' }); continue }
    if (!r.estado) { await env.DB.prepare('DELETE FROM papelera WHERE taller_id = ?').bind(id).run(); borrados.push(id); continue }
    await borrarTallerDeVerdad(env, id, r.nombre)
    await event(env, '', 'panel', `Panel: «${r.nombre || id}» se borró definitivamente desde la papelera.`).catch(() => {})
    borrados.push(id)
  }
  return json({ ok: true, borrados, saltados })
}

/** v61.53.4 — Panel: el dueño pone hasta cuándo va la PRUEBA de un taller (p. ej. 1 día para probar el cobro). */
async function adminPrueba(env, id, req) {
  const t = await getTaller(env, id)
  if (!t) return err(404, 'Taller no encontrado.')
  const b = await req.json().catch(() => ({}))
  if (b.quitar) { await env.DB.prepare('DELETE FROM prueba_forzada WHERE taller_id = ?').bind(id).run(); await event(env, id, 'panel', 'Panel: se quitó el fin de prueba puesto a mano.'); return json({ ok: true }) }
  let hasta = NaN
  if (b.dias !== undefined && b.dias !== null && b.dias !== '') { const d = Number(b.dias); if (Number.isFinite(d) && d >= 0 && d <= 366) hasta = Date.now() + d * DAY }
  else hasta = Date.parse(str(b.hasta, 40))
  if (!Number.isFinite(hasta) || hasta > Date.now() + 366 * DAY) return err(400, 'Fecha o días no válidos (de 0 a 366 días).')
  const iso = new Date(hasta).toISOString()
  await env.DB.prepare('INSERT INTO prueba_forzada (taller_id, hasta) VALUES (?, ?) ON CONFLICT(taller_id) DO UPDATE SET hasta = excluded.hasta, puesto = excluded.puesto').bind(id, iso).run()
  await event(env, id, 'panel', `Panel: la prueba termina el ${iso.slice(0, 16).replace('T', ' ')} (UTC). La app lo aplica al conectarse.`)
  return json({ ok: true, hasta: iso })
}

async function adminRestaurarTaller(env, id) {
  await env.DB.prepare('DELETE FROM papelera WHERE taller_id = ?').bind(id).run()
  await event(env, id, 'panel', 'Panel: se sacó de la papelera.')
  return json({ ok: true })
}

// v61.53 — Una sola vez: vuelve a poner en la papelera los talleres que salieron SOLOS de ella
// (la regla vieja los sacaba cuando su app se reconectaba). Conserva la fecha original de borrado,
// así la cuenta de 30 días sigue donde iba. No toca los que el dueño restauró a mano.
async function devolverAPapelera(env) {
  const hecho = await env.DB.prepare('SELECT valor FROM config WHERE clave = ?').bind('migr_papelera_v6153').first()
  if (hecho) return
  const { results } = await env.DB.prepare("SELECT DISTINCT taller_id FROM eventos WHERE detalle LIKE '%salió de la papelera%'").all()
  for (const r of results || []) {
    const id = r.taller_id
    const ult = await env.DB.prepare("SELECT detalle FROM eventos WHERE taller_id = ? AND (detalle LIKE '%papelera%') ORDER BY id DESC LIMIT 1").bind(id).first()
    if (!ult || !String(ult.detalle).includes('salió de la papelera')) continue
    const t = await env.DB.prepare('SELECT id, nombre FROM talleres WHERE id = ?').bind(id).first()
    if (!t) continue
    const env1 = await env.DB.prepare("SELECT fecha FROM eventos WHERE taller_id = ? AND detalle LIKE '%se mandó a la papelera%' ORDER BY id DESC LIMIT 1").bind(id).first()
    const borrado = env1?.fecha || nowIso()
    await env.DB.prepare('INSERT INTO papelera (taller_id, borrado) VALUES (?, ?) ON CONFLICT(taller_id) DO NOTHING').bind(id, borrado).run()
    await event(env, id, 'panel', `«${t.nombre || id}» volvió a la papelera (había salido sola cuando su app se reconectó).`)
  }
  await env.DB.prepare('INSERT INTO config (clave, valor) VALUES (?, ?) ON CONFLICT(clave) DO NOTHING').bind('migr_papelera_v6153', nowIso()).run()
}

/** Borra de verdad los talleres que llevan 30 días en la papelera (menos los que tienen suscripción o pagos). */
export async function vaciarPapelera(env, ahora = Date.now()) {
  await devolverAPapelera(env).catch(() => {})
  const { results } = await env.DB.prepare('SELECT p.taller_id, p.borrado, t.visto, t.estado, t.nombre FROM papelera p LEFT JOIN talleres t ON t.id = p.taller_id').all().catch(() => ({ results: [] }))
  let n = 0
  for (const r of results || []) {
    if (!r.estado) { await env.DB.prepare('DELETE FROM papelera WHERE taller_id = ?').bind(r.taller_id).run(); continue }
    // v61.53: lo que el dueño manda a la papelera SE QUEDA ahí aunque la app se vuelva a conectar
    // (antes salía solo y el dueño veía «desaparecer» la papelera). Solo él lo restaura.
    if (ahora - Date.parse(r.borrado) < DIAS_PAPELERA * 86400000) continue
    const np = await env.DB.prepare('SELECT COUNT(*) AS n FROM pagos WHERE taller_id = ?').bind(r.taller_id).first()
    // Con suscripción o con pagos registrados NO se borra solo (protege el historial de cobros): sigue en la papelera para que el dueño decida.
    if (r.estado === 'suscrito' || (np && np.n > 0)) continue
    await borrarTallerDeVerdad(env, r.taller_id, r.nombre)
    n++
  }
  return n
}

/** v61.53.4 — Le avisa a la nube que revise ESTE taller ya (pagó, se suscribió o se borró). La nube no confía
 *  en el aviso: solo se sincroniza con este servicio. Si el taller es de escritorio, no pasa nada. */
async function avisarNube(env, id) {
  try {
    const nube = String(env.CLOUD_URL || 'https://app.gestionbiker.com').replace(/\/+$/, '')
    const f = env.__fetch || fetch
    await Promise.race([f(nube + '/api/licencia-aviso', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ iid: id }) }), new Promise(r => setTimeout(r, 4000))])
  } catch {}
}

async function borrarTallerDeVerdad(env, id, nombre) {
  const t = { nombre }
  const suc = await env.DB.prepare('SELECT * FROM sucursales WHERE taller_id = ?').bind(id).first()
  if (suc) {
    const emp = await env.DB.prepare('SELECT * FROM empresas WHERE id = ?').bind(suc.empresa_id).first()
    if (emp && emp.matriz_id === id) {
      const otra = await env.DB.prepare('SELECT taller_id FROM sucursales WHERE empresa_id = ? AND taller_id <> ? ORDER BY unido LIMIT 1').bind(emp.id, id).first()
      if (otra) {
        await env.DB.prepare('UPDATE empresas SET matriz_id = ? WHERE id = ?').bind(otra.taller_id, emp.id).run()
        await event(env, otra.taller_id, 'panel', `Panel: ahora es la casa matriz de la empresa (se eliminó «${t.nombre || id}»).`)
      } else {
        for (const q of ['DELETE FROM sync_registros WHERE empresa_id = ?', 'DELETE FROM invitaciones WHERE empresa_id = ?', 'DELETE FROM empresa_condiciones WHERE empresa_id = ?', 'DELETE FROM empresas WHERE id = ?'])
          await env.DB.prepare(q).bind(emp.id).run().catch(() => {})
      }
    }
    await env.DB.prepare('DELETE FROM sucursales WHERE taller_id = ?').bind(id).run()
  }
  for (const q of ['DELETE FROM sucursal_datos WHERE taller_id = ?', 'DELETE FROM solicitudes WHERE taller_id = ?', 'DELETE FROM taller_opciones WHERE taller_id = ?', 'DELETE FROM eventos WHERE taller_id = ?', 'DELETE FROM papelera WHERE taller_id = ?', 'DELETE FROM talleres WHERE id = ?'])
    await env.DB.prepare(q).bind(id).run()
  await env.DB.prepare('INSERT INTO borrados (install_id) VALUES (?) ON CONFLICT(install_id) DO NOTHING').bind(id).run().catch(() => {})
  // Aviso a la nube: si era un taller de la nube, revisa al momento y libera su dirección (la decisión la da el 410 de arriba).
  try {
    const nube = String(env.CLOUD_URL || 'https://app.gestionbiker.com').replace(/\/+$/, '')
    const f = env.__fetch || fetch
    await Promise.race([f(nube + '/api/licencia-aviso', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ iid: id }) }), new Promise(r => setTimeout(r, 4000))])
  } catch {}
}

async function adminCancel(env, id) {
  const t = await getTaller(env, id)
  if (!t) return err(404, 'Taller no encontrado.')
  return appCancel(env, t)
}

async function adminPlans(env, req) {
  const b = await req.json().catch(() => ({}))
  const P = normalizePlans(b.planes)
  await env.DB.prepare('INSERT INTO config (clave, valor) VALUES (?, ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor').bind('planes', JSON.stringify(P)).run()
  await event(env, '', 'panel', 'Se cambiaron los precios/topes de los planes.')
  return json({ ok: true, planes: P })
}

// --------------------------------- router ---------------------------------
async function handle(req, env, ctx) {
  // v2: «return await» para que los errores de las rutas (p. ej. límite de sucursales) lleguen como mensaje y no como caída.
  try { return await route(req, env, ctx) } catch (e) { return err((e && e.status) || 500, String((e && e.message) || e)) }
}

async function route(req, env, ctx) {
  const url = new URL(req.url)
  const p = url.pathname.replace(/\/+$/, '') || '/'
  const M = req.method
  try {
    if (p === '/' && M === 'GET') return new Response('Gestion Biker +503 · servicio de licencias', { headers: { 'content-type': 'text/plain; charset=utf-8' } })
    // Parte PÚBLICA de la firma (la lleva Gestion Biker para comprobar licencias).
    if (p === '/v1/public-key' && M === 'GET') return json({ publicKey: String(env.LICENSE_PUBLIC_KEY || '') })
    // App de los talleres
    if (p === '/v1/register' && M === 'POST') return appRegister(env, req)
    // v61.53 — Chat con soporte: visitantes de la página (sin taller)
    const mv = p.match(/^\/chat\/visitante\/(abrir|mensajes|enviar)$/)
    if (mv && M === 'POST') return rutaVisitante(env, req, mv[1], { json, err })
    if (p.startsWith('/v1/')) {
      const t = await appAuth(env, req)
      if (!t) return err(401, 'Instalación no vinculada.')
      if (p === '/v1/sync' && M === 'POST') return appSync(env, t, await req.json().catch(() => ({})))
      if (p === '/v1/subscribe' && M === 'POST') return appSubscribe(env, t, req)
      if (p === '/v1/change-plan' && M === 'POST') return appChangePlan(env, t, req)
      if (p === '/v1/cancel' && M === 'POST') return appCancel(env, t)
      if (p === '/v1/support-change' && M === 'POST') return appSupportChange(env, t, req)
      const mc = p.match(/^\/v1\/chat\/(mensajes|enviar)$/)
      if (mc && M === 'POST') return rutaTaller(env, t, req, mc[1], { json, err })
      // Empresas con sucursales (plan Empresarial)
      const helpers = { event, json, err }
      const me = p.match(/^\/v1\/empresa(?:\/(crear|codigo|unirse|sucursal))?$/)
      if (me && M === 'POST') return appEmpresa(env, t, me[1] || 'estado', req, helpers)
      if (p === '/v1/sync/push' && M === 'POST') return syncPush(env, t, req, helpers)
      if (p === '/v1/sync/pull' && M === 'POST') return syncPull(env, t, req, helpers)
      return err(404, 'No encontrado.')
    }
    // Wompi
    if (p === '/wompi/webhook' && M === 'POST') {
      const raw = await req.text()
      const ok = await validWebhook(env, raw, req.headers.get('wompi_hash') || req.headers.get('wompi-hash'))
      if (!ok) { await event(env, '', 'webhook_invalido', 'Llegó un aviso con firma inválida (ignorado).'); return err(401, 'firma inválida') }
      // v61.53.3: si el aviso es de un enlace de pago único (primer mes / mes pendiente), se confirma en Wompi y se aplica.
      let unico = null
      try { const d = JSON.parse(raw); const id = d && d.EnlacePago && d.EnlacePago.Id; if (id !== undefined && id !== null) unico = await env.DB.prepare('SELECT * FROM enlaces_unicos WHERE enlace_id = ?').bind(String(id)).first() } catch {}
      // v61.53.4: aviso de un cobro automático → se guarda su número de transacción para ponerlo en el recibo.
      if (!unico) { try { const d = JSON.parse(raw); const tx = d && (d.IdTransaccion || d.idTransaccion); const en = d && d.EnlacePago && d.EnlacePago.Id
        if (tx && en !== undefined && en !== null) { const tt = await env.DB.prepare('SELECT id FROM talleres WHERE wompi_enlace_id = ?').bind(String(en)).first()
          if (tt) await env.DB.prepare('INSERT INTO config (clave, valor) VALUES (?, ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor').bind('txpend:' + tt.id, String(tx).slice(0, 60)).run() } } catch {} }
      const job = (unico ? approvedPayment(env, fx(env), unico.enlace_id).then(tx => procesarPagoUnico(env, unico, tx)).catch(e => event(env, unico.taller_id, 'error_wompi', String(e.message || e))) : Promise.resolve())
        .then(() => refreshAll(env)).catch(() => {})
      if (ctx && ctx.waitUntil) ctx.waitUntil(job); else await job
      return json({ ok: true })
    }
    if (p === '/pago/listo' && M === 'GET') return paginaPagoListo(env, req)
    { const mr = p.match(/^\/recibo\/(\d{1,9})$/); if (mr && M === 'GET') return paginaRecibo(env, req, mr[1]) }
    { const ma = p.match(/^\/acuerdo\/(\d{1,9})$/); if (ma && M === 'GET') return paginaAcuerdo(env, req, ma[1]); if (ma && M === 'POST') return firmarAcuerdo(env, req, ma[1]) }
    // Panel
    if (p === '/admin' && M === 'GET') return new Response(PANEL_HTML, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer' } })
    if (p === '/admin/api/login' && M === 'POST') return adminLogin(env, req)
    if (p === '/admin/api/logout' && M === 'POST') return json({ ok: true }, 200, { 'set-cookie': `${COOKIE}=; Path=/admin; HttpOnly; Secure; SameSite=Strict; Max-Age=0` })
    if (p.startsWith('/admin/api/')) {
      if (!(await checkSession(env, cookieOf(req, COOKIE)))) return err(401, 'Inicie sesión.')
      if (req.headers.get('x-panel') !== '1') return err(403, 'Petición no permitida.')
      if (p === '/admin/api/chat' || p.startsWith('/admin/api/chat/')) return rutaPanel(env, req, p, M, { json, err })
      if (p === '/admin/api/estado' && M === 'GET') return adminState(env)
      if (p === '/admin/api/firma') return adminFirma(env, req, json, err)
      { const ma = p.match(/^\/admin\/api\/talleres\/([^/]+)\/acuerdo$/); if (ma) return adminAcuerdo(env, req, decodeURIComponent(ma[1]), json, err) }
      { const mr = p.match(/^\/admin\/api\/pagos\/(\d{1,9})\/recibo$/)
        if (mr && M === 'GET') { const pg = await env.DB.prepare('SELECT p.*, t.nombre AS taller, t.email, t.telefono, t.pagado_hasta FROM pagos p LEFT JOIN talleres t ON t.id = p.taller_id WHERE p.id = ?').bind(Number(mr[1])).first(); if (!pg) return err(404, 'No existe.'); return json({ url: await reciboUrl(env, pg.id), mensaje: await mensajeRecibo(env, pg), telefono: pg.telefono || '', email: pg.email || '' }) }
        if (mr && M === 'POST') { const b = await req.json().catch(() => ({})); const ok = await enviarReciboCorreo(env, Number(mr[1]), String(b.email || '')); return ok ? json({ ok: true }) : err(502, 'No se pudo enviar el correo (revise el correo del taller o el correo de la plataforma en la nube).') } }
      if (p === '/admin/api/planes' && M === 'PUT') return adminPlans(env, req)
      if (p === '/admin/api/revisar' && M === 'POST') { const n = await refreshAll(env); return json({ ok: true, revisados: n }) }
      if (p.startsWith('/admin/api/empresas') || p.startsWith('/admin/api/solicitudes')) return adminEmpresaAction(env, p.slice('/admin/api'.length), M, req, { event, json, err })
      const m = p.match(/^\/admin\/api\/talleres\/([\w-]{8,80})(\/cancelar|\/restaurar)?$/)
      if (m && M === 'PUT' && !m[2]) return adminUpdateTaller(env, m[1], req)
      if (m && M === 'POST' && m[2] === '/cancelar') return adminCancel(env, m[1])
      if (m && M === 'DELETE' && !m[2]) return adminDeleteTaller(env, m[1])
      if (m && M === 'POST' && m[2] === '/restaurar') return adminRestaurarTaller(env, m[1])
      { const mp = p.match(/^\/admin\/api\/talleres\/([\w-]{8,80})\/prueba$/); if (mp && M === 'POST') return adminPrueba(env, mp[1], req) }
      if (p === '/admin/api/papelera/borrar' && M === 'POST') { const b = await req.json().catch(() => ({})); return adminBorrarDefinitivo(env, b.ids) }
      const ms = p.match(/^\/admin\/api\/talleres\/([\w-]{8,80})\/soporte$/)
      if (ms && M === 'POST') return adminCodigoSoporte(env, ms[1])
      const mu = p.match(/^\/admin\/api\/talleres\/([\w-]{8,80})\/unir$/)
      if (mu && M === 'POST') return adminMergeTaller(env, mu[1], req)
      return err(404, 'No encontrado.')
    }
    return err(404, 'No encontrado.')
  } catch (e) {
    return err((e && e.status) || 500, String((e && e.message) || e))
  }
}

export default {
  fetch: handle,
  async scheduled(_event, env, ctx) { ctx.waitUntil(refreshAll(env).then(() => revisarUnicos(env)).then(() => vaciarPapelera(env)).catch(() => {})) },
}
