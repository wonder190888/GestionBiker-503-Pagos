// Cliente mínimo de la API de Wompi El Salvador (https://docs.wompi.sv).
// Autenticación: client_credentials en id.wompi.sv con App ID + API Secret (audience wompi_api).
// Las claves solo existen como secretos del Worker; nunca llegan a la PC de un taller.

const TOKEN_URL = 'https://id.wompi.sv/connect/token'
const API = 'https://api.wompi.sv'
let tokenCache = { value: '', exp: 0, app: '' }

// Gestion Biker espera 15 s en total: cada llamada a Wompi tiene su propio límite para que,
// si Wompi tarda, el taller vea QUÉ parte tardó en vez de «This operation was aborted».
async function conLimite(fetchImpl, url, init, ms, que) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), ms)
  const t0 = Date.now()
  try { return await fetchImpl(url, { ...init, signal: ctrl.signal }) }
  catch (e) {
    if (ctrl.signal.aborted) throw new Error(`Wompi no respondió a tiempo al ${que} (esperamos ${Math.round((Date.now() - t0) / 1000)} s). Intente de nuevo en unos minutos; si se repite, Wompi puede estar caído o el aplicativo bloqueado.`)
    throw new Error(`No se pudo conectar con Wompi al ${que}: ${String(e && e.message || e).slice(0, 120)}`)
  } finally { clearTimeout(timer) }
}

export function wompiConfigured(env) {
  return !!(String(env.WOMPI_APP_ID || '').trim() && String(env.WOMPI_API_SECRET || '').trim())
}

async function token(env, fetchImpl) {
  const app = String(env.WOMPI_APP_ID || '').trim()
  if (tokenCache.value && tokenCache.app === app && tokenCache.exp > Date.now() + 60e3) return tokenCache.value
  const body = new URLSearchParams({ grant_type: 'client_credentials', client_id: app, client_secret: String(env.WOMPI_API_SECRET || '').trim(), audience: 'wompi_api' })
  const r = await conLimite(fetchImpl, TOKEN_URL, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body }, 6000, 'pedir el permiso de acceso (token)')
  if (!r.ok) {
    // Motivo que da Wompi (no incluye las claves): invalid_client = App ID o secreto incorrectos;
    // unauthorized_client / invalid_scope = el aplicativo no tiene habilitada la API.
    let motivo = ''
    try { const e = await r.json(); motivo = [e.error, e.error_description].filter(Boolean).join(': ').slice(0, 160) } catch {}
    const pista = /invalid_client/.test(motivo) ? ' El App ID o el API Secret no coinciden con un aplicativo de Wompi.'
      : /unauthorized_client|invalid_scope|audience/.test(motivo) ? ' El aplicativo existe, pero no tiene habilitada la API (revise en el panel de Wompi que sea un aplicativo de integración por API).'
      : ' Revise el App ID y el API Secret.'
    throw new Error(`Wompi rechazó las credenciales (HTTP ${r.status}${motivo ? ', ' + motivo : ''}).${pista} (App ID usado: …${app.slice(-4)})`)
  }
  const j = await r.json()
  if (!j.access_token) throw new Error('Wompi no entregó el token de acceso.')
  tokenCache = { value: j.access_token, exp: Date.now() + (Number(j.expires_in) || 3600) * 1000, app }
  return j.access_token
}

async function call(env, fetchImpl, method, path, body) {
  const t = await token(env, fetchImpl)
  const r = await conLimite(fetchImpl, API + path, {
    method,
    headers: { authorization: 'Bearer ' + t, accept: 'application/json', ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  }, 7000, `${method === 'POST' ? 'crear' : method === 'PUT' ? 'actualizar' : 'consultar'} el enlace de pago`)
  const text = await r.text()
  let data = null
  try { data = text ? JSON.parse(text) : null } catch { data = text }
  if (!r.ok) {
    const msg = data && typeof data === 'object' ? (data.mensajes || data.message || data.title || JSON.stringify(data)) : String(text).slice(0, 200)
    throw new Error(`Wompi ${method} ${path} → HTTP ${r.status}: ${Array.isArray(msg) ? msg.join('; ') : msg}`)
  }
  return data
}

/** Crea el enlace de suscripción mensual de UN taller, con su monto. */
export async function createRecurringLink(env, fetchImpl, { nombre, monto, diaDePago, descripcion }) {
  const out = await call(env, fetchImpl, 'POST', '/EnlacePagoRecurrente', {
    nombre: String(nombre).slice(0, 200),
    monto: Math.round(Number(monto) * 100) / 100,
    diaDePago: Math.max(1, Math.min(28, Math.round(Number(diaDePago) || 1))),
    idAplicativo: String(env.WOMPI_APP_ID || '').trim(),
    descripcionProducto: String(descripcion || '').slice(0, 3000),
  })
  const id = out && (out.idEnlace ?? out.id)
  const url = out && (out.urlEnlace || out.urlEnlaceLargo || out.urlCortaSuscribirse || out.urlLargaSuscribirse)
  if (!id || !url) throw new Error('Wompi no devolvió el enlace de suscripción.')
  return { id: String(id), url: String(url) }
}

/** Cambia el monto/nombre de un enlace de suscripción existente. */
export async function updateRecurringLink(env, fetchImpl, id, { nombre, monto, diaDePago, descripcion }) {
  return call(env, fetchImpl, 'PUT', '/EnlacePagoRecurrente/' + encodeURIComponent(id), {
    nombre: String(nombre).slice(0, 200),
    monto: Math.round(Number(monto) * 100) / 100,
    ...(diaDePago ? { diaDePago: Math.max(1, Math.min(28, Math.round(Number(diaDePago)))) } : {}),
    idAplicativo: String(env.WOMPI_APP_ID || '').trim(),
    ...(descripcion ? { descripcionProducto: String(descripcion).slice(0, 3000) } : {}),
  })
}

/** Desactiva el enlace: Wompi deja de aceptar/cobrar esa suscripción. */
export async function disableRecurringLink(env, fetchImpl, id) {
  return call(env, fetchImpl, 'POST', '/EnlacePagoRecurrente/' + encodeURIComponent(id))
}

/** Suscripciones de un enlace (cada una trae pagosRealizados, estado, fechaInicio, monto…). */
export async function listSubscriptions(env, fetchImpl, id) {
  const data = await call(env, fetchImpl, 'GET', '/EnlacePagoRecurrente/' + encodeURIComponent(id) + '/suscripciones?PaginaActual=1&SuscripcionesPorPagina=50')
  const arr = Array.isArray(data) ? data : (data && (data.data || data.items || data.resultado || data.suscripciones)) || []
  return Array.isArray(arr) ? arr : []
}

/** El webhook trae el encabezado wompi_hash = HMAC-SHA256(cuerpo crudo, API Secret) en hexadecimal. */
export async function validWebhook(env, rawBody, header) {
  const secret = String(env.WOMPI_API_SECRET || '').trim()
  if (!secret || !header) return false
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(rawBody))
  const hex = [...new Uint8Array(sig)].map(x => x.toString(16).padStart(2, '0')).join('')
  return hex === String(header).trim().toLowerCase()
}

/** v61.53.3 — Enlace de pago ÚNICO (cobra en el momento): se usa para el primer mes y meses atrasados. */
export async function createPaymentLink(env, fetchImpl, { referencia, monto, nombre, descripcion, urlWebhook, urlRedirect }) {
  const out = await call(env, fetchImpl, 'POST', '/EnlacePago', {
    identificadorEnlaceComercio: String(referencia).slice(0, 100),
    monto: Math.round(Number(monto) * 100) / 100,
    nombreProducto: String(nombre).slice(0, 200),
    formaPago: { permitirTarjetaCreditoDebido: true, permitirPagoConPuntoAgricola: false, permitirPagoEnCuotasAgricola: false, permitirPagoEnBitcoin: false, permitePagoQuickPay: false },
    infoProducto: { descripcionProducto: String(descripcion || '').slice(0, 1000) },
    configuracion: { urlWebhook, ...(urlRedirect ? { urlRedirect } : {}), esMontoEditable: false, esCantidadEditable: false, cantidadPorDefecto: 1, notificarTransaccionCliente: true },
    limitesDeUso: { cantidadMaximaPagosExitosos: 1 },
  })
  const id = out && (out.idEnlace ?? out.id)
  const url = out && (out.urlEnlace || out.urlEnlaceLargo)
  if (!id || !url) throw new Error('Wompi no devolvió el enlace de pago.')
  return { id: String(id), url: String(url) }
}

/** Consulta un enlace único: devuelve la transacción APROBADA si la hay. */
export async function approvedPayment(env, fetchImpl, id) {
  const d = await call(env, fetchImpl, 'GET', '/EnlacePago/' + encodeURIComponent(id))
  const lista = [...(Array.isArray(d && d.transacciones) ? d.transacciones : []), ...(d && d.transaccionCompra ? [d.transaccionCompra] : [])]
  const ok = lista.find(x => x && (x.esAprobada === true || x.resultadoTransaccion === 0 || x.resultadoTransaccion === 'ExitosaAprobada') && x.idTransaccion)
  return ok ? { id: String(ok.idTransaccion), monto: Number(ok.montoOriginal ?? ok.monto) || 0, fecha: ok.fechaTransaccion || null } : null
}
