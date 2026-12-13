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
