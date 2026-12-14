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
export const SYNC_TIPOS = ['cliente', 'moto', 'orden']
const MAX_LOTE = 300

function randomCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const b = crypto.getRandomValues(new Uint8Array(10))
  const c = [...b].map(x => A[x % A.length]).join('')
  return `${c.slice(0, 4)}-${c.slice(4, 8)}-${c.slice(8, 10)}`
}
const empresaDe = (env, tallerId) => env.DB.prepare('SELECT e.* FROM sucursales s JOIN empresas e ON e.id = s.empresa_id WHERE s.taller_id = ?').bind(tallerId).first()

export async function empresaInfo(env, t) {
  const e = await empresaDe(env, t.id)
  const sol = await env.DB.prepare("SELECT s.*, e.nombre AS empresa FROM solicitudes s JOIN empresas e ON e.id = s.empresa_id WHERE s.taller_id = ? ORDER BY s.id DESC LIMIT 1").bind(t.id).first()
  if (!e) return { empresa: null, solicitud: sol && sol.estado !== 'aprobada' ? { estado: sol.estado, empresa: sol.empresa, fecha: sol.creado } : null }
  const { results } = await env.DB.prepare('SELECT t.id, t.nombre, t.plan, t.estado, t.visto, t.pagado_hasta FROM sucursales s JOIN talleres t ON t.id = s.taller_id WHERE s.empresa_id = ? ORDER BY s.unido').bind(e.id).all()
  return {
    empresa: { id: e.id, nombre: e.nombre, esMatriz: e.matriz_id === t.id, autoAprobar: !!e.auto_aprobar },
    sucursales: (results || []).map(x => ({ id: x.id, nombre: x.nombre || 'Taller', yo: x.id === t.id, matriz: x.id === e.matriz_id, plan: x.plan, estado: x.estado, visto: x.visto, pagadoHasta: x.pagado_hasta })),
    solicitud: null,
  }
}

async function nuevoCodigo(env, empresaId, por) {
  const codigo = randomCode()
  await env.DB.prepare('INSERT INTO invitaciones (codigo, empresa_id, creado_por, expira) VALUES (?, ?, ?, ?)').bind(codigo, empresaId, por, new Date(Date.now() + 48 * 3600e3).toISOString()).run()
  return codigo
}

export async function unirTaller(env, empresaId, tallerId) {
  await env.DB.prepare('INSERT INTO sucursales (taller_id, empresa_id) VALUES (?, ?) ON CONFLICT(taller_id) DO UPDATE SET empresa_id = excluded.empresa_id, unido = excluded.unido').bind(tallerId, empresaId).run()
}

/** Acciones de la app: estado | crear | codigo | unirse */
export async function appEmpresa(env, t, accion, req, { event, json, err }) {
  const b = await req.json().catch(() => ({}))
  if (accion === 'estado') return json(await empresaInfo(env, t))
  if (accion === 'crear') {
    if (t.plan !== 'empresarial') return err(403, 'Las sucursales conectadas son del plan Empresarial. Cambie de plan en «Mi suscripción».')
    if (await empresaDe(env, t.id)) return err(409, 'Este taller ya pertenece a una empresa.')
    const nombre = str(b.nombre, 120)
    if (nombre.length < 2) return err(400, 'Escriba el nombre de la empresa.')
    const id = 'emp_' + crypto.randomUUID().replace(/-/g, '').slice(0, 16)
    await env.DB.prepare('INSERT INTO empresas (id, nombre, matriz_id) VALUES (?, ?, ?)').bind(id, nombre, t.id).run()
    await unirTaller(env, id, t.id)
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
    const codigo = str(b.codigo, 20).toUpperCase().replace(/\s+/g, '')
    const inv = await env.DB.prepare('SELECT * FROM invitaciones WHERE codigo = ?').bind(codigo).first()
    if (!inv || Date.parse(inv.expira) < Date.now()) return err(404, 'El código no existe o ya venció. Pida uno nuevo a la casa matriz.')
    const e = await env.DB.prepare('SELECT * FROM empresas WHERE id = ?').bind(inv.empresa_id).first()
    if (!e) return err(404, 'La empresa ya no existe.')
    await env.DB.prepare('UPDATE invitaciones SET usos = usos + 1 WHERE codigo = ?').bind(codigo).run()
    if (e.auto_aprobar) {
      await unirTaller(env, e.id, t.id)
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
  const { results: nombres } = await env.DB.prepare('SELECT t.id, t.nombre FROM sucursales s JOIN talleres t ON t.id = s.taller_id WHERE s.empresa_id = ?').bind(e.id).all()
  const nom = Object.fromEntries((nombres || []).map(x => [x.id, x.nombre || 'Sucursal']))
  return json({
    cambios: rows.filter(r => r.origen !== t.id).map(r => ({ tipo: r.tipo, id: r.id, origen: r.origen, sucursal: nom[r.origen] || 'Sucursal', data: JSON.parse(r.data || '{}'), actualizado: r.actualizado, borrado: !!r.borrado })),
    hasta, mas: rows.length === MAX_LOTE,
  })
}

// ------------------------------- panel -------------------------------
export async function adminEmpresas(env) {
  const { results: es } = await env.DB.prepare('SELECT * FROM empresas ORDER BY creado DESC').all()
  const { results: ss } = await env.DB.prepare('SELECT s.empresa_id, t.id, t.nombre, t.plan, t.estado FROM sucursales s JOIN talleres t ON t.id = s.taller_id ORDER BY s.unido').all()
  const { results: sol } = await env.DB.prepare("SELECT s.id, s.empresa_id, s.taller_id, s.creado, t.nombre AS taller, e.nombre AS empresa FROM solicitudes s JOIN talleres t ON t.id = s.taller_id JOIN empresas e ON e.id = s.empresa_id WHERE s.estado = 'pendiente' ORDER BY s.id").all()
  const { results: cnt } = await env.DB.prepare('SELECT empresa_id, tipo, COUNT(*) n FROM sync_registros WHERE borrado = 0 GROUP BY empresa_id, tipo').all()
  return {
    empresas: (es || []).map(e => ({
      id: e.id, nombre: e.nombre, matrizId: e.matriz_id, autoAprobar: !!e.auto_aprobar, creado: e.creado,
      sucursales: (ss || []).filter(s => s.empresa_id === e.id).map(s => ({ id: s.id, nombre: s.nombre, plan: s.plan, estado: s.estado })),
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
    return json({ ok: true })
  }
  if (m && method === 'POST' && b.codigo) return json({ codigo: await nuevoCodigo(env, m[1], 'panel') })
  m = path.match(/^\/empresas\/(emp_\w+)\/talleres\/([\w-]{8,80})$/)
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
