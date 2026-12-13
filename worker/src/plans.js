// Planes de Gestion Biker: precio mensual de fábrica y topes de usuarios.
// El dueño los cambia desde su panel (se guardan en la tabla config, clave «planes»);
// a cada taller además le puede poner su propio precio y usuarios extra.
export const PLAN_KEYS = ['basico', 'intermedio', 'profesional', 'empresarial']

export const DEFAULT_PLANS = {
  basico: { nombre: 'Básico', nivel: 1, precio: 15, admins: 1, mecanicos: 2, encargados: 0, rolesExtra: 0 },
  intermedio: { nombre: 'Intermedio', nivel: 2, precio: 25, admins: 1, mecanicos: 3, encargados: 1, rolesExtra: 0 },
  profesional: { nombre: 'Profesional', nivel: 3, precio: 40, admins: 2, mecanicos: 4, encargados: 2, rolesExtra: 2 },
  empresarial: { nombre: 'Empresarial', nivel: 4, precio: 45, admins: 2, mecanicos: 5, encargados: 3, rolesExtra: 3 },
}

export const CAP_KEYS = ['admins', 'mecanicos', 'encargados', 'rolesExtra']

/** Edición guardada en Gestion Biker → plan de este servicio. */
export function planFromEdition(ed) {
  const v = String(ed || '').toLowerCase()
  if (v === 'basica' || v === 'basico') return 'basico'
  if (v === 'intermedia' || v === 'intermedio') return 'intermedio'
  if (v === 'empresarial') return 'empresarial'
  return 'profesional'
}

const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d)
const int0 = (v, max = 999) => Math.max(0, Math.min(max, Math.round(num(v, 0))))

/** Mezcla lo guardado con lo de fábrica y valida. */
export function normalizePlans(saved) {
  const out = {}
  for (const k of PLAN_KEYS) {
    const d = DEFAULT_PLANS[k]
    const s = (saved && typeof saved === 'object' && saved[k]) || {}
    out[k] = {
      nombre: d.nombre,
      nivel: d.nivel,
      precio: Math.max(0, Math.round(num(s.precio, d.precio) * 100) / 100),
      admins: int0(s.admins ?? d.admins, 50),
      mecanicos: int0(s.mecanicos ?? d.mecanicos, 200),
      encargados: int0(s.encargados ?? d.encargados, 50),
      rolesExtra: int0(s.rolesExtra ?? d.rolesExtra, 50),
    }
  }
  return out
}

export function normalizeExtras(e) {
  const o = {}
  const src = e && typeof e === 'object' ? e : {}
  for (const k of CAP_KEYS) o[k] = int0(src[k], 200)
  return o
}

/** Precio mensual de un taller: el suyo (o el del plan) + el costo de los extras. */
export function effectivePrice(taller, plans) {
  const p = plans[taller.plan] || plans.basico
  const base = taller.precio === null || taller.precio === undefined || taller.precio === '' ? p.precio : num(taller.precio, p.precio)
  return Math.round((base + num(taller.costo_extras, 0)) * 100) / 100
}

/** Topes del taller: los del plan + los extra que puso Soporte. */
export function effectiveCaps(taller, plans) {
  const p = plans[taller.plan] || plans.basico
  let ex = {}
  try { ex = normalizeExtras(typeof taller.extras === 'string' ? JSON.parse(taller.extras || '{}') : taller.extras) } catch { ex = normalizeExtras({}) }
  const caps = {}
  for (const k of CAP_KEYS) caps[k] = p[k] + ex[k]
  return caps
}
