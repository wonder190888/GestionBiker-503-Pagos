-- Servicio de licencias de Gestion Biker (Cloudflare D1). Se aplica con
-- «wrangler d1 execute ... --file worker/schema.sql» en cada despliegue:
-- todo es CREATE ... IF NOT EXISTS, así que repetirlo no borra nada.

CREATE TABLE IF NOT EXISTS talleres (
  id TEXT PRIMARY KEY,                 -- installId de la instalación de Gestion Biker
  nombre TEXT NOT NULL DEFAULT '',
  telefono TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  version TEXT NOT NULL DEFAULT '',
  plan TEXT NOT NULL DEFAULT 'basico', -- basico | intermedio | profesional | empresarial
  precio REAL,                         -- precio mensual propio del taller (NULL = el del plan)
  extras TEXT NOT NULL DEFAULT '{}',   -- usuarios extra: {"admins":0,"mecanicos":1,...}
  costo_extras REAL NOT NULL DEFAULT 0,-- lo que se suma al mes por los extras
  secret_hash TEXT NOT NULL DEFAULT '',-- SHA-256 del secreto de la instalación
  estado TEXT NOT NULL DEFAULT 'nuevo',-- nuevo | suscrito | cancelado | manual | suspendido
  wompi_enlace_id TEXT NOT NULL DEFAULT '',
  wompi_enlace_url TEXT NOT NULL DEFAULT '',
  wompi_monto REAL NOT NULL DEFAULT 0,
  wompi_suscripcion_id TEXT NOT NULL DEFAULT '',
  wompi_estado INTEGER,
  pagos_contados INTEGER NOT NULL DEFAULT 0,
  inicio_suscripcion TEXT,
  pagado_hasta TEXT,                   -- ISO: hasta cuándo puede usar la app
  alerta TEXT NOT NULL DEFAULT '',     -- aviso para el dueño (p. ej. cobro después de cancelar)
  notas TEXT NOT NULL DEFAULT '',
  creado TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  visto TEXT,
  revisado TEXT
);

-- Opciones que Soporte cambia DENTRO de la app (PLUS de WhatsApp, asistente, dispositivos,
-- roles). Tabla aparte para no tener que alterar «talleres».
CREATE TABLE IF NOT EXISTS taller_opciones (
  taller_id TEXT PRIMARY KEY,
  data TEXT NOT NULL DEFAULT '{}',
  actualizado TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS pagos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  taller_id TEXT NOT NULL,
  fecha TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  monto REAL NOT NULL DEFAULT 0,
  fuente TEXT NOT NULL DEFAULT 'wompi', -- wompi | manual
  referencia TEXT NOT NULL DEFAULT '',
  nota TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS pagos_taller ON pagos(taller_id, fecha);

CREATE TABLE IF NOT EXISTS eventos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  fecha TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  taller_id TEXT NOT NULL DEFAULT '',
  tipo TEXT NOT NULL,
  detalle TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS eventos_fecha ON eventos(fecha);

CREATE TABLE IF NOT EXISTS config (
  clave TEXT PRIMARY KEY,
  valor TEXT NOT NULL
);

-- ============================ EMPRESAS (sucursales) ============================
CREATE TABLE IF NOT EXISTS empresas (
  id TEXT PRIMARY KEY,
  nombre TEXT NOT NULL,
  matriz_id TEXT NOT NULL DEFAULT '',
  auto_aprobar INTEGER NOT NULL DEFAULT 0,
  creado TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS sucursales (
  taller_id TEXT PRIMARY KEY,
  empresa_id TEXT NOT NULL,
  unido TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS sucursales_empresa ON sucursales(empresa_id);
CREATE TABLE IF NOT EXISTS invitaciones (
  codigo TEXT PRIMARY KEY,
  empresa_id TEXT NOT NULL,
  creado_por TEXT NOT NULL DEFAULT '',
  expira TEXT NOT NULL,
  usos INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS solicitudes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  empresa_id TEXT NOT NULL,
  taller_id TEXT NOT NULL,
  estado TEXT NOT NULL DEFAULT 'pendiente', -- pendiente | aprobada | rechazada
  creado TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  resuelto TEXT
);
-- Datos compartidos entre las sucursales de una empresa (el último cambio gana).
CREATE TABLE IF NOT EXISTS sync_registros (
  empresa_id TEXT NOT NULL,
  tipo TEXT NOT NULL,          -- cliente | moto | orden
  id TEXT NOT NULL,
  origen TEXT NOT NULL,        -- taller que hizo el último cambio
  data TEXT NOT NULL DEFAULT '{}',
  actualizado TEXT NOT NULL,
  borrado INTEGER NOT NULL DEFAULT 0,
  seq INTEGER NOT NULL,
  PRIMARY KEY (empresa_id, tipo, id)
);
CREATE INDEX IF NOT EXISTS sync_seq ON sync_registros(empresa_id, seq);

-- ===================== v2: condiciones de cada empresa y datos de sucursal =====================
-- Lo que el dueño acordó con cada empresa del plan Empresarial (el precio NO se publica).
CREATE TABLE IF NOT EXISTS empresa_condiciones (
  empresa_id TEXT PRIMARY KEY,
  max_sucursales INTEGER,                      -- NULL = sin límite definido todavía
  forma_pago TEXT NOT NULL DEFAULT 'sucursal', -- sucursal (cada una paga la suya) | unico (la casa matriz paga todas)
  precio_base REAL NOT NULL DEFAULT 0,         -- lo que paga la empresa al mes además de las sucursales
  precio_sucursal REAL NOT NULL DEFAULT 0,     -- lo que paga al mes cada sucursal
  actualizado TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
-- Nombre propio de cada sucursal (aparte del nombre de la empresa) y su código dentro de la empresa.
CREATE TABLE IF NOT EXISTS sucursal_datos (
  taller_id TEXT PRIMARY KEY,
  nombre TEXT NOT NULL DEFAULT '',
  codigo TEXT NOT NULL DEFAULT '',
  direccion TEXT NOT NULL DEFAULT '',
  telefono TEXT NOT NULL DEFAULT ''
);

-- Papelera del panel: talleres eliminados que se pueden restaurar; se borran solos a los 30 días.
CREATE TABLE IF NOT EXISTS papelera (taller_id TEXT PRIMARY KEY, borrado TEXT NOT NULL);

-- v61.53 Chat con soporte (visitantes de la página y talleres desde el programa)
CREATE TABLE IF NOT EXISTS chat_conv (id TEXT PRIMARY KEY, token_hash TEXT, origen TEXT NOT NULL, taller_id TEXT, nombre TEXT NOT NULL DEFAULT '', contacto TEXT NOT NULL DEFAULT '', usuario TEXT NOT NULL DEFAULT '', creado TEXT NOT NULL, actualizado TEXT NOT NULL, sin_leer INTEGER NOT NULL DEFAULT 0, sin_leer_cliente INTEGER NOT NULL DEFAULT 0, cerrado INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS chat_msg (id INTEGER PRIMARY KEY AUTOINCREMENT, conv_id TEXT NOT NULL, de TEXT NOT NULL, texto TEXT NOT NULL, creado TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS chat_msg_conv ON chat_msg(conv_id, id);
CREATE INDEX IF NOT EXISTS chat_conv_taller ON chat_conv(taller_id);

-- v61.53.3 — PRIMER MES COBRADO AL MOMENTO. Wompi hace el primer cobro de una suscripción
-- un mes DESPUÉS de suscribirse, así que el primer mes se cobra con un enlace de pago único.
-- base = desde cuándo cuentan los meses pagados (fin de la prueba o el día del pago);
-- unicos = meses pagados con enlace único (primer mes y meses atrasados).
-- pagado_hasta = base + (cobros de la suscripción + unicos) meses.
CREATE TABLE IF NOT EXISTS cobro_base (
  taller_id TEXT PRIMARY KEY,
  base TEXT NOT NULL,
  unicos INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS enlaces_unicos (
  enlace_id TEXT PRIMARY KEY,           -- idEnlace de Wompi
  taller_id TEXT NOT NULL,
  tipo TEXT NOT NULL DEFAULT 'primer',  -- primer | mes
  monto REAL NOT NULL DEFAULT 0,
  url TEXT NOT NULL DEFAULT '',
  token TEXT NOT NULL DEFAULT '',       -- para la página de regreso después de pagar
  base_propuesta TEXT,                  -- fin de la prueba que mandó la app (solo primer mes)
  creado TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  pagado_ref TEXT,                      -- IdTransaccion aprobada (no se procesa dos veces)
  pagado_en TEXT
);
CREATE INDEX IF NOT EXISTS enlaces_unicos_taller ON enlaces_unicos(taller_id, creado);
CREATE UNIQUE INDEX IF NOT EXISTS enlaces_unicos_token ON enlaces_unicos(token);

-- v61.53.4 — Talleres BORRADOS DEFINITIVAMENTE desde el panel: su instalación ya no puede volver a
-- registrarse sola (la nube libera su dirección al recibir la respuesta 410).
CREATE TABLE IF NOT EXISTS borrados (
  install_id TEXT PRIMARY KEY,
  fecha TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- v61.53.4 — Hasta cuándo va la PRUEBA de cada taller (la manda su app): el panel muestra «En prueba» y la fecha.
CREATE TABLE IF NOT EXISTS taller_prueba (
  taller_id TEXT PRIMARY KEY,
  hasta TEXT NOT NULL,
  actualizado TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- v61.53.4 — Fin de la prueba PUESTO POR EL DUEÑO desde el panel (manda sobre la prueba de la app).
CREATE TABLE IF NOT EXISTS prueba_forzada (
  taller_id TEXT PRIMARY KEY,
  hasta TEXT NOT NULL,
  puesto TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- v61.53.4 — Acuerdos de servicio firmados en línea (el cliente llena sus datos y firma con el dedo).
CREATE TABLE IF NOT EXISTS contratos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  taller_id TEXT NOT NULL,
  creado TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  terminos TEXT NOT NULL DEFAULT '{}',
  estado TEXT NOT NULL DEFAULT 'pendiente', -- pendiente | firmado | anulado
  cliente TEXT NOT NULL DEFAULT '{}',
  firma_cliente TEXT NOT NULL DEFAULT '',
  firmado TEXT,
  ip TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS contratos_taller ON contratos(taller_id);
