// ============================================================================
// EMPRESAS CON SUCURSALES (plan Empresarial)
// · El dueño de varios talleres crea su empresa desde la app (o el dueño de
//   Gestion Biker desde su panel) y entrega un CÓDIGO de invitación.
// · Otro taller escribe el código → solicitud que el dueño de Gestion Biker
//   aprueba en su panel (o se aprueba sola si la empresa lo tiene activado).
// · Las sucursales comparten clientes, motos e historial de órdenes por medio
//   de sync_registros: cada una sube sus cambios y baja los de las demás;
//   si dos cambian lo mismo, gana el cambio más reciente.
// ============================================================================
const nowIso = () => new Date().toISOString()
const str = (v, max = 200) => String(v ?? '').trim().slice(0, max)
// 'resumen': números del día de cada sucursal y lo que se está agotando (Tablero del Dueño, v61.48.11).
export const SYNC_TIPOS = ['cliente', 'moto', 'orden', 'resumen']
const MAX_LOTE = 300

function randomCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const b = crypto.getRandomValues(new Uint8Array(10))
  const c = [...b].map(x => A[x % A.length]).join('')
  return `${c.slice(0, 4)}-${c.slice(4, 8)}-${c.slice(8, 10)}`
}
export const empresaDe = (env, tallerId) => env.DB.prepare('SELECT e.* FROM sucursales s JOIN empresas e ON e.id = s.empresa_id WHERE s.taller_id = ?').bind(tallerId).first()

// ---------------- v2: condiciones acordadas, límite y nombre de sucursal ----------------
export const LIMITE_MSG = 'Alcanzaste el límite de sucursales de tu plan. Contáctanos para ampliarlo.'
export const FORMAS_PAGO = ['sucursal', 'unico']

/** Lo que el dueño acordó con la empresa (límite, forma de pago y precios de referencia). */
export async function condiciones(env, empresaId) {
  const c = empresaId ? await env.DB.prepare('SELECT * FROM empresa_condiciones WHERE empresa_id = ?').bind(empresaId).first() : null
  return {
    maxSucursales: c && c.max_sucursales !== null && c.max_sucursales !== undefined ? Number(c.max_sucursales) : null,
    formaPago: c && c.forma_pago === 'unico' ? 'unico' : 'sucursal',
    precioBase: Number((c && c.precio_base) || 0),
    precioSucursal: Number((c && c.precio_sucursal) || 0),
  }
}
const cuantas = async (env, empresaId) => Number((await env.DB.prepare('SELECT COUNT(*) n FROM sucursales WHERE empresa_id = ?').bind(empresaId).first())?.n || 0)

/** ¿Cabe una sucursal más? (las que ya son de la empresa siempre caben). */
export async function hayCupo(env, empresaId, tallerId) {
  const yaEs = await env.DB.prepare('SELECT 1 FROM sucursales WHERE taller_id = ? AND empresa_id = ?').bind(tallerId, empresaId).first()
  if (yaEs) return true
  const c = await condiciones(env, empresaId)
  return c.maxSucursales === null || (await cuantas(env, empresaId)) < c.maxSucursales
}

async function siguienteCodigo(env, empresaId) {
  const { results } = await env.DB.prepare('SELECT d.codigo FROM sucursales s JOIN sucursal_datos d ON d.taller_id = s.taller_id WHERE s.empresa_id = ?').bind(empresaId).all()
  let n = 0
  for (const r of results || []) { const m = /^SUC-(\d+)$/.exec(r.codigo || ''); if (m) n = Math.max(n, Number(m[1])) }
  return 'SUC-' + String(n + 1).padStart(2, '0')
}

/** Guarda el nombre propio de la sucursal (si viene uno). */
export async function guardarNombreSucursal(env, tallerId, nombre) {
  const n = str(nombre, 80)
  if (n.length < 2) return
  await env.DB.prepare(`INSERT INTO sucursal_datos (taller_id, nombre) VALUES (?, ?)
      ON CONFLICT(taller_id) DO UPDATE SET nombre = excluded.nombre`).bind(tallerId, n).run()
}

/** Une un taller a la empresa: revisa el límite y le da su código (SUC-01, SUC-02…). */
export async function unirTaller(env, empresaId, tallerId, nombreSucursal) {
  if (!(await hayCupo(env, empresaId, tallerId))) throw Object.assign(new Error(LIMITE_MSG), { status: 409 })
  const antes = await env.DB.prepare('SELECT empresa_id FROM sucursales WHERE taller_id = ?').bind(tallerId).first()
  await env.DB.prepare('INSERT INTO sucursales (taller_id, empresa_id) VALUES (?, ?) ON CONFLICT(taller_id) DO UPDATE SET empresa_id = excluded.empresa_id, unido = excluded.unido').bind(tallerId, empresaId).run()
  const d = await env.DB.prepare('SELECT * FROM sucursal_datos WHERE taller_id = ?').bind(tallerId).first()
  if (!d || !d.codigo || !antes || antes.empresa_id !== empresaId) {
    const codigo = await siguienteCodigo(env, empresaId)
    await env.DB.prepare(`INSERT INTO sucursal_datos (taller_id, codigo) VALUES (?, ?)
        ON CONFLICT(taller_id) DO UPDATE SET codigo = excluded.codigo`).bind(tallerId, codigo).run()
  }
  await guardarNombreSucursal(env, tallerId, nombreSucursal)
}

/** Para la licencia: si la empresa paga en un solo pago, las sucursales siguen a la casa matriz. */
export async function cobertura(env, tallerId) {
  const e = await empresaDe(env, tallerId)
  if (!e) return null
  const c = await condiciones(env, e.id)
  if (c.formaPago !== 'unico' || !e.matriz_id || e.matriz_id === tallerId) return { empresa: e, cond: c, matriz: null }
  const matriz = await env.DB.prepare('SELECT * FROM talleres WHERE id = ?').bind(e.matriz_id).first()
  return { empresa: e, cond: c, matriz }
}

export async function empresaInfo(env, t) {
  const e = await empresaDe(env, t.id)
  const sol = await env.DB.prepare("SELECT s.*, e.nombre AS empresa FROM solicitudes s JOIN empresas e ON e.id = s.empresa_id WHERE s.taller_id = ? ORDER BY s.id DESC LIMIT 1").bind(t.id).first()
  const mia = await env.DB.prepare('SELECT * FROM sucursal_datos WHERE taller_id = ?').bind(t.id).first()
  const miSucursal = { nombre: (mia && mia.nombre) || '', codigo: (mia && mia.codigo) || '' }
  if (!e) return { empresa: null, miSucursal, solicitud: sol && sol.estado !== 'aprobada' ? { estado: sol.estado, empresa: sol.empresa, fecha: sol.creado } : null }
  const { results } = await env.DB.prepare('SELECT t.id, t.nombre, t.plan, t.estado, t.visto, t.pagado_hasta, d.nombre AS sucursal, d.codigo FROM sucursales s JOIN talleres t ON t.id = s.taller_id LEFT JOIN sucursal_datos d ON d.taller_id = t.id WHERE s.empresa_id = ? ORDER BY s.unido').bind(e.id).all()
  const c = await condiciones(env, e.id)
  return {
    empresa: { id: e.id, nombre: e.nombre, esMatriz: e.matriz_id === t.id, autoAprobar: !!e.auto_aprobar, maxSucursales: c.maxSucursales, formaPago: c.formaPago },
    miSucursal,
    sucursales: (results || []).map(x => ({ id: x.id, nombre: x.sucursal || x.nombre || 'Sucursal', codigo: x.codigo || '', taller: x.nombre || '', yo: x.id === t.id, matriz: x.id === e.matriz_id, plan: x.plan, estado: x.estado, visto: x.visto, pagadoHasta: x.pagado_hasta })),
    solicitud: null,
  }
}

async function nuevoCodigo(env, empresaId, por) {
  const codigo = randomCode()
  await env.DB.prepare('INSERT INTO invitaciones (codigo, empresa_id, creado_por, expira) VALUES (?, ?, ?, ?)').bind(codigo, empresaId, por, new Date(Date.now() + 48 * 3600e3).toISOString()).run()
  return codigo
}

/** Acciones de la app: estado | crear | codigo | unirse | sucursal (nombre de esta sucursal) */
export async function appEmpresa(env, t, accion, req, { event, json, err }) {
  const b = await req.json().catch(() => ({}))
  if (accion === 'estado') return json(await empresaInfo(env, t))
  if (accion === 'sucursal') {
    const n = str(b.nombre, 80)
    if (n.length < 2) return err(400, 'Escriba el nombre de esta sucursal (por ejemplo «Sucursal Opico»).')
    await guardarNombreSucursal(env, t.id, n)
    await event(env, t.id, 'empresa', `Nombre de la sucursal: «${n}».`)
    return json(await empresaInfo(env, t))
  }
  if (accion === 'crear') {
    if (t.plan !== 'empresarial') return err(403, 'Las sucursales conectadas son del plan Empresarial. Cambie de plan en «Mi suscripción».')
    if (await empresaDe(env, t.id)) return err(409, 'Este taller ya pertenece a una empresa.')
    const nombre = str(b.nombre, 120)
    if (nombre.length < 2) return err(400, 'Escriba el nombre de la empresa.')
    // Versiones viejas de la app no mandan el campo: se usa el nombre del taller. Las nuevas lo exigen.
    if (b.sucursal === undefined) b.sucursal = t.nombre || 'Casa matriz'
    if (str(b.sucursal, 80).length < 2) return err(400, 'Escriba el nombre de esta sucursal (por ejemplo «Sucursal Opico»).')
    const id = 'emp_' + crypto.randomUUID().replace(/-/g, '').slice(0, 16)
    await env.DB.prepare('INSERT INTO empresas (id, nombre, matriz_id) VALUES (?, ?, ?)').bind(id, nombre, t.id).run()
    await unirTaller(env, id, t.id, b.sucursal)
    await event(env, t.id, 'empresa', `Creó la empresa «${nombre}» (casa matriz).`)
    return json({ ...(await empresaInfo(env, t)), codigo: await nuevoCodigo(env, id, t.id) })
  }
  if (accion === 'codigo') {
    const e = await empresaDe(env, t.id)
    if (!e) return err(409, 'Este taller no pertenece a una empresa.')
    return json({ codigo: await nuevoCodigo(env, e.id, t.id), expira: new Date(Date.now() + 48 * 3600e3).toISOString() })
  }
  if (accion === 'unirse') {
    if (t.plan !== 'empresarial') return err(403, 'Para unirse a una empresa el taller debe estar en el plan Empresarial.')
    if (await empresaDe(env, t.id)) return err(409, 'Este taller ya pertenece a una empresa.')
    if (b.sucursal === undefined) b.sucursal = t.nombre || 'Sucursal'
    if (str(b.sucursal, 80).length < 2) return err(400, 'Escriba el nombre de esta sucursal (por ejemplo «Sucursal Santa Ana»).')
    const codigo = str(b.codigo, 20).toUpperCase().replace(/\s+/g, '')
    const inv = await env.DB.prepare('SELECT * FROM invitaciones WHERE codigo = ?').bind(codigo).first()
    if (!inv || Date.parse(inv.expira) < Date.now()) return err(404, 'El código no existe o ya venció. Pida uno nuevo a la casa matriz.')
    const e = await env.DB.prepare('SELECT * FROM empresas WHERE id = ?').bind(inv.empresa_id).first()
    if (!e) return err(404, 'La empresa ya no existe.')
    if (!(await hayCupo(env, e.id, t.id))) return err(409, LIMITE_MSG)
    await guardarNombreSucursal(env, t.id, b.sucursal)
    await env.DB.prepare('UPDATE invitaciones SET usos = usos + 1 WHERE codigo = ?').bind(codigo).run()
    if (e.auto_aprobar) {
      await unirTaller(env, e.id, t.id, b.sucursal)
      await env.DB.prepare("INSERT INTO solicitudes (empresa_id, taller_id, estado, resuelto) VALUES (?, ?, 'aprobada', ?)").bind(e.id, t.id, nowIso()).run()
      await event(env, t.id, 'empresa', `Se unió a la empresa «${e.nombre}» con un código (aprobación automática).`)
    } else {
      await env.DB.prepare("UPDATE solicitudes SET estado = 'rechazada', resuelto = ? WHERE taller_id = ? AND estado = 'pendiente'").bind(nowIso(), t.id).run()
      await env.DB.prepare('INSERT INTO solicitudes (empresa_id, taller_id) VALUES (?, ?)').bind(e.id, t.id).run()
      await event(env, t.id, 'solicitud', `Pidió unirse a la empresa «${e.nombre}» con un código. Pendiente de aprobación.`)
    }
    return json(await empresaInfo(env, t))
  }
  return err(404, 'No encontrado.')
}

/** Subir cambios: [{ tipo, id, data, actualizado, borrado }]. Gana el más reciente.
 *  Con la MISMA fecha solo puede corregir su registro la sucursal que lo subió (p. ej. para
 *  agregar el código del cliente, v61.48.2 de Gestion Biker); las demás no lo pisan. */
export async function syncPush(env, t, req, { json, err }) {
  const e = await empresaDe(env, t.id)
  if (!e) return err(409, 'Este taller no pertenece a una empresa.')
  const b = await req.json().catch(() => ({}))
  const cambios = Array.isArray(b.cambios) ? b.cambios.slice(0, MAX_LOTE) : []
  let aplicados = 0
  for (const c of cambios) {
    const tipo = String(c.tipo || ''), id = str(c.id, 64)
    if (!SYNC_TIPOS.includes(tipo) || !/^[\w-]{6,64}$/.test(id)) continue
    const act = new Date(c.actualizado || 0)
    if (Number.isNaN(act.getTime())) continue
    const data = JSON.stringify(c.data && typeof c.data === 'object' ? c.data : {})
    if (data.length > 200_000) continue
    const r = await env.DB.prepare(`INSERT INTO sync_registros (empresa_id, tipo, id, origen, data, actualizado, borrado, seq)
        VALUES (?, ?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(seq), 0) + 1 FROM sync_registros WHERE empresa_id = ?))
        ON CONFLICT(empresa_id, tipo, id) DO UPDATE SET origen = excluded.origen, data = excluded.data, actualizado = excluded.actualizado,
          borrado = excluded.borrado, seq = excluded.seq WHERE excluded.actualizado > sync_registros.actualizado
          OR (excluded.actualizado = sync_registros.actualizado AND excluded.origen = sync_registros.origen AND excluded.data <> sync_registros.data)`)
      .bind(e.id, tipo, id, t.id, data, act.toISOString(), c.borrado ? 1 : 0, e.id).run()
    if (r && r.meta && r.meta.changes) aplicados++
  }
  return json({ ok: true, recibidos: cambios.length, aplicados })
}

/** Bajar los cambios de las OTRAS sucursales desde la marca «desde». */
export async function syncPull(env, t, req, { json, err }) {
  const e = await empresaDe(env, t.id)
  if (!e) return err(409, 'Este taller no pertenece a una empresa.')
  const b = await req.json().catch(() => ({}))
  const desde = Math.max(0, Math.round(Number(b.desde) || 0))
  const { results } = await env.DB.prepare('SELECT tipo, id, origen, data, actualizado, borrado, seq FROM sync_registros WHERE empresa_id = ? AND seq > ? ORDER BY seq LIMIT ?').bind(e.id, desde, MAX_LOTE).all()
  const rows = results || []
  const hasta = rows.length ? rows[rows.length - 1].seq : desde
  const { results: nombres } = await env.DB.prepare('SELECT t.id, t.nombre, d.nombre AS sucursal FROM sucursales s JOIN talleres t ON t.id = s.taller_id LEFT JOIN sucursal_datos d ON d.taller_id = t.id WHERE s.empresa_id = ?').bind(e.id).all()
  const nom = Object.fromEntries((nombres || []).map(x => [x.id, x.sucursal || x.nombre || 'Sucursal']))
  return json({
    cambios: rows.filter(r => r.origen !== t.id).map(r => ({ tipo: r.tipo, id: r.id, origen: r.origen, sucursal: nom[r.origen] || 'Sucursal', data: JSON.parse(r.data || '{}'), actualizado: r.actualizado, borrado: !!r.borrado })),
    hasta, mas: rows.length === MAX_LOTE,
  })
}

// ------------------------------- panel -------------------------------
export async function adminEmpresas(env) {
  const { results: es } = await env.DB.prepare('SELECT * FROM empresas ORDER BY creado DESC').all()
  const { results: ss } = await env.DB.prepare('SELECT s.empresa_id, t.id, t.nombre, t.plan, t.estado, t.precio, t.pagado_hasta, d.nombre AS sucursal, d.codigo FROM sucursales s JOIN talleres t ON t.id = s.taller_id LEFT JOIN sucursal_datos d ON d.taller_id = t.id ORDER BY s.unido').all()
  const { results: cs } = await env.DB.prepare('SELECT * FROM empresa_condiciones').all()
  const { results: sol } = await env.DB.prepare("SELECT s.id, s.empresa_id, s.taller_id, s.creado, t.nombre AS taller, e.nombre AS empresa FROM solicitudes s JOIN talleres t ON t.id = s.taller_id JOIN empresas e ON e.id = s.empresa_id WHERE s.estado = 'pendiente' ORDER BY s.id").all()
  const { results: cnt } = await env.DB.prepare('SELECT empresa_id, tipo, COUNT(*) n FROM sync_registros WHERE borrado = 0 GROUP BY empresa_id, tipo').all()
  return {
    empresas: (es || []).map(e => ({
      id: e.id, nombre: e.nombre, matrizId: e.matriz_id, autoAprobar: !!e.auto_aprobar, creado: e.creado,
      condiciones: (() => { const c = (cs || []).find(x => x.empresa_id === e.id); return { maxSucursales: c && c.max_sucursales !== null ? c.max_sucursales : null, formaPago: c && c.forma_pago === 'unico' ? 'unico' : 'sucursal', precioBase: Number((c && c.precio_base) || 0), precioSucursal: Number((c && c.precio_sucursal) || 0) } })(),
      sucursales: (ss || []).filter(s => s.empresa_id === e.id).map(s => ({ id: s.id, nombre: s.nombre, sucursal: s.sucursal || '', codigo: s.codigo || '', plan: s.plan, estado: s.estado, precio: s.precio, pagadoHasta: s.pagado_hasta })),
      datos: Object.fromEntries((cnt || []).filter(c => c.empresa_id === e.id).map(c => [c.tipo, c.n])),
    })),
    solicitudes: sol || [],
  }
}

export async function adminEmpresaAction(env, path, method, req, { event, json, err }) {
  const b = method === 'GET' ? {} : await req.json().catch(() => ({}))
  if (path === '/empresas' && method === 'POST') {
    const nombre = str(b.nombre, 120)
    if (nombre.length < 2) return err(400, 'Escriba el nombre de la empresa.')
    const id = 'emp_' + crypto.randomUUID().replace(/-/g, '').slice(0, 16)
    const matriz = str(b.matrizId, 80)
    await env.DB.prepare('INSERT INTO empresas (id, nombre, matriz_id) VALUES (?, ?, ?)').bind(id, nombre, matriz).run()
    if (matriz) await unirTaller(env, id, matriz)
    await event(env, matriz, 'empresa', `Panel: creó la empresa «${nombre}».`)
    return json({ ok: true, id })
  }
  let m = path.match(/^\/empresas\/(emp_\w+)$/)
  if (m && method === 'PUT') {
    if (b.nombre !== undefined) await env.DB.prepare('UPDATE empresas SET nombre = ? WHERE id = ?').bind(str(b.nombre, 120), m[1]).run()
    if (b.autoAprobar !== undefined) await env.DB.prepare('UPDATE empresas SET auto_aprobar = ? WHERE id = ?').bind(b.autoAprobar ? 1 : 0, m[1]).run()
    if (b.matrizId !== undefined) await env.DB.prepare('UPDATE empresas SET matriz_id = ? WHERE id = ?').bind(str(b.matrizId, 80), m[1]).run()
    if (b.condiciones && typeof b.condiciones === 'object') {
      const c = b.condiciones, cur = await condiciones(env, m[1])
      const max = c.maxSucursales === undefined ? cur.maxSucursales : (c.maxSucursales === null || c.maxSucursales === '' ? null : Math.max(1, Math.min(500, Math.round(Number(c.maxSucursales) || 1))))
      const forma = c.formaPago === undefined ? cur.formaPago : (FORMAS_PAGO.includes(c.formaPago) ? c.formaPago : 'sucursal')
      const money = (v, d) => (v === undefined ? d : Math.max(0, Math.round((Number(v) || 0) * 100) / 100))
      const base = money(c.precioBase, cur.precioBase), suc = money(c.precioSucursal, cur.precioSucursal)
      const ahora = await cuantas(env, m[1])
      if (max !== null && max < ahora) return err(409, `La empresa ya tiene ${ahora} sucursales: el límite no puede ser menor. Separe primero las que sobran.`)
      await env.DB.prepare(`INSERT INTO empresa_condiciones (empresa_id, max_sucursales, forma_pago, precio_base, precio_sucursal, actualizado) VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT(empresa_id) DO UPDATE SET max_sucursales = excluded.max_sucursales, forma_pago = excluded.forma_pago, precio_base = excluded.precio_base,
          precio_sucursal = excluded.precio_sucursal, actualizado = excluded.actualizado`).bind(m[1], max, forma, base, suc, nowIso()).run()
      const e = await env.DB.prepare('SELECT nombre, matriz_id FROM empresas WHERE id = ?').bind(m[1]).first()
      await event(env, (e && e.matriz_id) || '', 'empresa', `Panel: condiciones de «${(e && e.nombre) || m[1]}»: ${max === null ? 'sin límite' : max + ' sucursal(es) máximo'}, ${forma === 'unico' ? 'un solo pago (casa matriz)' : 'pago por sucursal'}, base $${base.toFixed(2)} + $${suc.toFixed(2)} por sucursal.`)
    }
    return json({ ok: true })
  }
  if (m && method === 'POST' && b.codigo) return json({ codigo: await nuevoCodigo(env, m[1], 'panel') })
  m = path.match(/^\/empresas\/(emp_\w+)\/talleres\/([\w-]{8,80})$/)
  if (m && method === 'PUT') {
    // Nombre y código de la sucursal (el código no se repite dentro de la empresa).
    const es = await env.DB.prepare('SELECT 1 FROM sucursales WHERE taller_id = ? AND empresa_id = ?').bind(m[2], m[1]).first()
    if (!es) return err(404, 'Ese taller no es sucursal de esta empresa.')
    if (b.codigo !== undefined) {
      const cod = str(b.codigo, 20).toUpperCase().replace(/\s+/g, '-')
      if (!/^[A-Z0-9-]{2,20}$/.test(cod)) return err(400, 'Código inválido (letras, números y guiones).')
      const rep = await env.DB.prepare('SELECT 1 FROM sucursales s JOIN sucursal_datos d ON d.taller_id = s.taller_id WHERE s.empresa_id = ? AND d.codigo = ? AND s.taller_id <> ?').bind(m[1], cod, m[2]).first()
      if (rep) return err(409, `El código ${cod} ya lo tiene otra sucursal de la empresa.`)
      await env.DB.prepare(`INSERT INTO sucursal_datos (taller_id, codigo) VALUES (?, ?) ON CONFLICT(taller_id) DO UPDATE SET codigo = excluded.codigo`).bind(m[2], cod).run()
    }
    if (b.nombre !== undefined) await guardarNombreSucursal(env, m[2], b.nombre)
    await event(env, m[2], 'empresa', 'Panel: se cambió el nombre o el código de la sucursal.')
    return json({ ok: true })
  }
  if (m && method === 'POST') {
    const t = await env.DB.prepare('SELECT id, nombre FROM talleres WHERE id = ?').bind(m[2]).first()
    if (!t) return err(404, 'Taller no encontrado.')
    await unirTaller(env, m[1], m[2])
    await event(env, m[2], 'empresa', 'Panel: el taller se agregó a la empresa.')
    return json({ ok: true })
  }
  if (m && method === 'DELETE') {
    await env.DB.prepare('DELETE FROM sucursales WHERE taller_id = ? AND empresa_id = ?').bind(m[2], m[1]).run()
    await event(env, m[2], 'empresa', 'Panel: el taller se separó de la empresa (conserva su copia de los datos).')
    return json({ ok: true })
  }
  m = path.match(/^\/solicitudes\/(\d+)$/)
  if (m && method === 'POST') {
    const s = await env.DB.prepare("SELECT * FROM solicitudes WHERE id = ? AND estado = 'pendiente'").bind(Number(m[1])).first()
    if (!s) return err(404, 'La solicitud ya no está pendiente.')
    if (b.aprobar) await unirTaller(env, s.empresa_id, s.taller_id)
    await env.DB.prepare('UPDATE solicitudes SET estado = ?, resuelto = ? WHERE id = ?').bind(b.aprobar ? 'aprobada' : 'rechazada', nowIso(), s.id).run()
    await event(env, s.taller_id, 'solicitud', b.aprobar ? 'Panel: se aprobó su ingreso a la empresa.' : 'Panel: se rechazó su solicitud a la empresa.')
    return json({ ok: true })
  }
  return err(404, 'No encontrado.')
}
