// Pruebas del servicio de licencias SIN internet: D1 simulado con node:sqlite y Wompi simulado.
// Uso: node worker/test/run.mjs   → debe terminar en «LICENCIAS OK».
import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { createPublicKey, generateKeyPairSync, verify, createHmac } from 'node:crypto'
import worker, { addMonths } from '../src/index.js'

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
        async run() { const r = db.prepare(sql).run(...args); return { meta: { changes: r.changes } } },
      }
      return st
    },
  }
}
const db = new DatabaseSync(':memory:')
db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'))

// ---- Wompi simulado ----
const W = { links: {}, subs: {}, calls: [], nextId: 1 }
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

// 3) Suscribirse
r = await call('POST', '/v1/subscribe', {}, auth)
ok(r.status === 200 && r.body.url.startsWith('https://u.wompi.sv/') && W.links['1'].monto === 35, 'enlace recurrente de Wompi con el monto de ESE taller')
ok(W.links['1'].diaDePago >= 1 && W.links['1'].diaDePago <= 28 && W.links['1'].idAplicativo === 'APP', 'día de pago válido y aplicativo correcto')
r = await call('POST', '/v1/subscribe', {}, auth)
ok(W.nextId === 2, 'pedir otra vez reutiliza el mismo enlace')

// 4) Se afilia (aún sin cobro)
const inicio = new Date(Date.now() - 2 * 3600e3).toISOString()
W.subs['1'] = [{ id: 'S1', fechaCreacion: inicio, fechaInicio: inicio, monto: 35, pagosRealizados: 0, estado: 1, nombreSuscriptor: 'Juan' }]
db.prepare("UPDATE talleres SET revisado = NULL").run()
r = await call('POST', '/v1/sync', {}, auth)
L = decode(r.body.license)
ok(r.body.suscripcion.estado === 'suscrito' && L.p.managed && L.p.estado === 'suscrito', 'al afiliarse queda «suscrito»')
ok(Date.parse(L.p.hasta) > Date.now() + 2 * 86400e3, 'mientras llega el primer cobro tiene 3 días')
ok(L.p.nivel === 3 && L.p.caps.mecanicos === 6 && L.p.caps.admins === 2, 'la licencia trae nivel y topes')

// 5) Primer cobro
W.subs['1'][0].pagosRealizados = 1
db.prepare("UPDATE talleres SET revisado = NULL").run()
L = decode((await call('POST', '/v1/sync', {}, auth)).body.license)
const esperado = Date.parse(addMonths(inicio, 1)) + 3 * 86400e3
ok(Math.abs(Date.parse(L.p.hasta) - esperado) < 1000, 'cada cobro da un mes (+3 días de margen)')
st = (await admin('GET', '/estado')).body
ok(st.pagos.length === 1 && st.pagos[0].monto === 35, 'el cobro queda registrado')

// 6) Webhook (firma) y revisión automática
W.subs['1'][0].pagosRealizados = 2
const raw = JSON.stringify({ IdTransaccion: 'T2', ResultadoTransaccion: 'ExitosaAprobada' })
ok((await call('POST', '/wompi/webhook', raw, { wompi_hash: 'malo' })).status === 401, 'aviso de Wompi con firma falsa → ignorado')
r = await call('POST', '/wompi/webhook', raw, { wompi_hash: createHmac('sha256', 'SECRETO').update(raw).digest('hex') })
ok(r.status === 200, 'aviso de Wompi válido')
st = (await admin('GET', '/estado')).body
ok(st.talleres[0].pagos === 2 && st.pagos.length === 2, 'el aviso renueva la licencia sola (2 cobros)')

// 7) Cambio de precio con suscripción activa
r = await admin('PUT', '/talleres/' + IID, { precio: 40 })
ok(W.links['1'].monto === 45 && /Wompi/.test(r.body.aviso), 'cambiar el precio actualiza el monto en Wompi y avisa')

// 8) Cancelar
r = await call('POST', '/v1/cancel', {}, auth)
L = decode(r.body.license)
ok(W.links['1'].activo === false, 'cancelar desactiva el cobro en Wompi')
ok(L.p.estado === 'cancelado' && Date.parse(L.p.hasta) <= Date.now() + 1000, 'cancelar corta la licencia de inmediato')
ok((await call('POST', '/v1/cancel', {}, auth)).status === 409, 'no se puede cancelar dos veces')

// 9) Cobro después de cancelar → alerta
W.subs['1'][0].pagosRealizados = 3
await worker.scheduled({}, env, { waitUntil: p => p })
await new Promise(r2 => setTimeout(r2, 50))
st = (await admin('GET', '/estado')).body
ok(/DESPUÉS de cancelar/.test(st.talleres[0].alerta), 'si Wompi cobra después de cancelar, el dueño recibe una alerta')

// 10) Volver a suscribirse
r = await call('POST', '/v1/subscribe', {}, auth)
ok(r.status === 200 && W.links['2'] && W.links['2'].monto === 45, 'puede volver a suscribirse (enlace nuevo)')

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
r = await call('POST', '/v1/change-plan', { plan: 'empresarial' }, AUTH2)
ok(r.status === 200 && W.links[String(n0)].monto === 45 && decode(r.body.license).p.nivel === 4, 'suscrito: cambia a Empresarial y Wompi pasa a $45')
st = (await admin('GET', '/estado')).body
ok(/Empresarial/.test(st.talleres[0].alerta), 'el dueño recibe aviso para confirmar el monto en Wompi')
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
  ok((await call('POST', '/v1/empresa/crear', { nombre: 'Motos Rayo' }, A)).status === 403, 'crear empresa exige plan Empresarial')
  await admin('PUT', '/talleres/' + IID, { plan: 'empresarial' })
  r = await call('POST', '/v1/empresa/crear', { nombre: 'Motos Rayo' }, A)
  const codigo = r.body.codigo
  ok(r.status === 200 && r.body.empresa.esMatriz && /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{2}$/.test(codigo), 'la casa matriz crea la empresa y recibe su código')
  ok((await call('POST', '/v1/empresa/unirse', { codigo }, B)).status === 403, 'unirse exige plan Empresarial')
  await admin('PUT', '/talleres/' + IID2, { plan: 'empresarial' })
  ok((await call('POST', '/v1/empresa/unirse', { codigo: 'XXXX-XXXX-XX' }, B)).status === 404, 'código falso rechazado')
  r = await call('POST', '/v1/empresa/unirse', { codigo }, B)
  ok(r.body.empresa === null && r.body.solicitud && r.body.solicitud.estado === 'pendiente', 'con el código queda pendiente de aprobación')
  ok((await call('POST', '/v1/sync/push', { cambios: [] }, B)).status === 409, 'sin aprobar no comparte datos')
  st = (await admin('GET', '/estado')).body
  ok(st.solicitudes.length === 1 && st.empresas[0].nombre === 'Motos Rayo', 'el dueño ve la solicitud en el panel')
  await admin('POST', '/solicitudes/' + st.solicitudes[0].id, { aprobar: true })
  r = await call('POST', '/v1/empresa', {}, B)
  ok(r.body.empresa && r.body.sucursales.length === 2, 'aprobada: ya es sucursal')
  const t1 = '2026-12-01T10:00:00.000Z', t2 = '2026-12-02T10:00:00.000Z'
  await call('POST', '/v1/sync/push', { cambios: [{ tipo: 'cliente', id: 'cli_aaaaaaaa', data: { firstName1: 'Juan', phone: '7000' }, actualizado: t1 }] }, A)
  r = await call('POST', '/v1/sync/pull', { desde: 0 }, B)
  ok(r.body.cambios.length === 1 && r.body.cambios[0].data.firstName1 === 'Juan' && r.body.cambios[0].sucursal === 'Taller El Rayo', 'la sucursal recibe el cliente de la otra')
  ok((await call('POST', '/v1/sync/pull', { desde: 0 }, A)).body.cambios.length === 0, 'nadie recibe de vuelta sus propios cambios')
  await call('POST', '/v1/sync/push', { cambios: [{ tipo: 'cliente', id: 'cli_aaaaaaaa', data: { firstName1: 'Juan Carlos', phone: '7000' }, actualizado: t2 }] }, B)
  await call('POST', '/v1/sync/push', { cambios: [{ tipo: 'cliente', id: 'cli_aaaaaaaa', data: { firstName1: 'VIEJO' }, actualizado: t1 }] }, A)
  r = await call('POST', '/v1/sync/pull', { desde: 0 }, A)
  ok(r.body.cambios.length === 1 && r.body.cambios[0].data.firstName1 === 'Juan Carlos', 'gana el cambio más reciente')
  await admin('DELETE', '/empresas/' + st.empresas[0].id + '/talleres/' + IID2)
  ok((await call('POST', '/v1/sync/pull', { desde: 0 }, B)).status === 409, 'al separarla deja de compartir')
}
ok(addMonths('2026-01-31T10:00:00.000Z', 1).startsWith('2026-02-28'), 'meses cortos: 31 ene + 1 mes = 28 feb')
console.log(fails ? `FALLARON ${fails}` : 'LICENCIAS OK')
process.exit(fails ? 1 : 0)
