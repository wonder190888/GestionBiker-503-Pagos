// v61.53.4 — ACUERDO DE SERVICIO FIRMADO EN LÍNEA.
// El dueño lo crea desde el panel (precio y condiciones) y manda el enlace. El cliente abre
//   /acuerdo/<número>?k=<clave>
// lo lee, llena sus datos (nombre completo, DUI, dirección, teléfono, correo), marca «Leí y acepto»
// y firma con el dedo. Queda guardado con fecha, hora e IP; ya no se puede cambiar. Los dos reciben
// el enlace del acuerdo firmado por correo. El proveedor firma con la firma guardada en el panel.
import { b64urlFromBytes, signLicense } from './crypto.js'
import { getConfig, origenRecibos } from './recibos.js'

const enc = new TextEncoder()
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const money = n => '$' + (Math.round(Number(n || 0) * 100) / 100).toFixed(2)
const fecha = iso => { try { return new Date(iso).toLocaleString('es-SV', { dateStyle: 'long', timeStyle: 'short', timeZone: 'America/El_Salvador' }) } catch { return String(iso || '') } }
const str = (v, n) => String(v ?? '').trim().slice(0, n)

async function clave(env, id) {
  const k = await crypto.subtle.importKey('raw', enc.encode('acuerdo|' + String(env.LICENSE_PRIVATE_KEY || env.ADMIN_PASSWORD || '')), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return b64urlFromBytes(await crypto.subtle.sign('HMAC', k, enc.encode(String(id)))).slice(0, 22)
}
export async function acuerdoUrl(env, id) { return `${origenRecibos(env)}/acuerdo/${id}?k=${await clave(env, id)}` }

const num = (v, def, min, max) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= min && n <= max ? n : def }

/** Panel: POST /admin/api/talleres/:id/acuerdo (crear) · GET (lista del taller). */
export async function adminAcuerdo(env, req, tallerId, json, err) {
  const t = await env.DB.prepare('SELECT id, nombre, email, telefono FROM talleres WHERE id = ?').bind(tallerId).first()
  if (!t) return err(404, 'Taller no encontrado.')
  if (req.method === 'GET') {
    const { results } = await env.DB.prepare('SELECT id, creado, estado, firmado, terminos, cliente FROM contratos WHERE taller_id = ? ORDER BY id DESC LIMIT 20').bind(tallerId).all()
    return json({ acuerdos: await Promise.all((results || []).map(async c => ({ id: c.id, creado: c.creado, estado: c.estado, firmado: c.firmado, terminos: JSON.parse(c.terminos || '{}'), cliente: JSON.parse(c.cliente || '{}'), url: await acuerdoUrl(env, c.id) }))) })
  }
  const b = await req.json().catch(() => ({}))
  if (b.anular) { await env.DB.prepare("UPDATE contratos SET estado = 'anulado' WHERE id = ? AND taller_id = ? AND estado = 'pendiente'").bind(Number(b.anular), tallerId).run(); return json({ ok: true }) }
  const terminos = {
    precio: Math.max(0, Math.round(Number(b.precio || 0) * 100) / 100),
    cambios: num(b.cambios, 2, 0, 99),
    atraso: num(b.atraso, 5, 0, 60),
    aviso: num(b.aviso, 15, 0, 180),
    inicio: /^\d{4}-\d{2}-\d{2}$/.test(String(b.inicio || '')) ? String(b.inicio) : new Date().toISOString().slice(0, 10),
    incluye: str(b.incluye, 600),
    taller: t.nombre || '',
  }
  if (!(terminos.precio > 0)) return err(400, 'Ponga el precio mensual.')
  const r = await env.DB.prepare('INSERT INTO contratos (taller_id, terminos) VALUES (?, ?)').bind(tallerId, JSON.stringify(terminos)).run()
  const id = Number(r.meta && r.meta.last_row_id)
  const url = await acuerdoUrl(env, id)
  await env.DB.prepare('INSERT INTO eventos (taller_id, tipo, detalle) VALUES (?, ?, ?)').bind(tallerId, 'acuerdo', `Se creó el acuerdo de servicio N.º ${id} (${money(terminos.precio)} al mes) para firmar en línea.`).run().catch(() => {})
  const mensaje = `Hola, ${t.nombre || ''}. Le comparto el acuerdo de servicio de GestionBiker para que lo lea, llene sus datos y lo firme desde su celular: ${url}`
  return json({ ok: true, id, url, mensaje, telefono: t.telefono || '' })
}

function textoAcuerdo(T, prov, cli) {
  const b = (v, ph = '______________') => v ? `<b>${esc(v)}</b>` : ph
  return `
<h2>Partes y objeto</h2>
<p>${b(prov.nombre)}, persona natural, con DUI ${b(prov.dui)}, de San Juan Opico, La Libertad, El Salvador (el PROVEEDOR), le da al negocio ${b(cli.negocio || T.taller)} (el CLIENTE), representado por ${b(cli.nombre)}, con DUI ${b(cli.dui)} y dirección ${b(cli.direccion)}, el uso de la aplicación GestionBiker y su mantenimiento, a cambio de un pago mensual.</p>
<h2>Qué incluye el servicio</h2>
<ol><li>Uso de GestionBiker en el taller, con sus funciones y actualizaciones.</li><li>Soporte por WhatsApp o llamada cuando algo no funcione.</li><li>Arreglos de fallas de la app sin costo extra.</li><li>Cambios o funciones nuevas que pida el taller, hasta <b>${T.cambios}</b> por mes. Un cambio grande se platica antes y puede cobrarse aparte, siempre con acuerdo de los dos.</li><li>Los datos del taller son del taller. El proveedor no los comparte ni los ve sin permiso del administrador.</li>${T.incluye ? `<li>${esc(T.incluye)}</li>` : ''}</ol>
<h2>Pago</h2>
<p>El cliente paga <b>${money(T.precio)}</b> al mes, por adelantado. El día de pago de cada mes es el mismo día del mes en que se recibió el primer pago.</p>
<ul><li>Forma de pago: efectivo, transferencia o tarjeta por el enlace de la app.</li><li>Cada pago tiene su recibo electrónico, que le llega al correo del cliente.</li><li>Si el pago se atrasa más de <b>${T.atraso}</b> días, la app se puede pausar hasta que se ponga al día. Los datos no se borran.</li></ul>
<h2>Duración y cancelación</h2>
<p>El acuerdo empieza el <b>${esc(T.inicio)}</b> y se renueva solo cada mes.</p>
<ul><li>Cualquiera de los dos lo puede terminar avisando con <b>${T.aviso}</b> días de anticipación.</li><li>Si se termina, el proveedor le entrega al taller un respaldo con todos sus datos.</li><li>Lo ya pagado no se devuelve, pero el taller puede usar la app hasta el final del mes pagado.</li><li>Si cambia el precio, se avisa con un mes de anticipación.</li></ul>`
}

const CSS = `body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f3f4f6;margin:0;padding:16px;color:#111}
.d{max-width:720px;margin:0 auto;background:#fff;border-radius:14px;padding:24px;box-shadow:0 2px 12px #0001}
h1{font-size:21px;margin:0 0 4px}h2{font-size:16px;margin:20px 0 6px}p,li{font-size:15px;line-height:1.5}.m{color:#6b7280;font-size:13px}
label{display:block;font-size:13px;color:#374151;margin-top:10px}input{width:100%;box-sizing:border-box;padding:11px;border:1px solid #d1d5db;border-radius:10px;font-size:16px}
canvas{width:100%;height:170px;border:2px dashed #9ca3af;border-radius:10px;touch-action:none;background:#fff}
button{padding:12px 18px;border:0;border-radius:10px;font-size:16px;background:#111;color:#fff}.g{background:#16a34a}.s{background:#e5e7eb;color:#111}
.fs{display:flex;gap:20px;flex-wrap:wrap;margin-top:24px}.fs>div{flex:1;min-width:220px;text-align:center}.fs img{max-height:90px;max-width:100%}
.l{border-top:1px solid #111;padding-top:4px;font-size:14px}.err{color:#b91c1c;font-size:14px;margin-top:8px}
@media print{body{background:#fff;padding:0}.d{box-shadow:none}.np{display:none}}`

/** Página pública del acuerdo: para firmar (pendiente) o para ver/imprimir (firmado). */
export async function paginaAcuerdo(env, req, id) {
  const u = new URL(req.url)
  const n = Number(id)
  const no = () => new Response('Acuerdo no encontrado.', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } })
  if (!Number.isInteger(n) || n <= 0 || u.searchParams.get('k') !== await clave(env, n)) return no()
  const c = await env.DB.prepare('SELECT * FROM contratos WHERE id = ?').bind(n).first()
  if (!c || c.estado === 'anulado') return no()
  const T = JSON.parse(c.terminos || '{}'), cli = JSON.parse(c.cliente || '{}')
  const prov = { nombre: (await getConfig(env, 'firma_nombre')) || 'Carlos Maravilla', dui: await getConfig(env, 'dueno_dui') }
  const firmaProv = await getConfig(env, 'firma')
  const firmado = c.estado === 'firmado'
  const waDueno = String(await getConfig(env, 'dueno_whatsapp') || '').replace(/[^0-9]/g, '')
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>Acuerdo de servicio N.º ${n} · GestionBiker</title><style>${CSS}</style></head><body><div class="d">
<h1>Acuerdo de servicio GestionBiker</h1><div class="m">Acuerdo N.º ${String(n).padStart(5, '0')}${firmado ? ` · Firmado el ${esc(fecha(c.firmado))}` : ' · Pendiente de firma'}</div>
${textoAcuerdo(T, prov, cli)}
${firmado ? `<div class="fs"><div>${firmaProv ? `<img src="${firmaProv}" alt="Firma del proveedor">` : '<div style="height:60px"></div>'}<div class="l">${esc(prov.nombre)}<br><span class="m">Proveedor</span></div></div>
<div><img src="${c.firma_cliente}" alt="Firma del cliente"><div class="l">${esc(cli.nombre)}<br><span class="m">Cliente · DUI ${esc(cli.dui)}</span></div></div></div>
<p class="m" style="margin-top:18px">Firmado electrónicamente el ${esc(fecha(c.firmado))} desde la dirección IP ${esc(c.ip)}. Datos del cliente: ${esc(cli.telefono || '')} ${esc(cli.email || '')}. Este enlace es la constancia del acuerdo: solo el servicio de licencias de GestionBiker lo puede generar y ya no se puede cambiar.</p>
<div class="np" style="text-align:center;margin-top:12px;display:flex;gap:8px;justify-content:center;flex-wrap:wrap"><button onclick="print()">Imprimir o guardar en PDF</button><a href="https://wa.me/${waDueno}?text=${encodeURIComponent('Acuerdo de servicio GestionBiker N.º ' + String(n).padStart(5, '0') + ' firmado: ' + u.origin + u.pathname + u.search)}" target="_blank" rel="noopener"><button type="button" class="g">Enviar por WhatsApp</button></a></div>`
: `<form id="f" class="np" style="margin-top:22px;border-top:1px solid #e5e7eb;padding-top:14px"><h2>Sus datos</h2>
<label>Nombre del negocio</label><input name="negocio" required maxlength="120" value="${esc(T.taller)}">
<label>Nombre completo del representante del taller</label><input name="nombre" required maxlength="120" autocomplete="name">
<label>Número de DUI</label><input name="dui" required maxlength="12" inputmode="numeric" placeholder="00000000-0">
<label>Dirección del taller</label><input name="direccion" required maxlength="200" autocomplete="street-address">
<label>Teléfono</label><input name="telefono" maxlength="30" inputmode="tel" autocomplete="tel">
<label>Correo (ahí le llega la copia firmada)</label><input name="email" type="email" maxlength="120" autocomplete="email">
<h2>Su firma</h2><p class="m">Firme con el dedo dentro del recuadro.</p><canvas id="c"></canvas>
<div style="margin-top:6px"><button type="button" class="s" id="borr">Borrar firma</button></div>
<label style="display:flex;gap:8px;align-items:flex-start;font-size:15px;margin-top:14px"><input type="checkbox" id="ok" style="width:auto;margin-top:3px"> Leí el acuerdo y estoy de acuerdo con lo que dice.</label>
<div class="err" id="e"></div><div style="margin-top:12px"><button class="g" id="env">Firmar el acuerdo</button></div></form>
<script>
const c=document.getElementById('c'),x=c.getContext('2d');let on=false,pinto=false;
function fit(){const r=c.getBoundingClientRect(),img=pinto?c.toDataURL():null;c.width=r.width*2;c.height=r.height*2;x.lineWidth=5;x.lineCap='round';x.strokeStyle='#111';if(img){const i=new Image();i.onload=()=>x.drawImage(i,0,0,c.width,c.height);i.src=img}}fit();addEventListener('resize',fit);
const p=e=>{const r=c.getBoundingClientRect();return[(e.clientX-r.left)*c.width/r.width,(e.clientY-r.top)*c.height/r.height]};
c.onpointerdown=e=>{on=true;pinto=true;c.setPointerCapture(e.pointerId);const[a,b]=p(e);x.beginPath();x.moveTo(a,b)};c.onpointermove=e=>{if(!on)return;const[a,b]=p(e);x.lineTo(a,b);x.stroke()};c.onpointerup=()=>on=false;
document.getElementById('borr').onclick=()=>{x.clearRect(0,0,c.width,c.height);pinto=false};
document.getElementById('f').onsubmit=async ev=>{ev.preventDefault();const E=document.getElementById('e');E.textContent='';
 if(!pinto){E.textContent='Falta su firma.';return}if(!document.getElementById('ok').checked){E.textContent='Marque que leyó y acepta el acuerdo.';return}
 const d=Object.fromEntries(new FormData(ev.target));const s=document.createElement('canvas');s.width=600;s.height=Math.round(600*c.height/c.width);s.getContext('2d').drawImage(c,0,0,s.width,s.height);d.firma=s.toDataURL('image/png');
 const B=document.getElementById('env');B.disabled=true;B.textContent='Firmando…';
 const r=await fetch(location.pathname+location.search,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(d)});const j=await r.json().catch(()=>({}));
 if(r.ok)location.reload();else{E.textContent=j.error||'No se pudo firmar. Intente de nuevo.';B.disabled=false;B.textContent='Firmar el acuerdo'}};
</script>`}
</div></body></html>`
  return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY' } })
}

/** POST a la misma dirección: el cliente firma. Una sola vez. */
export async function firmarAcuerdo(env, req, id) {
  const u = new URL(req.url)
  const n = Number(id)
  const J = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json' } })
  if (!Number.isInteger(n) || n <= 0 || u.searchParams.get('k') !== await clave(env, n)) return J({ error: 'Acuerdo no encontrado.' }, 404)
  const c = await env.DB.prepare('SELECT * FROM contratos WHERE id = ?').bind(n).first()
  if (!c || c.estado !== 'pendiente') return J({ error: 'Este acuerdo ya fue firmado o ya no está disponible.' }, 409)
  const b = await req.json().catch(() => ({}))
  const cli = { negocio: str(b.negocio, 120), nombre: str(b.nombre, 120), dui: str(b.dui, 12), direccion: str(b.direccion, 200), telefono: str(b.telefono, 30), email: str(b.email, 120) }
  if (cli.negocio.length < 2) return J({ error: 'Escriba el nombre del negocio.' }, 400)
  if (cli.nombre.length < 5) return J({ error: 'Escriba su nombre completo.' }, 400)
  if (!/^\d{8}-?\d$/.test(cli.dui)) return J({ error: 'El DUI debe tener 9 números (00000000-0).' }, 400)
  if (cli.direccion.length < 5) return J({ error: 'Escriba la dirección del taller.' }, 400)
  if (cli.email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cli.email)) return J({ error: 'Revise el correo.' }, 400)
  if (cli.dui.length === 9) cli.dui = cli.dui.slice(0, 8) + '-' + cli.dui.slice(8)
  const firma = String(b.firma || '')
  if (!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(firma) || firma.length > 400_000 || firma.length < 500) return J({ error: 'Falta su firma.' }, 400)
  const ip = req.headers.get('cf-connecting-ip') || ''
  const r = await env.DB.prepare("UPDATE contratos SET estado = 'firmado', cliente = ?, firma_cliente = ?, firmado = ?, ip = ? WHERE id = ? AND estado = 'pendiente'")
    .bind(JSON.stringify(cli), firma, new Date().toISOString(), ip, n).run()
  if (!(r.meta && r.meta.changes)) return J({ error: 'Este acuerdo ya fue firmado.' }, 409)
  await env.DB.prepare('INSERT INTO eventos (taller_id, tipo, detalle) VALUES (?, ?, ?)').bind(c.taller_id, 'acuerdo', `${cli.nombre} (DUI ${cli.dui}) FIRMÓ el acuerdo de servicio N.º ${n}.`).run().catch(() => {})
  // Copias por correo (cliente y dueño) con el enlace del acuerdo firmado.
  const url = await acuerdoUrl(env, n)
  const dueno = await getConfig(env, 'dueno_correo')
  for (const to of [cli.email, dueno].filter(e => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e || ''))) {
    try {
      const token = await signLicense(env, { v: 'correo', to, asunto: `Acuerdo de servicio GestionBiker N.º ${String(n).padStart(5, '0')} firmado`, texto: `El acuerdo de servicio de GestionBiker quedó firmado por ${cli.nombre} (DUI ${cli.dui}) el ${fecha(new Date().toISOString())}.\n\nPuede verlo, imprimirlo o guardarlo en PDF aquí: ${url}`, exp: Date.now() + 10 * 60_000 })
      const f = env.__fetch || fetch
      await Promise.race([f(String(env.CLOUD_URL || 'https://app.gestionbiker.com').replace(/\/+$/, '') + '/api/correo-servicio', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }) }), new Promise(res => setTimeout(res, 8000))])
    } catch {}
  }
  return J({ ok: true })
}
