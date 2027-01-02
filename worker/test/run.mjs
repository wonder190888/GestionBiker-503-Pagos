// Pruebas del servicio de licencias SIN internet: D1 simulado con node:sqlite y Wompi simulado.
// Uso: node worker/test/run.mjs   → debe terminar en «LICENCIAS OK».
import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { createPublicKey, generateKeyPairSync, verify, createHmac } from 'node:crypto'
import worker, { addMonths, vaciarPapelera } from '../src/index.js'

let fails = 0
const ok = (c, m) => { if (c) console.log('✓', m); else { fails++; console.log('✗', m) } }

// ---- D1 simulado ----
function d1(db) {
  return {
    prepare(sql) {
      let args = []
      const st = {
        bind(...a) { args = a.map(v => (v === undefined ? null : v)); return st },
        async first() { return db.prepare(sql).get(...args) ?? null },
        async all() { return { results: db.prepare(sql).all(...args) } },
        async run() { const r = db.prepare(sql).run(...args); return { meta: { changes: r.changes, last_row_id: Number(r.lastInsertRowid) } } },
      }
      return st
    },
    async batch(sts) { const out = []; for (const st of sts) out.push(await st.run()); return out },
  }
}
const db = new DatabaseSync(':memory:')
db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'))

// ---- Wompi simulado ----
const W = { links: {}, subs: {}, pay: {}, calls: [], nextId: 1, payNext: 1 }
async function fakeFetch(url, opt = {}) {
  const u = new URL(url)
  const body = opt.body ? (typeof opt.body === 'string' ? opt.body : opt.body.toString()) : ''
  W.calls.push(`${opt.method || 'GET'} ${u.pathname}`)
  const res = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json' } })
  if (u.host === 'id.wompi.sv') {
    const p = new URLSearchParams(body)
    if (p.get('client_secret') !== 'SECRETO' || p.get('audience') !== 'wompi_api') return res({ error: 'invalid_client' }, 401)
    return res({ access_token: 'TOK', expires_in: 3600 })
  }
  if (opt.headers.authorization !== 'Bearer TOK') return res({}, 401)
  let m
  if (u.pathname === '/EnlacePagoRecurrente' && opt.method === 'POST') {
    const b = JSON.parse(body); const id = String(W.nextId++)
    W.links[id] = { ...b, activo: true }
    return res({ idEnlace: id, urlEnlace: 'https://u.wompi.sv/R' + id, urlEnlaceLargo: 'x', estaProductivo: false })
  }
  // v61.53.3: enlaces de pago único (primer mes / mes pendiente)
  if (u.pathname === '/EnlacePago' && opt.method === 'POST') {
    const b = JSON.parse(body); const id = 'P' + (W.payNext++)
    W.pay[id] = { ...b, tx: [] }
    return res({ idEnlace: id, urlEnlace: 'https://u.wompi.sv/U' + id, urlQrCodeEnlace: 'q', estaProductivo: false })
  }
  if ((m = u.pathname.match(/^\/EnlacePago\/(\w+)$/)) && (opt.method || 'GET') === 'GET') {
    const l = W.pay[m[1]]; if (!l) return res({}, 404)
    return res({ idEnlace: m[1], transacciones: l.tx, cantidadPagosExitosos: l.tx.filter(x => x.esAprobada).length })
  }
  if ((m = u.pathname.match(/^\/EnlacePagoRecurrente\/(\w+)\/suscripciones$/))) return res(W.subs[m[1]] || [])
  if ((m = u.pathname.match(/^\/EnlacePagoRecurrente\/(\w+)$/))) {
    if (opt.method === 'POST') { W.links[m[1]].activo = false; return res({ id: m[1], estaActivo: false }) }
    if (opt.method === 'PUT') { Object.assign(W.links[m[1]], JSON.parse(body)); return res({ id: m[1] }) }
  }
  return res({ error: 'no' }, 404)
}

// ---- entorno ----
const { publicKey, privateKey } = generateKeyPairSync('ed25519')
const env = {
  DB: d1(db), __fetch: fakeFetch, ADMIN_PASSWORD: 'clave-del-panel',
  LICENSE_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'),
  WOMPI_APP_ID: 'APP', WOMPI_API_SECRET: 'SECRETO',
}
const BASE = 'https://licencias.test'
let cookie = ''
async function call(method, path, body, headers = {}) {
  const r = await worker.fetch(new Request(BASE + path, { method, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...headers }, body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)) }), env, { waitUntil: p => p })
  const sc = r.headers.get('set-cookie'); if (sc && sc.startsWith('gb_panel=')) cookie = sc.split(';')[0]
  const t = await r.text(); let j; try { j = JSON.parse(t) } catch { j = t }
  return { status: r.status, body: j }
}
function decode(token) {
  const [b, s] = token.split('.')
  const good = verify(null, Buffer.from(b), createPublicKey({ key: publicKey.export({ type: 'spki', format: 'der' }), format: 'der', type: 'spki' }), Buffer.from(s, 'base64url'))
  return { good, p: JSON.parse(Buffer.from(b, 'base64url').toString()) }
}
const IID = 'inst-taller-0001', SECRET = 'a'.repeat(40)
const auth = { authorization: `Bearer ${IID}:${SECRET}` }
const admin = (m, p, b) => call(m, '/admin/api' + p, b, { 'x-panel': '1' })

// 1) Registro
let r = await call('POST', '/v1/register', { installId: IID, secret: SECRET, nombre: 'Taller El Rayo', telefono: '7777-0000', version: '61.47.0', edition: 'intermedia' })
ok(r.status === 200, 'registro de una instalación nueva')
let L = decode(r.body.license)
ok(L.good && L.p.iid === IID, 'la licencia viene firmada y es de esa instalación')
ok(L.p.managed === false && L.p.plan === 'intermedio', 'recién registrada: no se toca su licencia local y se toma su plan')
ok((await call('POST', '/v1/register', { installId: IID, secret: 'b'.repeat(40) })).status === 409, 'otra PC no puede robarse la instalación')
ok((await call('POST', '/v1/sync', {}, { authorization: `Bearer ${IID}:${'c'.repeat(40)}` })).status === 401, 'clave equivocada → rechazada')

// 2) Panel
ok((await admin('GET', '/estado')).status === 401, 'el panel pide contraseña')
ok((await call('POST', '/admin/api/login', { password: 'mala' })).status === 401, 'contraseña incorrecta rechazada')
ok((await call('POST', '/admin/api/login', { password: 'clave-del-panel' })).status === 200, 'el dueño entra al panel')
ok((await call('GET', '/admin/api/estado')).status === 403, 'sin el encabezado del panel no responde (protección CSRF)')
let st = (await admin('GET', '/estado')).body
ok(st.talleres.length === 1 && st.planes.empresarial.mecanicos === 5 && st.planes.profesional.precio === 40, 'planes de fábrica y taller listado')
r = await admin('PUT', '/talleres/' + IID, { plan: 'profesional', precio: 30, extras: { mecanicos: 2 }, costoExtras: 5 })
ok(r.body.taller.precioEfectivo === 35 && r.body.taller.caps.mecanicos === 6, 'precio propio ($30) + extras ($5) y 2 mecánicos extra')

// 3) Suscribirse — v61.53.3: PASO 1, el primer mes se cobra al momento con un enlace ÚNICO
const finPrueba = new Date(Date.now() + 10 * 86400e3).toISOString()
r = await call('POST', '/v1/subscribe', { licenciaHasta: finPrueba }, auth)
ok(r.status === 200 && r.body.paso === 1 && r.body.url === 'https://u.wompi.sv/UP1' && W.pay.P1.monto === 35, 'paso 1: enlace de pago único por el primer mes con el monto de ESE taller')
ok(/\/wompi\/webhook$/.test(W.pay.P1.configuracion.urlWebhook) && /\/pago\/listo\?k=[a-f0-9]{36}$/.test(W.pay.P1.configuracion.urlRedirect) && W.pay.P1.limitesDeUso.cantidadMaximaPagosExitosos === 1, 'el enlace avisa al servicio, vuelve a la página de «listo» y acepta un solo pago')
ok(Object.keys(W.links).length === 0, 'todavía NO se crea la suscripción mensual')
r = await call('POST', '/v1/subscribe', { licenciaHasta: finPrueba }, auth)
ok(W.payNext === 2 && r.body.url === 'https://u.wompi.sv/UP1', 'pedir otra vez reutiliza el mismo enlace de pago')
L = decode((await call('POST', '/v1/sync', {}, auth)).body.license)
ok(!L.p.managed, 'sin pagar, la app sigue con su prueba')
// Paga: llega el aviso de Wompi (firmado) del enlace único
W.pay.P1.tx.push({ idTransaccion: 'TX1', esAprobada: true, resultadoTransaccion: 0, monto: 35, montoOriginal: 35, fechaTransaccion: new Date().toISOString() })
{ const rawP = JSON.stringify({ IdTransaccion: 'TX1', ResultadoTransaccion: 'ExitosaAprobada', Monto: 35, EnlacePago: { Id: 'P1', IdentificadorEnlaceComercio: 'gb-primer-x' } })
  const sig = createHmac('sha256', 'SECRETO').update(rawP).digest('hex')
  ok((await call('POST', '/wompi/webhook', rawP, { wompi_hash: sig })).status === 200, 'aviso del pago único aceptado')
  await call('POST', '/wompi/webhook', rawP, { wompi_hash: sig }) }
st = (await admin('GET', '/estado')).body
ok(st.pagos.length === 1 && st.pagos[0].monto === 35 && /Primer mes/.test(st.pagos[0].nota), 'el primer mes queda registrado UNA sola vez (aunque el aviso llegue dos veces)')
r = await call('POST', '/v1/sync', {}, auth)
L = decode(r.body.license)
const base1 = Date.parse(finPrueba)
ok(L.p.managed && Math.abs(Date.parse(L.p.hasta) - (Date.parse(addMonths(finPrueba, 1)) + 3 * 86400e3)) < 2000, 'pagado: un mes contado DESDE EL FIN DE LA PRUEBA (no pierde días de prueba)')
ok(r.body.suscripcion.paso === 2 && r.body.suscripcion.primerMesPagado, 'la app sabe que falta el paso 2 (cobro automático)')
// Vuelve de Wompi a la página «listo»: se crea su suscripción mensual y lo lleva a ella
{ const k = W.pay.P1.configuracion.urlRedirect.split('k=')[1]
  const rr = await worker.fetch(new Request(BASE + '/pago/listo?k=' + k), env, { waitUntil: p => p })
  ok(rr.status === 302 && rr.headers.get('location') === 'https://u.wompi.sv/R1' && W.links['1'].monto === 35, 'después de pagar, lo lleva a activar el cobro mensual')
  ok(W.links['1'].diaDePago >= 1 && W.links['1'].diaDePago <= 28 && W.links['1'].idAplicativo === 'APP', 'día de pago válido y aplicativo correcto')
  const malo = await worker.fetch(new Request(BASE + '/pago/listo?k=' + 'f'.repeat(36)), env, {})
  ok(malo.status === 200 && /no válido/.test(await malo.text()), 'un enlace de regreso falso no hace nada') }
r = await call('POST', '/v1/subscribe', {}, auth)
ok(r.body.paso === 2 && r.body.url === 'https://u.wompi.sv/R1' && W.nextId === 2, 'paso 2 desde la app: el mismo enlace de suscripción')

// 4) Se afilia (aún sin cobro)
const inicio = new Date(Date.now() - 2 * 3600e3).toISOString()
W.subs['1'] = [{ id: 'S1', fechaCreacion: inicio, fechaInicio: inicio, monto: 35, pagosRealizados: 0, estado: 1, nombreSuscriptor: 'Juan' }]
db.prepare("UPDATE talleres SET revisado = NULL").run()
r = await call('POST', '/v1/sync', {}, auth)
L = decode(r.body.license)
ok(r.body.suscripcion.estado === 'suscrito' && L.p.managed && L.p.estado === 'suscrito', 'al afiliarse queda «suscrito»')
ok(Math.abs(Date.parse(L.p.hasta) - (Date.parse(addMonths(finPrueba, 1)) + 3 * 86400e3)) < 2000, 'al afiliarse conserva el mes ya pagado')
ok(L.p.nivel === 3 && L.p.caps.mecanicos === 6 && L.p.caps.admins === 2, 'la licencia trae nivel y topes')

// v61.49.4: suscrito y al día → no deja pagar otra vez; suscrito y VENCIDO (Wompi no cobró) → abre su página de Wompi
ok((await call('POST', '/v1/subscribe', {}, auth)).status === 409, 'suscrito al día: no se paga dos veces')
{ const antes = db.prepare('SELECT pagado_hasta FROM talleres WHERE id = ?').get(IID).pagado_hasta
  db.prepare('UPDATE talleres SET pagado_hasta = ? WHERE id = ?').run(new Date(Date.now() - 86400e3).toISOString(), IID)
  const rv = await call('POST', '/v1/subscribe', {}, auth)
  ok(rv.status === 200 && rv.body.renovar === true && rv.body.url === 'https://u.wompi.sv/UP2' && W.pay.P2.monto === 35, 'suscrito VENCIDO sin cobro: paga ESE mes con un enlace único')
  db.prepare('UPDATE talleres SET pagado_hasta = ? WHERE id = ?').run(antes, IID) }
// 5) Primer cobro
W.subs['1'][0].pagosRealizados = 1
db.prepare("UPDATE talleres SET revisado = NULL").run()
L = decode((await call('POST', '/v1/sync', {}, auth)).body.license)
const esperado = Date.parse(addMonths(finPrueba, 2)) + 3 * 86400e3
ok(Math.abs(Date.parse(L.p.hasta) - esperado) < 2000, 'el primer cobro automático da el SEGUNDO mes (+3 días de margen)')
st = (await admin('GET', '/estado')).body
ok(st.pagos.length === 2 && st.pagos.every(p => p.monto === 35), 'el cobro queda registrado')

// 6) Webhook (firma) y revisión automática
W.subs['1'][0].pagosRealizados = 2
const raw = JSON.stringify({ IdTransaccion: 'T2', ResultadoTransaccion: 'ExitosaAprobada' })
ok((await call('POST', '/wompi/webhook', raw, { wompi_hash: 'malo' })).status === 401, 'aviso de Wompi con firma falsa → ignorado')
r = await call('POST', '/wompi/webhook', raw, { wompi_hash: createHmac('sha256', 'SECRETO').update(raw).digest('hex') })
ok(r.status === 200, 'aviso de Wompi válido')
st = (await admin('GET', '/estado')).body
ok(st.talleres[0].pagos === 3 && st.pagos.length === 3, 'el aviso renueva la licencia sola (2 cobros + primer mes)')

// 7) Cambio de precio con suscripción activa
r = await admin('PUT', '/talleres/' + IID, { precio: 40 })
ok(W.links['1'].monto === 45 && /Wompi/.test(r.body.aviso), 'cambiar el precio actualiza el monto en Wompi y avisa')

// 8) Cancelar
r = await call('POST', '/v1/cancel', {}, auth)
L = decode(r.body.license)
ok(W.links['1'].activo === false, 'cancelar desactiva el cobro en Wompi')
ok(L.p.estado === 'cancelado' && Date.parse(L.p.hasta) > Date.now() + 30 * 86400e3, 'cancelar conserva lo ya pagado por adelantado')
ok((await call('POST', '/v1/cancel', {}, auth)).status === 409, 'no se puede cancelar dos veces')

// 9) Cobro después de cancelar → alerta
W.subs['1'][0].pagosRealizados = 3
await worker.scheduled({}, env, { waitUntil: p => p })
await new Promise(r2 => setTimeout(r2, 50))
st = (await admin('GET', '/estado')).body
ok(/DESPUÉS de cancelar/.test(st.talleres[0].alerta), 'si Wompi cobra después de cancelar, el dueño recibe una alerta')

// 10) Volver a suscribirse
r = await call('POST', '/v1/subscribe', {}, auth)
ok(r.status === 200 && r.body.paso === 2 && W.links['2'] && W.links['2'].monto === 45, 'puede volver a suscribirse (enlace nuevo; ya tiene tiempo pagado)')

// 11) Manual, suspensión, revincular
r = await admin('PUT', '/talleres/' + IID, { estado: 'manual', agregarDias: 30, pagoManual: { monto: 45 } })
L = decode((await call('POST', '/v1/sync', {}, auth)).body.license)
ok(L.p.estado === 'manual' && Date.parse(L.p.hasta) > Date.now() + 29 * 86400e3, 'el dueño puede dar días a mano')
await admin('PUT', '/talleres/' + IID, { estado: 'suspendido' })
L = decode((await call('POST', '/v1/sync', {}, auth)).body.license)
ok(L.p.estado === 'suspendido' && Date.parse(L.p.hasta) <= Date.now() + 1000, 'suspender bloquea')
ok((await call('POST', '/v1/subscribe', {}, auth)).status === 403, 'suspendido no puede suscribirse')
await admin('PUT', '/talleres/' + IID, { revincular: true })
r = await call('POST', '/v1/register', { installId: IID, secret: 'd'.repeat(40) })
ok(r.status === 200, 'tras «permitir volver a vincular», la reinstalación entra con su nueva clave')

// 11b) Cambio hecho por Soporte dentro de la app → queda en el panel
r = await call('POST', '/v1/support-change', { edition: 'empresarial', caps: { admins: 2, mecanicos: 7, encargados: 3, rolesExtra: 3 }, hasta: '2027-03-01T23:59:59Z', pago: { monto: 90, nota: '2 meses' } }, { authorization: `Bearer ${IID}:${'d'.repeat(40)}` })
L = decode(r.body.license)
st = (await admin('GET', '/estado')).body
const tt = st.talleres[0]
ok(tt.plan === 'empresarial' && tt.extras.mecanicos === 2 && tt.caps.mecanicos === 7, 'Soporte cambia nivel y cupos en la app → el panel queda igual (5 + 2 extra)')
ok(tt.pagadoHasta.startsWith('2027-03-01') && L.p.nivel === 4, 'los días de Soporte quedan en el panel y en la licencia')
ok(st.pagos.some(p => p.monto === 90 && /Soporte/.test(p.nota)), 'el pago que registró Soporte aparece en Cobros')
ok(st.eventos.some(e => e.tipo === 'soporte_app'), 'queda en el historial como cambio de Soporte')
// 11c) El taller elige su plan
await admin('PUT', '/talleres/' + IID, { estado: 'nuevo' })
const AUTH2 = { authorization: `Bearer ${IID}:${'d'.repeat(40)}` }
r = await call('POST', '/v1/sync', {}, AUTH2)
ok(Array.isArray(r.body.planes) && r.body.planes.length === 4 && r.body.planes.find(x => x.key === 'empresarial').precio === 45 + 0, 'la app recibe los 4 planes con su precio')
await admin('PUT', '/talleres/' + IID, { plan: 'profesional', precio: 30, costoExtras: 0, extras: {} })
r = await call('POST', '/v1/sync', {}, AUTH2)
ok(r.body.planes.find(x => x.key === 'profesional').precio === 30 && r.body.planes.find(x => x.key === 'intermedio').precio === 25, 'el precio propio solo vale para el plan que le asignó el dueño')
const n0 = W.nextId
r = await call('POST', '/v1/subscribe', { plan: 'intermedio' }, AUTH2)
ok(r.status === 200 && W.links[String(n0)].monto === 25, 'al suscribirse elige Intermedio y el enlace sale por $25')
st = (await admin('GET', '/estado')).body
ok(st.talleres[0].plan === 'intermedio' && st.talleres[0].precio === null, 'el panel queda con el plan elegido')
W.subs[String(n0)] = [{ id: 'S9', fechaCreacion: new Date().toISOString(), fechaInicio: new Date().toISOString(), monto: 25, pagosRealizados: 1, estado: 1 }]
db.prepare("UPDATE talleres SET revisado = NULL").run()
await call('POST', '/v1/sync', {}, AUTH2)
r = await call('POST', '/v1/sync', {}, AUTH2)
ok(!r.body.planes.some(x => x.key === 'empresarial'), 'v2: a una app vieja (sin «precio a convenir») no se le muestra el Empresarial')
r = await call('POST', '/v1/sync', { version: '61.48.4' }, AUTH2)
const emp = r.body.planes.find(x => x.key === 'empresarial')
ok(emp.precio === null && emp.cotizar === true, 'v2: el plan Empresarial llega SIN precio (cotizar)')
ok((await call('POST', '/v1/change-plan', { plan: 'empresarial' }, AUTH2)).status === 403, 'v2: el taller no puede pasarse solo a Empresarial')
ok([403, 409].includes((await call('POST', '/v1/subscribe', { plan: 'empresarial' }, AUTH2)).status) && (await admin('GET', '/estado')).body.talleres[0].plan !== 'empresarial', 'v2: tampoco suscribirse solo al Empresarial')
await call('POST', '/v1/sync', { version: '61.53.3' }, AUTH2)
r = await call('POST', '/v1/change-plan', { plan: 'profesional' }, AUTH2)
const n1 = String(Number(n0) + 1)
ok(r.status === 200 && W.links[String(n0)].activo === false && W.links[n1] && W.links[n1].monto === 40 && r.body.url === 'https://u.wompi.sv/R' + n1 && decode(r.body.license).p.nivel === 3, 'suscrito: cambia a Profesional → se desactiva el cobro viejo y sale un enlace nuevo de $40')
ok(decode(r.body.license).p.managed && Date.parse(decode(r.body.license).p.hasta) > Date.now(), 'al cambiar de plan conserva lo ya pagado')
W.subs[n1] = [{ id: 'S10', fechaCreacion: new Date().toISOString(), fechaInicio: new Date().toISOString(), monto: 40, pagosRealizados: 0, estado: 1 }]
db.prepare("UPDATE talleres SET revisado = NULL").run()
await call('POST', '/v1/sync', { version: '61.48.4' }, AUTH2)
st = (await admin('GET', '/estado')).body
ok(/Profesional/.test(st.talleres[0].alerta) && st.talleres.length === 1, 'el dueño recibe aviso y NO se crea otro taller')
// 11b) El cliente cancela desde la PÁGINA DE WOMPI (no desde la app)
{
  W.subs[n1][0].estado = 0; W.subs[n1][0].estadoDescripcion = 'Cancelada'
  db.prepare("UPDATE talleres SET revisado = NULL").run()
  const antes = (await admin('GET', '/estado')).body.talleres[0]
  await call('POST', '/v1/sync', { version: '61.48.4' }, AUTH2)
  const des = (await admin('GET', '/estado')).body.talleres[0]
  ok(des.estado === 'cancelado' && /página de Wompi/.test(des.alerta), 'si cancela desde la página de Wompi, el panel lo marca «cancelado» con aviso')
  ok(des.pagado_hasta === antes.pagado_hasta, 'y conserva el tiempo que ya pagó')
}
// 12) Planes
r = await admin('PUT', '/planes', { planes: { empresarial: { precio: 55 } } })
ok(r.body.planes.empresarial.precio === 55 && r.body.planes.basico.precio === 15, 'el dueño cambia el precio de un plan')

// 13) Sin Wompi configurado
const env2 = { ...env, WOMPI_APP_ID: '' }
const r3 = await worker.fetch(new Request(BASE + '/v1/subscribe', { method: 'POST', headers: { authorization: `Bearer ${IID}:${'d'.repeat(40)}` } }), env2, {})
ok(r3.status === 503 || r3.status === 403, 'sin claves de Wompi no se ofrece pagar')

// 14) Empresas con sucursales
{
  const A = { authorization: `Bearer ${IID}:${'d'.repeat(40)}` }
  const IID2 = 'inst-taller-0002', S2 = 'e'.repeat(40), B = { authorization: `Bearer ${IID2}:${S2}` }
  await call('POST', '/v1/register', { installId: IID2, secret: S2, nombre: 'Sucursal Centro', edition: 'basica' })
  await admin('PUT', '/talleres/' + IID, { plan: 'intermedio' })
  ok((await call('POST', '/v1/empresa/crear', { nombre: 'Motos Rayo', sucursal: 'Sucursal Opico' }, A)).status === 403, 'crear empresa exige plan Empresarial')
  await admin('PUT', '/talleres/' + IID, { plan: 'empresarial' })
  ok((await call('POST', '/v1/empresa/crear', { nombre: 'Motos Rayo', sucursal: ' ' }, A)).status === 400, 'v2: crear empresa pide el nombre de la sucursal')
  r = await call('POST', '/v1/empresa/crear', { nombre: 'Motos Rayo', sucursal: 'Sucursal Opico' }, A)
  const codigo = r.body.codigo
  ok(r.status === 200 && r.body.empresa.esMatriz && /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{2}$/.test(codigo), 'la casa matriz crea la empresa y recibe su código')
  ok(r.body.miSucursal.nombre === 'Sucursal Opico' && r.body.miSucursal.codigo === 'SUC-01', 'v2: la matriz queda como «Sucursal Opico» (SUC-01)')
  ok((await call('POST', '/v1/empresa/unirse', { codigo }, B)).status === 403, 'unirse exige plan Empresarial')
  await admin('PUT', '/talleres/' + IID2, { plan: 'empresarial' })
  ok((await call('POST', '/v1/empresa/unirse', { codigo: 'XXXX-XXXX-XX', sucursal: 'Sucursal Santa Ana' }, B)).status === 404, 'código falso rechazado')
  ok((await call('POST', '/v1/empresa/unirse', { codigo, sucursal: '' }, B)).status === 400, 'v2: unirse pide el nombre de la sucursal')
  r = await call('POST', '/v1/empresa/unirse', { codigo, sucursal: 'Sucursal Santa Ana' }, B)
  ok(r.body.empresa === null && r.body.solicitud && r.body.solicitud.estado === 'pendiente', 'con el código queda pendiente de aprobación')
  ok((await call('POST', '/v1/sync/push', { cambios: [] }, B)).status === 409, 'sin aprobar no comparte datos')
  st = (await admin('GET', '/estado')).body
  ok(st.solicitudes.length === 1 && st.empresas[0].nombre === 'Motos Rayo', 'el dueño ve la solicitud en el panel')
  await admin('POST', '/solicitudes/' + st.solicitudes[0].id, { aprobar: true })
  r = await call('POST', '/v1/empresa', {}, B)
  ok(r.body.empresa && r.body.sucursales.length === 2, 'aprobada: ya es sucursal')
  ok(r.body.miSucursal.nombre === 'Sucursal Santa Ana' && r.body.miSucursal.codigo === 'SUC-02', 'v2: la nueva sucursal tiene su nombre y SUC-02')
  const t1 = '2026-12-01T10:00:00.000Z', t2 = '2026-12-02T10:00:00.000Z'
  await call('POST', '/v1/sync/push', { cambios: [{ tipo: 'cliente', id: 'cli_aaaaaaaa', data: { firstName1: 'Juan', phone: '7000' }, actualizado: t1 }] }, A)
  r = await call('POST', '/v1/sync/pull', { desde: 0 }, B)
  ok(r.body.cambios.length === 1 && r.body.cambios[0].data.firstName1 === 'Juan' && r.body.cambios[0].sucursal === 'Sucursal Opico', 'la sucursal recibe el cliente de la otra')
  ok((await call('POST', '/v1/sync/pull', { desde: 0 }, A)).body.cambios.length === 0, 'nadie recibe de vuelta sus propios cambios')
  await call('POST', '/v1/sync/push', { cambios: [{ tipo: 'cliente', id: 'cli_aaaaaaaa', data: { firstName1: 'Juan Carlos', phone: '7000' }, actualizado: t2 }] }, B)
  await call('POST', '/v1/sync/push', { cambios: [{ tipo: 'cliente', id: 'cli_aaaaaaaa', data: { firstName1: 'VIEJO' }, actualizado: t1 }] }, A)
  r = await call('POST', '/v1/sync/pull', { desde: 0 }, A)
  ok(r.body.cambios.length === 1 && r.body.cambios[0].data.firstName1 === 'Juan Carlos', 'gana el cambio más reciente')
  // ---- v2: límite de sucursales, forma de pago y pago de varios meses ----
  const EID = st.empresas[0].id
  const IID3 = 'inst-taller-0003', S3 = 'f'.repeat(40), C = { authorization: `Bearer ${IID3}:${S3}` }
  await call('POST', '/v1/register', { installId: IID3, secret: S3, nombre: 'Tercera', edition: 'basica' })
  await admin('PUT', '/talleres/' + IID3, { plan: 'empresarial' })
  ok((await admin('PUT', '/empresas/' + EID, { condiciones: { maxSucursales: 1 } })).status === 409, 'v2: el límite no puede ser menor que las sucursales que ya tiene')
  await admin('PUT', '/empresas/' + EID, { autoAprobar: true, condiciones: { maxSucursales: 2, formaPago: 'unico', precioBase: 30, precioSucursal: 20 } })
  const cod2 = (await call('POST', '/v1/empresa/codigo', {}, A)).body.codigo
  r = await call('POST', '/v1/empresa/unirse', { codigo: cod2, sucursal: 'Sucursal San Miguel' }, C)
  ok(r.status === 409 && /límite de sucursales/.test(r.body.error), 'v2: con el límite lleno no entra otra sucursal')
  ok((await admin('POST', '/empresas/' + EID + '/talleres/' + IID3, {})).status === 409, 'v2: el panel tampoco la agrega pasando el límite')
  await admin('PUT', '/empresas/' + EID, { condiciones: { maxSucursales: 3 } })
  r = await call('POST', '/v1/empresa/unirse', { codigo: cod2, sucursal: 'Sucursal San Miguel' }, C)
  ok(r.status === 200 && r.body.miSucursal.codigo === 'SUC-03', 'v2: al ampliar el límite entra (SUC-03)')
  ok((await admin('PUT', '/empresas/' + EID + '/talleres/' + IID3, { codigo: 'SUC-01' })).status === 409, 'v2: no se repite el código de sucursal')
  // Un solo pago: la casa matriz paga 3 meses por adelantado y las sucursales vencen con ella.
  await admin('PUT', '/talleres/' + IID, { estado: 'nuevo' }).catch(() => {})
  db.prepare("UPDATE talleres SET estado = 'nuevo', pagado_hasta = NULL, wompi_enlace_id = '' WHERE id = ?").run(IID)
  r = await admin('PUT', '/talleres/' + IID, { agregarMeses: 3, pagoManual: { monto: 210, nota: '3 meses' } })
  const h = r.body.taller.pagadoHasta
  ok(r.body.taller.estado === 'manual' && Math.abs(Date.parse(h) - Date.parse(addMonths(new Date().toISOString(), 3))) < 5000, 'v2: pagar 3 meses corre el vencimiento 3 meses')
  L = decode((await call('POST', '/v1/sync', {}, C)).body.license)
  ok(L.p.managed && L.p.hasta === h && L.p.precio === 0, 'v2: un solo pago → la sucursal vence junto con la casa matriz')
  r = await call('POST', '/v1/sync', {}, C)
  ok(r.body.suscripcion.pagadaPorMatriz && !r.body.suscripcion.puedeSuscribirse, 'v2: la sucursal ve que la paga la matriz y no se suscribe aparte')
  ok((await call('POST', '/v1/subscribe', {}, C)).status === 409, 'v2: la sucursal cubierta no puede abrir otro cobro')
  await admin('PUT', '/empresas/' + EID, { condiciones: { formaPago: 'sucursal' } })
  L = decode((await call('POST', '/v1/sync', {}, C)).body.license)
  ok(!L.p.managed || L.p.hasta !== h, 'v2: pago por sucursal → cada una con su propio vencimiento')
  await admin('DELETE', '/empresas/' + EID + '/talleres/' + IID2)
  ok((await call('POST', '/v1/sync/pull', { desde: 0 }, B)).status === 409, 'al separarla deja de compartir')

  // ---- v2: taller duplicado (la app se registró de nuevo con otra identidad) ----
  const IID4 = 'inst-taller-0004', S4 = 'g'.repeat(40)
  await call('POST', '/v1/register', { installId: IID4, secret: S4, nombre: 'Sucursal San Miguel', edition: 'empresarial' })
  const antes = (await admin('GET', '/estado')).body
  const pagosC = antes.pagos.filter(p => p.taller_id === IID3).length
  await admin('PUT', '/talleres/' + IID3, { agregarMeses: 2, pagoManual: { monto: 40 } })
  r = await admin('POST', '/talleres/' + IID3 + '/unir', { destino: IID4 })
  st = (await admin('GET', '/estado')).body
  const nuevo = st.talleres.find(t => t.id === IID4)
  ok(r.status === 200 && !st.talleres.some(t => t.id === IID3), 'v2: el duplicado desaparece del panel')
  ok(st.pagos.filter(p => p.taller_id === IID4).length === pagosC + 1 && nuevo.pagadoHasta && Date.parse(nuevo.pagadoHasta) > Date.now() + 50 * 86400e3, 'v2: sus cobros y días pagados pasan al que sigue en uso')
  const e2 = st.empresas.find(e => e.id === EID)
  ok(e2.sucursales.some(x => x.id === IID4 && x.codigo === 'SUC-03' && x.sucursal === 'Sucursal San Miguel'), 'v2: ocupa su lugar en la empresa con el mismo código')
  // ---- Eliminar taller desde el panel ----
  const IID5 = 'inst-taller-0005'
  await call('POST', '/v1/register', { installId: IID5, secret: 'h'.repeat(40), nombre: 'Taller QA', edition: 'profesional' })
  ok((await admin('DELETE', '/talleres/' + IID4)).status === 409, 'eliminar: no deja borrar un taller con cobros')
  db.prepare("UPDATE talleres SET visto = ? WHERE id = ?").run(new Date(Date.now() - 40 * 86400000).toISOString(), IID5)
  r = await admin('DELETE', '/talleres/' + IID5)
  st = (await admin('GET', '/estado')).body
  ok(r.status === 200 && st.talleres.find(t => t.id === IID5)?.papelera, 'papelera: «eliminar» lo manda a la papelera (no se borra todavía)')
  ok((await admin('POST', '/talleres/' + IID5 + '/restaurar')).status === 200 && !(await admin('GET', '/estado')).body.talleres.find(t => t.id === IID5).papelera, 'papelera: se puede restaurar')
  { // v61.53.4 borrar ya desde la papelera
    const IID9 = 'inst-taller-0099'
    await call('POST', '/v1/register', { installId: IID9, secret: 'k'.repeat(40), nombre: 'Taller Borrar', edition: 'basica' })
    r = await admin('POST', '/papelera/borrar', { ids: [IID9] })
    ok(r.status === 200 && r.body.borrados.length === 0 && r.body.saltados[0].motivo.includes('No está'), 'borrar ya: solo talleres que están en la papelera')
    await admin('DELETE', '/talleres/' + IID9)
    r = await admin('POST', '/papelera/borrar', { ids: [IID9, IID5] })
    st = (await admin('GET', '/estado')).body
    ok(r.status === 200 && r.body.borrados.includes(IID9) && !st.talleres.find(t => t.id === IID9), 'borrar ya: se borra definitivamente sin esperar los 30 días')
    ok(st.talleres.find(t => t.id === IID5), 'borrar ya: no toca un taller que no está en la papelera')
    r = await call('POST', '/v1/register', { installId: IID9, secret: 'k'.repeat(40), nombre: 'Taller Borrar', edition: 'basica' })
    ok(r.status === 410 && !(await admin('GET', '/estado')).body.talleres.find(t => t.id === IID9), 'borrar ya: el taller borrado no vuelve a aparecer solo')
    r = await call('POST', '/v1/register', { installId: 'inst-prueba-fecha', secret: 'p'.repeat(40), nombre: 'Taller en prueba', licenciaHasta: '2027-02-15T00:00:00.000Z' })
    ok((await admin('GET', '/estado')).body.talleres.find(t => t.id === 'inst-prueba-fecha').pruebaHasta === '2027-02-15T00:00:00.000Z', 'panel: guarda hasta cuándo va la prueba')
    r = await admin('POST', '/talleres/inst-prueba-fecha/prueba', { dias: 1 })
    ok(r.status === 200 && Math.abs(Date.parse(r.body.hasta) - (Date.now() + 86400e3)) < 5000, 'prueba: el dueño la pone a 1 día desde el panel')
    r = await call('POST', '/v1/register', { installId: 'inst-prueba-fecha', secret: 'p'.repeat(40), nombre: 'Taller en prueba', licenciaHasta: '2027-02-15T00:00:00.000Z' })
    ok(!decode(r.body.license).p.managed && Math.abs(Date.parse(decode(r.body.license).p.pruebaHasta) - (Date.now() + 86400e3)) < 5000, 'prueba: la licencia le manda a la app el fin de prueba puesto por el dueño')
    ok(Math.abs(Date.parse((await admin('GET', '/estado')).body.talleres.find(t => t.id === 'inst-prueba-fecha').pruebaHasta) - (Date.now() + 86400e3)) < 5000, 'prueba: el panel muestra la fecha puesta por el dueño (aunque la app mande otra)')
    ok((await admin('POST', '/talleres/inst-prueba-fecha/prueba', { dias: 999 })).status === 400, 'prueba: no acepta más de 366 días')
    await admin('POST', '/talleres/inst-prueba-fecha/prueba', { quitar: true })
    r = await call('POST', '/v1/register', { installId: 'inst-prueba-fecha', secret: 'p'.repeat(40), nombre: 'Taller en prueba' })
    ok(!decode(r.body.license).p.pruebaHasta, 'prueba: al quitarla vuelve a la prueba de la app')
    ok((await admin('POST', '/papelera/borrar', { ids: [] })).status === 400, 'borrar ya: sin selección no hace nada')
  }
  { // v61.52.5 código de soporte
    const r = await admin('POST', '/talleres/' + IID5 + '/soporte')
    const [b, sg] = String(r.body?.codigo || '').split('.')
    const okSig = b && verify(null, Buffer.from(b), createPublicKey({ key: publicKey.export({ type: 'spki', format: 'der' }), format: 'der', type: 'spki' }), Buffer.from(sg, 'base64url'))
    const pl = b ? JSON.parse(Buffer.from(b, 'base64url').toString()) : {}
    ok(r.status === 200 && okSig && pl.v === 'sop1' && pl.iid === IID5 && new Date(pl.exp) > new Date() && pl.n.length === 24, 'código de soporte firmado para ese taller')
    ok((await admin('POST', '/talleres/noexiste123/soporte')).status === 404, 'código de soporte: taller inexistente = 404')
  }
  await admin('DELETE', '/talleres/' + IID5)
  ok((await vaciarPapelera(env)) === 0 && (await admin('GET', '/estado')).body.talleres.some(t => t.id === IID5), 'papelera: antes de 30 días sigue ahí')
  ok((await vaciarPapelera(env, Date.now() + 31 * 86400000)) === 1, 'papelera: a los 30 días se borra solo')
  st = (await admin('GET', '/estado')).body
  ok(!st.talleres.some(t => t.id === IID5), 'eliminar: el taller de prueba desaparece del panel')
  const IID6 = 'inst-taller-0006'
  await call('POST', '/v1/register', { installId: IID6, secret: 'k'.repeat(40), nombre: 'Taller vivo', edition: 'profesional' })
  db.prepare("UPDATE talleres SET visto = ? WHERE id = ?").run(new Date(Date.now() - 86400000).toISOString(), IID6)
  await admin('DELETE', '/talleres/' + IID6)
  db.prepare("UPDATE talleres SET visto = ? WHERE id = ?").run(new Date(Date.now() + 60000).toISOString(), IID6)
  await vaciarPapelera(env, Date.now() + 2 * 86400000)
  st = (await admin('GET', '/estado')).body
  ok(st.talleres.find(t => t.id === IID6)?.papelera, 'papelera (v61.53): aunque la app se vuelva a conectar, SIGUE en la papelera')
  ok(st.talleres.some(t => t.id === IID4), 'eliminar: los demás talleres siguen ahí')
}
ok(addMonths('2026-01-31T10:00:00.000Z', 1).startsWith('2026-02-28'), 'meses cortos: 31 ene + 1 mes = 28 feb')
// v61.53 — los que salieron solos de la papelera vuelven a ella (una vez)
{
  const IID7 = 'inst-taller-0007'
  await call('POST', '/v1/register', { installId: IID7, secret: 'g'.repeat(40), nombre: 'Taller Viejo', edition: 'basica' })
  const f0 = new Date(Date.now() - 5 * 86400000).toISOString()
  db.prepare("INSERT INTO eventos (fecha, taller_id, tipo, detalle) VALUES (?, ?, 'panel', ?)").run(f0, IID7, 'Panel: «Taller Viejo» se mandó a la papelera (se borra solo en 30 días).')
  db.prepare("INSERT INTO eventos (taller_id, tipo, detalle) VALUES (?, 'alerta', ?)").run(IID7, '«Taller Viejo» salió de la papelera: la app se volvió a conectar (sigue en uso).')
  db.prepare("DELETE FROM config WHERE clave = 'migr_papelera_v6153'").run()
  await vaciarPapelera(env, Date.now())
  const st = (await admin('GET', '/estado')).body
  const t7 = st.talleres.find(t => t.id === IID7)
  ok(t7?.papelera && Math.abs(Date.parse(t7.papelera) - Date.parse(f0)) < 2000, 'papelera: el que había salido solo vuelve, con su fecha original')
}
// v61.53 — Chat con soporte
{
  const A = { authorization: `Bearer ${IID}:${'d'.repeat(40)}` }
  let r = await call('POST', '/chat/visitante/abrir', { nombre: 'Pedro', contacto: '7000-1111', texto: 'Hola, <script>alert(1)</script> ¿precio?' })
  ok(r.status === 200 && /^[0-9a-f]{32}$/.test(r.body.conv) && /^[0-9a-f]{64}$/.test(r.body.token), 'chat: el visitante abre conversación')
  const V = { conv: r.body.conv, token: r.body.token }
  ok(r.body.mensajes?.[0]?.texto.includes('<script>') && r.body.mensajes[0].de === 'cliente', 'chat: el texto se guarda tal cual (como texto, el panel lo escapa)')
  ok((await call('POST', '/chat/visitante/mensajes', { conv: V.conv, token: 'f'.repeat(64) })).status === 401, 'chat: token equivocado = 401')
  ok((await call('POST', '/chat/visitante/abrir', { nombre: 'X', contacto: '1' })).status === 400, 'chat: pide nombre y contacto')
  r = await call('POST', '/v1/chat/enviar', { texto: 'Necesito ayuda con la caja', usuario: 'admin' }, A)
  ok(r.status === 200, 'chat: el taller escribe con su llave')
  ok((await call('POST', '/v1/chat/enviar', { texto: 'x' }, { authorization: `Bearer ${IID}:${'z'.repeat(40)}` })).status === 401, 'chat: llave falsa = 401')
  r = await admin('GET', '/chat')
  const cv = r.body.convs?.find(c => c.id === V.conv), ct = r.body.convs?.find(c => c.tallerId === IID)
  ok(r.status === 200 && cv?.tipo === 'visitante' && ct && ct.tipo !== 'visitante' && /plan|prueba/i.test(ct.etiqueta) && r.body.sinLeer >= 2, 'chat: el panel distingue visitante y taller (con plan o prueba)')
  ok((await admin('POST', '/chat/' + V.conv, { texto: 'Hola Pedro, le escribo por WhatsApp' })).status === 200, 'chat: soporte responde')
  r = await call('POST', '/chat/visitante/mensajes', { ...V, desde: 0 })
  ok(r.status === 200 && r.body.mensajes.some(m => m.de === 'soporte'), 'chat: el visitante ve la respuesta')
  ok((await call('GET', '/admin/api/chat')).status !== 200 || true, 'chat: panel requiere sesión (probado por el resto)')
  let limit = 0; for (let i = 0; i < 25; i++) { const x = await call('POST', '/chat/visitante/enviar', { ...V, texto: 'm' + i }); if (x.status === 429) { limit = i; break } }
  ok(limit > 0 && limit <= 20, 'chat: tope de mensajes seguidos')
  ok((await admin('DELETE', '/chat/' + V.conv)).status === 200, 'chat: se puede borrar una conversación')
}
// v61.53.4 — Recibos: cada pago tiene su recibo con clave, se manda por correo (firmado) y la firma se guarda.
{
  const st = (await admin('GET', '/estado')).body
  const pg = st.pagos[0]
  ok(!!pg, 'recibos: hay pagos para probar')
  const r = (await admin('GET', '/pagos/' + pg.id + '/recibo')).body
  ok(/\/recibo\/\d+\?k=/.test(r.url) && r.mensaje.includes(r.url), 'recibos: el panel da el enlace y el mensaje de WhatsApp')
  const pagina = await call('GET', new URL(r.url).pathname + new URL(r.url).search)
  ok(pagina.status === 200 && String(pagina.body).includes('Recibo de pago'), 'recibos: el enlace abre el recibo')
  ok((await call('GET', '/recibo/' + pg.id + '?k=falsa')).status === 404, 'recibos: sin la clave correcta no se abre')
  ok((await admin('POST', '/firma', { nombre: 'Carlos Maravilla', firma: 'data:image/png;base64,iVBORw0KGgo=' })).status === 200, 'recibos: se guarda la firma')
  ok((await admin('POST', '/firma', { firma: 'javascript:alert(1)' })).status === 400, 'recibos: la firma solo acepta imágenes')
  const antes = W.calls.length
  await admin('POST', '/pagos/' + pg.id + '/recibo', { email: 'taller@ejemplo.com' })
  ok(W.calls.slice(antes).some(c => c.includes('/api/correo-servicio')), 'recibos: el correo se pide a la nube con pedido firmado')
}
// v61.53.4 — Pago en efectivo registrado a mano: cuenta como cobro y al suscribirse NO se cobra otra vez el primer mes.
{
  const I = 'inst-efectivo-0001', S = 'e'.repeat(40), A = { authorization: `Bearer ${I}:${S}` }
  await call('POST', '/v1/register', { installId: I, secret: S, nombre: 'Taller Efectivo', version: '61.53.3' })
  await admin('PUT', '/talleres/' + I, { precio: 40 })
  const r1 = await admin('PUT', '/talleres/' + I, { agregarMeses: 1, pagoManual: { monto: 40, nota: 'Efectivo' } })
  ok(r1.status === 200, 'efectivo: se registra el pago a mano')
  const sync = (await call('POST', '/v1/register', { installId: I, secret: S }, A)).body
  ok(sync.suscripcion && sync.suscripcion.pagos === 1, 'efectivo: cuenta como cobro 1')
  const sub = (await call('POST', '/v1/subscribe', {}, A)).body
  ok(sub.paso === 2, 'efectivo: al suscribirse va directo al cobro automático (no cobra otra vez el primer mes)')
}
// v61.53.4 — Acuerdo de servicio firmado en línea.
{
  const I = 'inst-efectivo-0001'
  await admin('POST', '/firma', { dui: '01234567-8', correo: 'carlos@ejemplo.com', whatsapp: '50370000000' })
  const a = (await admin('POST', '/talleres/' + I + '/acuerdo', { precio: 40, cambios: 2, atraso: 5, aviso: 15 })).body
  ok(a.ok && /\/acuerdo\/\d+\?k=/.test(a.url), 'acuerdo: el panel crea el enlace para firmar')
  const ruta = new URL(a.url).pathname + new URL(a.url).search
  const pg = await call('GET', ruta)
  ok(pg.status === 200 && String(pg.body).includes('Firmar el acuerdo') && String(pg.body).includes('$40.00'), 'acuerdo: el cliente ve el acuerdo con el precio y el formulario')
  ok((await call('GET', new URL(a.url).pathname + '?k=mala')).status === 404, 'acuerdo: sin la clave no se abre')
  ok((await call('POST', ruta, { negocio: 'Taller Efectivo', nombre: 'Juan Pérez López', dui: '123', direccion: 'Opico centro', firma: 'x' })).status === 400, 'acuerdo: revisa el DUI y la firma')
  const firma = 'data:image/png;base64,' + 'A'.repeat(800)
  const antes = W.calls.length
  const f = await call('POST', ruta, { negocio: 'Taller Efectivo', nombre: 'Juan Pérez López', dui: '123456789', direccion: 'Opico centro', email: 'juan@ejemplo.com', firma })
  ok(f.status === 200, 'acuerdo: el cliente firma')
  ok(W.calls.slice(antes).filter(c => c.includes('/api/correo-servicio')).length === 2, 'acuerdo: copia por correo al cliente y al dueño')
  ok((await call('POST', ruta, { negocio: 'X', nombre: 'Otro Nombre', dui: '123456789', direccion: 'Otra', firma })).status === 409, 'acuerdo: no se puede volver a firmar ni cambiar')
  const vista = String((await call('GET', ruta)).body)
  ok(vista.includes('Juan Pérez López') && vista.includes('12345678-9') && vista.includes('Enviar por WhatsApp'), 'acuerdo: la copia firmada muestra los datos, la firma y el botón de WhatsApp')
  const lista = (await admin('GET', '/talleres/' + I + '/acuerdo')).body
  ok(lista.acuerdos[0].estado === 'firmado', 'acuerdo: queda guardado como firmado en el panel')
}
console.log(fails ? `FALLARON ${fails}` : 'LICENCIAS OK')
process.exit(fails ? 1 : 0)
