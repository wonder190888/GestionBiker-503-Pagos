// Panel del dueño (una sola página, sin librerías). Se sirve en /admin.
export const PANEL_HTML = `<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>Licencias · Gestion Biker +503</title>
<style>
:root{--bg:#0b1220;--card:#121b2e;--line:#22304d;--text:#e8eefc;--muted:#9fb0d0;--ok:#00c853;--warn:#ffb300;--bad:#ff5252;--blue:#2f7bff}
*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:var(--bg);color:var(--text);font-size:14px}
header{display:flex;align-items:center;gap:12px;padding:14px 18px;border-bottom:1px solid var(--line);background:#0d1526;position:sticky;top:0;z-index:5}
header h1{font-size:17px;margin:0;flex:1}main{max-width:1200px;margin:0 auto;padding:18px}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px;margin-bottom:16px}
.card h2{font-size:15px;margin:0 0 12px}.muted{color:var(--muted)}.small{font-size:12px}
table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:8px 6px;border-bottom:1px solid var(--line);vertical-align:top}
th{color:var(--muted);font-weight:600;font-size:12px}tr.click{cursor:pointer}tr.click:hover{background:#17223a}
input,select,textarea{background:#0d1526;color:var(--text);border:1px solid #2b3c60;border-radius:8px;padding:7px 9px;font:inherit;width:100%}
button{background:#1d2a45;color:var(--text);border:1px solid #2b3c60;border-radius:8px;padding:8px 12px;font:inherit;cursor:pointer}
button.primary{background:var(--blue);border-color:var(--blue)}button.danger{background:#5a1d24;border-color:#7d2a33}
button:disabled{opacity:.5;cursor:default}
.pill{display:inline-block;padding:2px 8px;border-radius:99px;font-size:12px;border:1px solid var(--line)}
.p-suscrito{background:#0f3d22;border-color:#1c6b3d}.p-cancelado{background:#4a1f24}.p-suspendido{background:#4a1f24}.p-manual{background:#3d3410}.p-nuevo{background:#1d2a45}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px}.row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.alert{padding:10px 12px;border-radius:10px;background:#3d3410;border:1px solid #6b5a1c;margin:8px 0}.alert.bad{background:#4a1f24;border-color:#7d2a33}.alert.ok{background:#0f3d22;border-color:#1c6b3d}
dialog{background:var(--card);color:var(--text);border:1px solid var(--line);border-radius:14px;max-width:640px;width:95%;padding:18px}
dialog::backdrop{background:rgba(0,0,0,.6)}label{display:block;font-size:12px;color:var(--muted);margin:8px 0 3px}
#login{max-width:360px;margin:12vh auto}.right{text-align:right}.mono{font-family:ui-monospace,Consolas,monospace;font-size:12px}
.tabs{display:flex;gap:6px;margin-bottom:12px}.tabs button.on{background:var(--blue);border-color:var(--blue)}
</style></head><body>
<div id="login" class="card" hidden>
  <h2>Panel de licencias</h2><p class="muted small">Gestion Biker +503 · solo el dueño</p>
  <label>Contraseña</label><input id="pw" type="password" autocomplete="current-password">
  <div id="lerr" class="alert bad" hidden></div>
  <div style="margin-top:12px"><button class="primary" id="lbtn" style="width:100%">Entrar</button></div>
</div>
<div id="app" hidden>
<header><h1>🏍️ Licencias · Gestion Biker +503</h1><span id="wompi" class="pill"></span>
<button id="revisar" title="Consultar Wompi ahora">↻ Revisar cobros</button><button id="salir">Salir</button></header>
<main>
  <div id="avisos"></div>
  <div class="grid" id="resumen" style="margin-bottom:16px"></div>
  <div class="tabs"><button data-t="talleres" class="on">Talleres</button><button data-t="empresas">Empresas</button><button data-t="planes">Planes y precios</button><button data-t="pagos">Cobros</button><button data-t="eventos">Historial</button><button data-t="chat">💬 Chat de soporte <span id="chatn" class="pill" hidden></span></button></div>
  <section id="t-talleres" class="card"><h2>Talleres</h2><input id="buscar" placeholder="Buscar taller…" style="margin-bottom:10px">
    <div style="overflow:auto"><table><thead><tr><th>Taller</th><th>Plan</th><th class="right">Precio/mes</th><th>Estado</th><th>Pagado hasta</th><th class="right">Cobros</th><th>Versión</th><th>Visto</th></tr></thead><tbody id="tt"></tbody></table></div><p id="tver" class="small muted"></p>
    <p class="muted small">Los talleres aparecen solos cuando su Gestion Biker se conecta. Toque uno para ponerle plan, precio propio, usuarios extra, días o suspenderlo.</p>
    <div id="papel"></div></section>
  <section id="t-empresas" class="card" hidden><h2>Empresas con sucursales (plan Empresarial)</h2>
    <p class="muted small">Las sucursales de una empresa comparten clientes, motos e historial de órdenes. El dueño crea la empresa desde su app y las otras sucursales se unen con el código; aquí usted aprueba cada ingreso.</p>
    <div id="esol"></div><div id="elist"></div>
    <div class="card" style="margin:12px 0 0"><b>Crear empresa</b><div class="grid" style="margin-top:6px"><div><label>Nombre</label><input id="enom" placeholder="Nombre de la empresa"></div><div><label>Casa matriz</label><select id="emat"></select></div></div>
    <div class="row" style="margin-top:10px"><button class="primary" id="ecrear">Crear empresa</button><span id="emsg" class="small muted"></span></div></div></section>
  <section id="t-planes" class="card" hidden><h2>Planes y precios de fábrica</h2>
    <p class="muted small">Precio mensual y topes de cada plan. A cada taller le puede poner su propio precio y usuarios extra desde «Talleres».<br><b>Empresarial:</b> su precio NO se muestra en la app (los talleres ven «Precio personalizado según sucursales» y piden cotización). Lo activa usted desde «Talleres» y acuerda las condiciones en «Empresas».</p>
    <div style="overflow:auto"><table><thead><tr><th>Plan</th><th>Precio/mes ($)</th><th>Admins</th><th>Mecánicos</th><th>Encargados</th><th>Roles extra</th></tr></thead><tbody id="tp"></tbody></table></div>
    <div class="row" style="margin-top:12px"><button class="primary" id="gplanes">Guardar planes</button><span id="pmsg" class="muted small"></span></div></section>
  <section id="t-pagos" class="card" hidden><h2>Cobros</h2><div class="card" style="margin:0 0 12px"><b>✍️ Firma de los recibos</b> <span class="small muted">Cada pago tiene su recibo con esta firma. Se manda solo por correo al taller (si tiene correo); por WhatsApp se comparte con el botón de cada cobro.</span><div class="row" style="gap:12px;align-items:flex-end;flex-wrap:wrap;margin-top:8px"><div><label class="small muted">Nombre debajo de la firma</label><br><input id="fnom" placeholder="Carlos Maravilla" style="min-width:220px"></div><div><label class="small muted">Dibuje su firma aquí (con el dedo o el mouse)</label><br><canvas id="fcan" width="360" height="120" style="background:#fff;border-radius:8px;touch-action:none;cursor:crosshair;max-width:100%"></canvas></div><div class="small"><div><img id="fimg" alt="" style="max-height:70px;max-width:220px;background:#fff;border-radius:6px;display:none"></div><label class="small muted">…o suba una foto de su firma</label><br><input type="file" id="ffile" accept="image/png,image/jpeg"></div><div><button type="button" id="fborr">Borrar dibujo</button> <button type="button" id="fguar">Guardar firma</button> <span id="fmsg" class="small muted"></span></div></div></div><div style="overflow:auto"><table><thead><tr><th>Fecha</th><th>Taller</th><th class="right">Monto</th><th>Fuente</th><th>Detalle</th><th>Recibo</th></tr></thead><tbody id="tpg"></tbody></table></div></section>
  <section id="t-eventos" class="card" hidden><h2>Historial</h2><div style="overflow:auto"><table><thead><tr><th>Fecha</th><th>Taller</th><th>Qué pasó</th></tr></thead><tbody id="tev"></tbody></table></div></section>
  <section id="t-chat" class="card" hidden><h2>Chat de soporte</h2>
    <p class="muted small">Mensajes de visitantes de app.gestionbiker.com y de talleres desde el programa. Cada conversación dice quién es: visitante sin taller, taller con suscripción (y su plan) o taller en prueba gratis. Todo se muestra como texto: los mensajes no pueden ejecutar nada.</p>
    <div style="display:flex;gap:12px;flex-wrap:wrap;align-items:flex-start"><div id="clist" style="flex:1 1 300px;min-width:0;max-height:70vh;overflow:auto"></div>
    <div style="flex:2 1 420px;min-width:0"><div id="chead" class="small muted">Elija una conversación.</div><div id="cthread" style="max-height:52vh;overflow:auto;margin:8px 0;display:flex;flex-direction:column;gap:8px"></div>
    <div id="cform" hidden><textarea id="ctext" rows="3" maxlength="1500" placeholder="Escriba su respuesta…" style="width:100%"></textarea><div class="row" style="margin-top:6px"><button class="primary" id="csend">Responder</button><button id="ccerrar"></button><button class="danger" id="cborrar">Borrar conversación</button></div></div></div></div></section>
</main></div>
<dialog id="dlg"><form method="dialog" id="dform" onsubmit="return false"><h2 id="dtitle" style="margin-top:0"></h2><div id="dbody"></div>
<div id="derr" class="alert bad" hidden></div><div id="dok" class="alert ok" hidden></div>
<div class="row" style="justify-content:flex-end;margin-top:14px"><button type="button" id="dclose">Cerrar</button><button type="button" class="primary" id="dsave">Guardar</button></div></form></dialog>
<script>
const $=s=>document.querySelector(s);let S=null,cur=null,tab='talleres';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money=v=>'$'+Number(v||0).toFixed(2);const fdate=v=>v?new Date(v).toLocaleDateString('es-SV',{day:'2-digit',month:'short',year:'numeric'}):'—';
const fdt=v=>v?new Date(v).toLocaleString('es-SV',{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'}):'—';
// v61.53.4: sin suscripción y sin días pagados = está en su PRUEBA (la fecha la manda su app).
function enPrueba(t){return t.estado==='nuevo'&&!t.pagadoHasta&&!!t.pruebaHasta}
function estPill(t){if(enPrueba(t)){const v=Date.parse(t.pruebaHasta)<Date.now();return '<span class="pill" style="background:'+(v?'#7f1d1d':'#1e3a8a')+';color:#fff">'+(v?'Prueba vencida':'En prueba')+'</span>'}return '<span class="pill p-'+t.estado+'">'+(EST[t.estado]||t.estado)+'</span>'}
function hastaDe(t){if(enPrueba(t))return fdate(t.pruebaHasta)+' <span class="small muted">(prueba)</span>';return fdate(t.pagadoHasta)}
const EST={nuevo:'Sin suscripción',suscrito:'Suscrito',cancelado:'Cancelado',manual:'Manual',suspendido:'Suspendido'};
const CAPN={admins:'Admins',mecanicos:'Mecánicos',encargados:'Encargados',rolesExtra:'Roles extra'};

// v61.53.4 — Recibos: ver, WhatsApp, correo, y la firma (dibujada o subida).
function waNumero(tel){let d=String(tel||'').replace(/[^0-9]/g,'');if(d.length===8)d='503'+d;return d}
function wireRecibos(){
 document.querySelectorAll('[data-rver]').forEach(b=>b.onclick=async()=>{try{const j=await api('/pagos/'+b.dataset.rver+'/recibo');window.open(j.url,'_blank','noopener')}catch(e){alert(e.message)}});
 document.querySelectorAll('[data-rwa]').forEach(b=>b.onclick=async()=>{try{const j=await api('/pagos/'+b.dataset.rwa+'/recibo');const n=waNumero(j.telefono);window.open('https://wa.me/'+(n||'')+'?text='+encodeURIComponent(j.mensaje),'_blank','noopener')}catch(e){alert(e.message)}});
 document.querySelectorAll('[data-rmail]').forEach(b=>b.onclick=async()=>{try{const j=await api('/pagos/'+b.dataset.rmail+'/recibo');const to=prompt('¿A qué correo lo envío?',j.email||'');if(!to)return;b.disabled=true;await api('/pagos/'+b.dataset.rmail+'/recibo',{method:'POST',body:{email:to}});b.textContent='✓ Enviado'}catch(e){alert(e.message)}finally{b.disabled=false}});
 const c=$('#fcan');if(!c||c.dataset.ok)return;c.dataset.ok='1';const x=c.getContext('2d');x.lineWidth=2.5;x.lineCap='round';x.strokeStyle='#111';let on=false,pinto=false;
 const pos=e=>{const r=c.getBoundingClientRect();return[(e.clientX-r.left)*c.width/r.width,(e.clientY-r.top)*c.height/r.height]};
 c.onpointerdown=e=>{on=true;pinto=true;c.setPointerCapture(e.pointerId);const[a,b2]=pos(e);x.beginPath();x.moveTo(a,b2)};
 c.onpointermove=e=>{if(!on)return;const[a,b2]=pos(e);x.lineTo(a,b2);x.stroke()};c.onpointerup=()=>{on=false};
 $('#fborr').onclick=()=>{x.clearRect(0,0,c.width,c.height);pinto=false};
 let subida='';$('#ffile').onchange=e=>{const f=e.target.files[0];if(!f)return;const fr=new FileReader();fr.onload=()=>{const im=new Image();im.onload=()=>{const k=Math.min(1,400/im.width,150/im.height),cv=document.createElement('canvas');cv.width=Math.round(im.width*k);cv.height=Math.round(im.height*k);cv.getContext('2d').drawImage(im,0,0,cv.width,cv.height);subida=cv.toDataURL('image/png');$('#fimg').src=subida;$('#fimg').style.display=''};im.src=fr.result};fr.readAsDataURL(f)};
 api('/firma').then(j=>{$('#fnom').value=j.nombre||'';if(j.firma){$('#fimg').src=j.firma;$('#fimg').style.display=''}}).catch(()=>{});
 $('#fguar').onclick=async()=>{const body={nombre:$('#fnom').value.trim()};if(pinto)body.firma=c.toDataURL('image/png');else if(subida)body.firma=subida;try{await api('/firma',{method:'POST',body});$('#fmsg').textContent='✓ Guardada';if(body.firma){$('#fimg').src=body.firma;$('#fimg').style.display=''}}catch(e){$('#fmsg').textContent=e.message}};
}
async function api(path,opt={}){const r=await fetch('/admin/api'+path,{method:opt.method||'GET',headers:{'content-type':'application/json','x-panel':'1'},body:opt.body?JSON.stringify(opt.body):undefined,credentials:'same-origin'});
 const j=await r.json().catch(()=>({}));if(r.status===401&&path!=='/login'){show(false);throw new Error(j.error||'Inicie sesión')}if(!r.ok)throw new Error(j.error||('Error '+r.status));return j}
function show(app){$('#app').hidden=!app;$('#login').hidden=app;if(!app)setTimeout(()=>$('#pw').focus(),50)}
async function load(){S=await api('/estado');S.papelera=S.talleres.filter(t=>t.papelera);S.talleres=S.talleres.filter(t=>!t.papelera);show(true);render()}
function render(){
 $('#wompi').textContent=S.wompi?'Wompi conectado':'Wompi sin configurar';$('#wompi').style.background=S.wompi?'#0f3d22':'#4a1f24';
 const ts=S.talleres,act=ts.filter(t=>t.estado==='suscrito');
 const mrr=act.reduce((a,t)=>a+t.precioEfectivo,0);
 $('#resumen').innerHTML=[['Talleres',ts.length],['Suscritos',act.length],['Ingreso mensual',money(mrr)],['Con alerta',ts.filter(t=>t.alerta).length],['Solicitudes',(S.solicitudes||[]).length]].map(([k,v])=>'<div class="card" style="margin:0"><div class="muted small">'+k+'</div><div style="font-size:22px;font-weight:700">'+v+'</div></div>').join('');
 $('#avisos').innerHTML=(S.wompi?'':'<div class="alert bad">Wompi todavía no está configurado: los talleres no pueden suscribirse. Faltan WOMPI_APP_ID y WOMPI_API_SECRET.</div>')+ts.filter(t=>t.alerta).map(t=>'<div class="alert bad"><b>'+esc(t.nombre||t.id)+':</b> '+esc(t.alerta)+'</div>').join('');
 const q=($('#buscar').value||'').toLowerCase();
 verMax=Math.max(verN(S.ultimaVersion),...ts.map(t=>verN(t.version)));
 { const conV=ts.filter(t=>t.version), alDia=conV.filter(t=>verN(t.version)>=verMax); const vtxt=S.ultimaVersion&&verN(S.ultimaVersion)>=verMax?S.ultimaVersion:(ts.find(t=>verN(t.version)===verMax)||{}).version||''; const el=$('#tver'); if(el) el.textContent=conV.length?('Última versión publicada: '+vtxt+' · '+alDia.length+' de '+conV.length+' talleres ya la tienen. La versión se actualiza cuando la app del taller vuelve a conectarse después de instalarla.'):''; }
 $('#tt').innerHTML=ts.filter(t=>!q||(t.nombre+' '+t.telefono+' '+t.email+' '+t.id).toLowerCase().includes(q)).map(rowT).join('')||'<tr><td colspan="8" class="muted">Todavía no se ha conectado ningún taller.</td></tr>';
 $('#tp').innerHTML=Object.entries(S.planes).map(([k,p])=>'<tr><td><b>'+esc(p.nombre)+'</b></td>'+['precio','admins','mecanicos','encargados','rolesExtra'].map(f=>'<td><input data-p="'+k+'" data-f="'+f+'" type="number" min="0" step="'+(f==='precio'?'0.01':'1')+'" value="'+p[f]+'"></td>').join('')+'</tr>').join('');
 $('#tpg').innerHTML=S.pagos.map(p=>'<tr><td>'+fdt(p.fecha)+'</td><td>'+esc(p.nombre||p.taller_id)+'</td><td class="right">'+money(p.monto)+'</td><td>'+(p.fuente==='wompi'?'Wompi':'Manual')+'</td><td class="small muted">'+esc(p.nota)+' '+esc(p.referencia)+'</td><td style="white-space:nowrap"><button type="button" data-rver="'+p.id+'" title="Ver o imprimir el recibo">📄</button> <button type="button" data-rwa="'+p.id+'" title="Enviar por WhatsApp">WhatsApp</button> <button type="button" data-rmail="'+p.id+'" title="Enviar por correo">✉️</button></td></tr>').join('')||'<tr><td colspan="6" class="muted">Sin cobros todavía.</td></tr>';
 renderEmp(); renderPapelera(); wireRecibos();
 $('#tev').innerHTML=S.eventos.map(e=>'<tr><td class="small">'+fdt(e.fecha)+'</td><td>'+esc(e.nombre||'')+'</td><td>'+esc(e.detalle)+'</td></tr>').join('');
 document.querySelectorAll('#tt tr.click').forEach(tr=>tr.onclick=()=>openT(tr.dataset.id));
}
// Fila de un taller (misma en «Talleres» y en cada empresa).
const verN=v=>String(v||'').split('.').reduce((a,x)=>a*1000+(parseInt(x,10)||0),0);let verMax=0;
function rowT(t){return '<tr class="click" data-id="'+esc(t.id)+'"><td><b>'+esc(t.nombre||'(sin nombre)')+'</b>'+sucDe(t.id)+'<div class="muted small">'+esc(t.telefono||'')+' '+esc(t.email||'')+'</div></td><td>'+esc(S.planes[t.plan]?.nombre||t.plan)+'</td><td class="right">'+money(t.precioEfectivo)+(t.precio!==null&&t.precio!==undefined?' <span class="pill">propio</span>':'')+((t.costoExtras>0||Object.values(t.extras||{}).some(v=>v>0))?' <span class="pill" title="Paga usuarios o costos extra además del plan">+extras</span>':'')+'</td><td><span class="pill p-'+t.estado+'">'+(EST[t.estado]||t.estado)+'</span>'+(t.alerta?' ⚠️':'')+'</td><td>'+fdate(t.pagadoHasta)+'</td><td class="right">'+t.pagos+'</td><td>'+(t.version?(verN(t.version)<verMax?'<span class="pill" style="background:#fef3c7;color:#92400e" title="Todavía no se actualiza">'+esc(t.version)+'</span>':'<span class="pill" style="background:#dcfce7;color:#166534">'+esc(t.version)+'</span>'):'<span class="muted small">—</span>')+'</td><td class="small muted">'+fdt(t.visto)+'</td></tr>'}
function sucDe(id){for(const e of (S.empresas||[])){const x=e.sucursales.find(s=>s.id===id);if(x)return ' <span class="pill">'+esc(e.nombre)+' · '+esc(x.sucursal||'(sin nombre de sucursal)')+(x.codigo?' · '+esc(x.codigo):'')+'</span>'}return ''}
const FP={sucursal:'Por sucursal (cada una paga la suya)',unico:'Un solo pago (la casa matriz paga todas)'};
function renderPapelera(){const P=S.papelera||[];const dl=t=>Math.max(0,30-Math.floor((Date.now()-Date.parse(t.papelera))/86400000));
 $('#papel').innerHTML=P.length?'<div class="card" style="margin:12px 0 0"><div class="row" style="justify-content:space-between;align-items:center"><div><b>🗑️ Papelera</b> <span class="small muted">('+P.length+') · se borran solos a los 30 días; mientras tanto puede restaurarlos o borrarlos ya.</span></div><button type="button" class="danger" id="pbsel" disabled>🗑️ Borrar seleccionados</button></div><table style="margin-top:6px"><thead><tr><th style="width:34px"><input type="checkbox" id="ptodo" title="Seleccionar todo" aria-label="Seleccionar todo"></th><th>Taller</th><th>Plan</th><th>Enviado</th><th>Se borra en</th><th></th></tr></thead><tbody>'+
  P.map(t=>'<tr><td><input type="checkbox" data-psel="'+esc(t.id)+'" aria-label="Seleccionar '+esc(t.nombre||'taller')+'"></td><td><b>'+esc(t.nombre||'(sin nombre)')+'</b><div class="muted small">'+esc(t.telefono||'')+' '+esc(t.email||'')+'</div></td><td>'+esc(S.planes[t.plan]?.nombre||t.plan)+'</td><td class="small">'+fdt(t.papelera)+'</td><td>'+dl(t)+' día(s)</td><td class="right" style="white-space:nowrap"><button type="button" data-rest="'+esc(t.id)+'">Restaurar</button> <button type="button" class="danger" data-pborra="'+esc(t.id)+'" title="Borrar ya, sin esperar los 30 días (no se puede deshacer)" aria-label="Borrar ya '+esc(t.nombre||'taller')+'">🗑️</button></td></tr>').join('')+'</tbody></table></div>':'';
 document.querySelectorAll('[data-rest]').forEach(b=>b.onclick=async()=>{try{await api('/talleres/'+encodeURIComponent(b.dataset.rest)+'/restaurar',{method:'POST'});await load()}catch(e){alertBox(e.message)}});
 // v61.53.4: borrar YA (uno o varios), con segundo toque para confirmar; no se puede deshacer.
 const sels=()=>[...document.querySelectorAll('[data-psel]')].filter(c=>c.checked).map(c=>c.dataset.psel);
 const upd=()=>{const n=sels().length,bt=$('#pbsel');if(!bt)return;bt.disabled=!n;bt.dataset.sure='';bt.textContent=n?'🗑️ Borrar seleccionados ('+n+')':'🗑️ Borrar seleccionados';const all=document.querySelectorAll('[data-psel]');const td=$('#ptodo');if(td){td.checked=n>0&&n===all.length;td.indeterminate=n>0&&n<all.length}};
 const borrar=async(ids,b)=>{try{const r=await api('/papelera/borrar',{method:'POST',body:{ids}});await load();const sk=(r.saltados||[]);if(sk.length)alertBox('No se borraron '+sk.length+': '+sk.map(x=>(x.nombre||'taller')+' — '+x.motivo).join(' · '));else alertBox('Borrado'+(ids.length>1?'s '+ids.length+' talleres':'')+' definitivamente.')}catch(e){alertBox(e.message);if(b){b.dataset.sure='';b.disabled=false}}};
 if($('#ptodo'))$('#ptodo').onchange=e=>{document.querySelectorAll('[data-psel]').forEach(c=>c.checked=e.target.checked);upd()};
 document.querySelectorAll('[data-psel]').forEach(c=>c.onchange=upd);
 document.querySelectorAll('[data-pborra]').forEach(b=>b.onclick=async()=>{if(b.dataset.sure!=='1'){b.dataset.sure='1';b.textContent='¿Borrar para siempre? Toque otra vez';setTimeout(()=>{if(b.isConnected&&b.dataset.sure==='1'){b.dataset.sure='';b.textContent='🗑️'}},5000);return}b.disabled=true;await borrar([b.dataset.pborra],b)});
 if($('#pbsel'))$('#pbsel').onclick=async()=>{const ids=sels(),b=$('#pbsel');if(!ids.length)return;if(b.dataset.sure!=='1'){b.dataset.sure='1';b.textContent='¿Borrar '+ids.length+' para siempre? No se puede deshacer. Toque otra vez';return}b.disabled=true;await borrar(ids,b)};
}
function renderEmp(){const E=S.empresas||[],SO=S.solicitudes||[],tn=id=>(S.talleres.find(t=>t.id===id)||{}).nombre||id;
 $('#esol').innerHTML=SO.map(s=>'<div class="alert"><b>'+esc(s.taller)+'</b> pide unirse a <b>'+esc(s.empresa)+'</b> · '+fdt(s.creado)+' <button type="button" class="primary" data-ap="'+s.id+'">Aprobar</button> <button type="button" data-re="'+s.id+'">Rechazar</button></div>').join('');
 const libres=S.talleres.filter(t=>!E.some(e=>e.sucursales.some(x=>x.id===t.id)));
 const enPap=new Set((S.papelera||[]).map(t=>t.id));
 $('#elist').innerHTML=E.map(e=>{const act=e.sucursales.filter(x=>!enPap.has(x.id)),nPap=e.sucursales.length-act.length,ts=act.map(x=>S.talleres.find(t=>t.id===x.id)).filter(Boolean),c=e.condiciones,tot=c.precioSucursal*act.length,alertas=ts.filter(t=>t.alerta).length;
  return '<div class="card" style="margin:10px 0 0"><div class="row" style="justify-content:space-between"><div><button type="button" data-eabrir="'+e.id+'" title="Administrar la empresa: precio, usuarios extra, sucursales" style="font-size:15px;font-weight:700;background:none;border:0;padding:0;color:#60a5fa;text-decoration:underline;cursor:pointer">'+esc(e.nombre)+' ⚙️</button> <span class="pill">Plan Empresarial</span> <span class="small muted">'+act.length+' sucursal(es) · acordado '+money(tot)+'/mes'+(alertas?' · ⚠️ '+alertas+' con aviso':'')+(nPap?' · 🗑️ '+nPap+' en la papelera (no cuenta)':'')+'</span></div></div>'+
  '<div style="overflow:auto;margin-top:6px"><table><thead><tr><th>Taller</th><th>Plan</th><th class="right">Precio/mes</th><th>Estado</th><th>Pagado hasta</th><th class="right">Cobros</th><th>Versión</th><th>Visto</th></tr></thead><tbody>'+(ts.map(rowT).join('')||'<tr><td colspan="8" class="muted">Sin talleres todavía.</td></tr>')+'</tbody></table></div>'+
  '<details id="edet_'+e.id+'" style="margin-top:8px"><summary style="cursor:pointer;font-weight:600">Administrar empresa (condiciones, sucursales y códigos)</summary>'+
  '<div class="row" style="margin-top:8px"><label class="small" style="margin:0;display:flex;gap:6px;align-items:center;width:auto"><input type="checkbox" style="width:auto" data-auto="'+e.id+'"'+(e.autoAprobar?' checked':'')+'> Aprobar ingresos automáticamente</label></div>'+
  '<div class="small muted">Datos compartidos: '+(e.datos.cliente||0)+' clientes · '+(e.datos.moto||0)+' motos · '+(e.datos.orden||0)+' órdenes</div>'+
  condHtml(e)+
  '<table style="margin-top:6px"><thead><tr><th>Código</th><th>Sucursal</th><th>Taller (app)</th><th>Plan</th><th>Estado</th><th>Pagado hasta</th><th></th></tr></thead><tbody>'+e.sucursales.map(x=>'<tr><td style="width:110px"><input data-scod="'+e.id+'|'+x.id+'" value="'+esc(x.codigo)+'" placeholder="SUC-01"></td><td><input data-snom="'+e.id+'|'+x.id+'" value="'+esc(x.sucursal)+'" placeholder="Nombre de la sucursal">'+(x.id===e.matrizId?' <span class="pill">casa matriz</span>':'')+'</td><td class="small">'+esc(x.nombre||x.id)+'</td><td>'+esc(S.planes[x.plan]?.nombre||x.plan)+'</td><td>'+(enPap.has(x.id)?'<span class="pill" style="background:#4a1f24">🗑️ En la papelera</span>':'<span class="pill p-'+x.estado+'">'+(EST[x.estado]||x.estado)+'</span>')+'</td><td class="small">'+(e.condiciones.formaPago==='unico'&&x.id!==e.matrizId?'con la matriz':fdate(x.pagadoHasta))+'</td><td class="right"><button type="button" data-sguard="'+e.id+'|'+x.id+'">Guardar</button> <button type="button" data-quitar="'+e.id+'|'+x.id+'">Separar</button></td></tr>').join('')+'</tbody></table>'+
  '<div class="row" style="margin-top:8px"><select data-addsel="'+e.id+'" style="max-width:280px"><option value="">Agregar taller…</option>'+libres.map(t=>'<option value="'+esc(t.id)+'">'+esc(t.nombre||t.id)+'</option>').join('')+'</select><button type="button" data-add="'+e.id+'">Agregar</button><button type="button" data-cod="'+e.id+'">Generar código de invitación</button><span class="mono" data-codout="'+e.id+'"></span></div></details></div>'}).join('')||'<p class="muted small">Todavía no hay empresas.</p>';
 document.querySelectorAll('#elist tr.click').forEach(tr=>{tr.classList.remove('click');tr.style.cursor='default';tr.title='Se administra desde el nombre de la empresa'});
 document.querySelectorAll('[data-eabrir]').forEach(b=>b.onclick=()=>{const d=$('#edet_'+b.dataset.eabrir);d.open=!d.open;if(d.open)d.scrollIntoView({behavior:'smooth',block:'start'})});
 $('#emat').innerHTML='<option value="">(sin casa matriz)</option>'+libres.map(t=>'<option value="'+esc(t.id)+'">'+esc(t.nombre||t.id)+'</option>').join('');
 const go=async(f)=>{try{await f();await load()}catch(e){alertBox(e.message)}};
 document.querySelectorAll('[data-ap]').forEach(b=>b.onclick=()=>go(()=>api('/solicitudes/'+b.dataset.ap,{method:'POST',body:{aprobar:true}})));
 document.querySelectorAll('[data-re]').forEach(b=>b.onclick=()=>go(()=>api('/solicitudes/'+b.dataset.re,{method:'POST',body:{aprobar:false}})));
 document.querySelectorAll('[data-auto]').forEach(c=>c.onchange=()=>go(()=>api('/empresas/'+c.dataset.auto,{method:'PUT',body:{autoAprobar:c.checked}})));
 document.querySelectorAll('[data-quitar]').forEach(b=>b.onclick=()=>{if(b.dataset.sure!=='1'){b.dataset.sure='1';b.textContent='¿Seguro? Toque otra vez';return}const[e,t]=b.dataset.quitar.split('|');go(()=>api('/empresas/'+e+'/talleres/'+encodeURIComponent(t),{method:'DELETE'}))});
 document.querySelectorAll('[data-add]').forEach(b=>b.onclick=()=>{const v=document.querySelector('[data-addsel="'+b.dataset.add+'"]').value;if(v)go(()=>api('/empresas/'+b.dataset.add+'/talleres/'+encodeURIComponent(v),{method:'POST',body:{}}))});
 document.querySelectorAll('[data-cguard]').forEach(b=>b.onclick=()=>{const id=b.dataset.cguard;if(b.dataset.sure!=='1'){b.dataset.sure='1';b.textContent='¿Seguro? Cambia precio y usuarios de cada sucursal. Toque otra vez';return}
 const cond={maxSucursales:$('#c_max_'+id).value===''?null:Number($('#c_max_'+id).value),formaPago:$('#c_fp_'+id).value,precioBase:0,precioSucursal:Number($('#c_ps_'+id).value||0)};
 const extras=Object.fromEntries(Object.keys(CAPN).map(k=>[k,Number($('#c_x_'+k+'_'+id).value||0)])),costo=Number($('#c_cx_'+id).value||0);
 go(async()=>{await api('/empresas/'+id,{method:'PUT',body:{condiciones:cond}});const e=E.find(x=>x.id===id);await aplicarPrecios({...e,condiciones:{...e.condiciones,...cond}},extras,costo);ok('Condiciones aplicadas a todas las sucursales.')})});
 
 document.querySelectorAll('[data-sguard]').forEach(b=>b.onclick=()=>{const k=b.dataset.sguard,[e,t]=k.split('|');go(()=>api('/empresas/'+e+'/talleres/'+encodeURIComponent(t),{method:'PUT',body:{nombre:document.querySelector('[data-snom="'+k+'"]').value,codigo:document.querySelector('[data-scod="'+k+'"]').value}}))});
 document.querySelectorAll('[data-cod]').forEach(b=>b.onclick=async()=>{try{const r=await api('/empresas/'+b.dataset.cod,{method:'POST',body:{codigo:true}});document.querySelector('[data-codout="'+b.dataset.cod+'"]').textContent=' '+r.codigo+' (vence en 48 h)'}catch(e){alertBox(e.message)}});
}
function condHtml(e){const c=e.condiciones,n=e.sucursales.length,tot=c.precioSucursal*n;
 return '<div class="card" style="margin:8px 0 0;padding:12px"><b>Condiciones acordadas</b> <span class="small muted">(no se publican; solo usted las ve)</span>'+
 '<div class="grid" style="margin-top:6px"><div><label>Máximo de sucursales</label><input type="number" min="1" step="1" id="c_max_'+e.id+'" value="'+(c.maxSucursales??'')+'" placeholder="Sin límite"></div>'+
 '<div><label>Forma de pago (mensual)</label><select id="c_fp_'+e.id+'">'+Object.entries(FP).map(([k,v])=>'<option value="'+k+'"'+(k===c.formaPago?' selected':'')+'>'+v+'</option>').join('')+'</select></div>'+
 
 '<div><label>Precio por cada sucursal ($/mes, la casa matriz también cuenta)</label><input type="number" min="0" step="0.01" id="c_ps_'+e.id+'" value="'+c.precioSucursal+'"></div></div>'+
 '<p class="small" style="margin:8px 0 0">Sucursales: <b>'+n+(c.maxSucursales!=null?' de '+c.maxSucursales:' (sin límite definido)')+'</b> · Total acordado: <b>'+money(tot)+'</b>/mes ('+money(c.precioSucursal)+' × '+n+' sucursal(es))</p>'+
 '<p class="small muted" style="margin:4px 0 0">'+(c.formaPago==='unico'?'Un solo pago: la casa matriz paga el total y las demás sucursales vencen el mismo día que ella. Para cobrar varios meses, abra la casa matriz en «Talleres» y use «Meses pagados».':'Por sucursal: cada sucursal tiene su propio cobro y su propio vencimiento.')+'</p>'+
 (()=>{const m=S.talleres.find(t=>t.id===e.matrizId)||{extras:{},costoExtras:0};return '<label style="margin-top:10px">Usuarios EXTRA en CADA sucursal (además de los del plan)</label><div class="grid">'+Object.keys(CAPN).map(k=>'<div><label>'+CAPN[k]+' (+)</label><input id="c_x_'+k+'_'+e.id+'" type="number" min="0" step="1" value="'+((m.extras||{})[k]||0)+'"></div>').join('')+'</div>'+
 '<div class="grid"><div><label>Costo extra al mes de toda la empresa ($)</label><input id="c_cx_'+e.id+'" type="number" min="0" step="0.01" value="'+(m.costoExtras||0)+'"></div></div>'})()+
 '<p class="small muted" style="margin:6px 0 0">Lo que negocie aquí vale para TODA la empresa: al guardar se aplica a cada sucursal (plan Empresarial, precio, usuarios extra) y se actualiza Wompi si ya pagan en línea.</p>'+
 '<div class="row" style="margin-top:8px"><button type="button" class="primary" data-cguard="'+e.id+'">Guardar y aplicar a todas las sucursales</button></div></div>'}
$('#ecrear').onclick=async()=>{try{await api('/empresas',{method:'POST',body:{nombre:$('#enom').value,matrizId:$('#emat').value}});$('#enom').value='';$('#emsg').textContent='Empresa creada.';await load()}catch(e){$('#emsg').textContent=e.message}};
async function aplicarPrecios(e,extras,costo){const c=e.condiciones,n=e.sucursales.length;
 for(const x of e.sucursales){let precio;
  if(c.formaPago==='unico')precio=x.id===e.matrizId?c.precioSucursal*n:0;
  else precio=c.precioSucursal;
  // el costo extra de la empresa lo paga la casa matriz; los usuarios extra valen en cada sucursal
  await api('/talleres/'+encodeURIComponent(x.id),{method:'PUT',body:{plan:'empresarial',precio:Math.round(precio*100)/100,...(extras?{extras,costoExtras:x.id===e.matrizId?(costo||0):0}:{})}})}}
function opcHtml(t){const o=t.opciones||{};const k=Object.keys(o);if(!k.length)return '<p class="small muted">Opciones dentro de la app: sin cambios de Soporte todavía.</p>';const si=v=>v?'Sí':'No';return '<div class="card" style="margin:10px 0 0;padding:12px"><b>Opciones que Soporte puso en la app</b>'+(t.opcionesFecha?' <span class="small muted">(último cambio '+fdate(t.opcionesFecha)+')</span>':'')+'<div class="small" style="margin-top:6px">'+[o.whatsappPlus!==undefined?'PLUS de estados de WhatsApp: <b>'+si(o.whatsappPlus)+'</b>':'',o.asistente!==undefined?'Asistente Biker: <b>'+si(o.asistente)+'</b>':'',o.dispositivos!==undefined?'Dispositivos por usuario: <b>'+o.dispositivos+'</b>':'',o.rolesExtra!==undefined?'Tope de roles extra: <b>'+o.rolesExtra+'</b>':'',o.rolesPropios!==undefined?'Roles propios creados: <b>'+o.rolesPropios+'</b>':''].filter(Boolean).join(' · ')+'</div></div>'}
function openT(id){cur=S.talleres.find(t=>t.id===id);if(!cur)return;const t=cur;$('#derr').hidden=true;$('#dok').hidden=true;
 $('#dtitle').textContent=t.nombre||'Taller';
 $('#dbody').innerHTML='<div class="muted small mono">'+esc(t.id)+' · v'+esc(t.version)+' · desde '+fdate(t.creado)+'</div>'+(t.alerta?'<div class="alert bad">'+esc(t.alerta)+' <button type="button" id="clrA">Ya lo revisé</button></div>':'')+
 '<div class="grid"><div><label>Nombre</label><input id="f_nombre" value="'+esc(t.nombre)+'"></div><div><label>Plan</label><select id="f_plan">'+Object.entries(S.planes).map(([k,p])=>'<option value="'+k+'"'+(k===t.plan?' selected':'')+'>'+esc(p.nombre)+' ('+money(p.precio)+')</option>').join('')+'</select></div>'+
 '<div><label>Precio propio al mes ($) <span class="small muted">vacío = el del plan · 0 = no paga</span></label><input id="f_precio" type="number" min="0" step="0.01" placeholder="Del plan" value="'+(t.precio??'')+'"></div><div><label>Costo extra al mes ($)</label><input id="f_cextra" type="number" min="0" step="0.01" value="'+t.costoExtras+'"></div></div>'+
 '<label style="margin-top:12px">Usuarios EXTRA además de los del plan</label><div class="grid">'+Object.keys(CAPN).map(k=>'<div><label>'+CAPN[k]+' (+)</label><input id="x_'+k+'" type="number" min="0" step="1" value="'+(t.extras[k]||0)+'"></div>').join('')+'</div>'+
 '<p class="small muted">Total que paga: <b id="ptotal">'+money(t.precioEfectivo)+'</b>/mes · Topes: '+Object.keys(CAPN).map(k=>CAPN[k]+' '+t.caps[k]).join(' · ')+'</p>'+
 '<div class="card" style="margin:10px 0 0;padding:12px"><b>🔑 Entrar como Soporte</b><p class="small muted" style="margin:4px 0">Genera un código de un solo uso, válido 30 minutos, solo para este taller. En la app: pantalla de entrada → «Soporte» → «Tengo un código del panel» y péguelo.</p><button type="button" id="bsop">Generar código de soporte</button><div id="sopout"></div></div>'+
 '<div class="card" style="margin:10px 0 0;padding:12px"><b>Licencia</b> '+estPill(t)+' · '+(enPrueba(t)?'prueba hasta':'pagado hasta')+' <b>'+hastaDe(t)+'</b> · '+t.pagos+' cobro(s)'+(t.estado!=='suscrito'?' <button type="button" id="bcash" title="Registra 1 mes pagado en efectivo por el precio del taller y manda el recibo">💵 Pago recibido (1 mes, '+money(t.precioEfectivo)+')</button>':'')+(t.enlace?'<div class="small muted" style="margin-top:4px">Enlace Wompi: <a href="'+esc(t.enlace)+'" target="_blank" rel="noopener" style="color:#8fb6ff">'+esc(t.enlace)+'</a> ('+money(t.wompiMonto)+')</div>':'')+
 ((t.estado==='nuevo'||t.estado==='cancelado')?'<div class="card" style="margin:8px 0 0;padding:10px;background:#0f1d3a"><b>⏳ Días de prueba</b> <span class="small muted">'+(t.pruebaForzada?'puesta a mano: termina el '+fdt(t.pruebaForzada):'la que trae la app')+'</span><div class="row" style="margin-top:6px;align-items:flex-end;gap:8px"><div><label>La prueba termina en (días desde hoy)</label><input id="p_dias" type="number" min="0" max="366" step="1" placeholder="Ej. 1" style="width:120px"></div><button type="button" id="p_poner">Poner</button><button type="button" id="p_hoy" title="Vence ahora: al conectarse, la app pide pagar">Vence hoy</button>'+(t.pruebaForzada?'<button type="button" id="p_quitar">Quitar (volver a la prueba de la app)</button>':'')+'</div><div class="small muted" style="margin-top:4px">La app lo aplica la próxima vez que se conecta (la nube, en menos de una hora o al abrir «Mi suscripción»).</div></div>':'')+
 '<div class="grid" style="margin-top:6px"><div><label>Meses pagados (1 o más, por adelantado)</label><input id="f_meses" type="number" min="1" max="36" step="1" placeholder="Ej. 3"></div><div><label>Agregar días (pago a mano)</label><input id="f_dias" type="number" min="1" placeholder="Ej. 30"></div><div><label>Monto recibido ($)</label><input id="f_monto" type="number" min="0" step="0.01"></div><div><label>Estado</label><select id="f_estado"><option value="">(no cambiar)</option><option value="manual">Manual (yo controlo los días)</option><option value="nuevo">Sin manejar los días (la app usa su prueba/Soporte; plan y usuarios sí se aplican)</option><option value="suspendido">Suspender (bloquear)</option></select></div></div>'+
 '<div class="row" style="margin-top:10px">'+(t.estado==='suscrito'?'<button type="button" class="danger" id="bcancel">Cancelar su suscripción</button>':'')+'<button type="button" class="danger" id="bdel" title="Va a la papelera: se puede restaurar y se borra solo a los 30 días. No se puede con suscripción activa ni con cobros.">Mandar a la papelera</button>'+(t.vinculado?'<button type="button" id="brev" title="Si reinstalaron la app en otra PC">Permitir volver a vincular</button>':'<span class="small muted">Esperando que la app se vuelva a vincular…</span>')+'</div></div>'+
 opcHtml(t)+'<label>Notas</label><textarea id="f_notas" rows="2">'+esc(t.notas)+'</textarea>'+
 '<div class="card" style="margin:10px 0 0;padding:12px"><b>¿Este taller está duplicado?</b><p class="small muted" style="margin:4px 0">Pasa si la app se volvió a registrar (restauraron un respaldo viejo o la reinstalaron). Elija el taller que SIGUE EN USO: se le pasan los cobros, el historial, los días pagados, la suscripción de Wompi y su lugar en la empresa, y este registro se borra. No se pierde nada; el que sigue conserva su plan.</p>'+
 '<div class="row"><select id="f_dest" style="max-width:320px"><option value="">Taller que sigue en uso…</option>'+S.talleres.filter(x=>x.id!==t.id).map(x=>'<option value="'+esc(x.id)+'">'+esc(x.nombre||x.id)+' · '+esc(S.planes[x.plan]?.nombre||x.plan)+' · visto '+fdt(x.visto)+'</option>').join('')+'</select><button type="button" class="danger" id="bunir">Unir y borrar este</button></div></div>';
 const upd=()=>{const P=S.planes[$('#f_plan').value];const base=$('#f_precio').value===''?P.precio:Number($('#f_precio').value);$('#ptotal').textContent=money(base+Number($('#f_cextra').value||0))};
 ['#f_plan','#f_precio','#f_cextra'].forEach(s=>$(s).oninput=upd);
 if($('#clrA'))$('#clrA').onclick=()=>save({limpiarAlerta:true});
 const pr=async(body,m)=>{try{const r=await api('/talleres/'+encodeURIComponent(t.id)+'/prueba',{method:'POST',body});await load();$('#dlg').close();alertBox(m+(r.hasta?' ('+fdt(r.hasta)+')':''))}catch(e){bad(e.message)}};
 if($('#p_poner'))$('#p_poner').onclick=()=>{const d=$('#p_dias').value;if(d===''){bad('Escriba cuántos días (0 = vence hoy).');return}pr({dias:Number(d)},'Listo: la prueba de «'+(t.nombre||'taller')+'» termina en '+d+' día(s)')};
 if($('#p_hoy'))$('#p_hoy').onclick=()=>pr({dias:0},'Listo: la prueba vence hoy. Al conectarse, la app pedirá pagar');
 if($('#p_quitar'))$('#p_quitar').onclick=()=>pr({quitar:true},'Listo: vuelve a la prueba de la app');
 $('#bdel').onclick=async()=>{const b=$('#bdel');if(t.estado==='suscrito'){bad('Primero cancele su suscripción (botón «Cancelar su suscripción»).');return}
  if(b.dataset.sure!=='1'){b.dataset.sure='1';b.textContent='¿Seguro? «'+(t.nombre||'sin nombre')+'» va a la papelera. Toque otra vez';return}
  try{await api('/talleres/'+encodeURIComponent(t.id),{method:'DELETE'});$('#dlg').close();await load();ok('Enviado a la papelera. Se borra solo en 30 días; puede restaurarlo abajo en «Talleres».')}catch(e){bad(e.message)}};
 if($('#bcancel'))$('#bcancel').onclick=async()=>{if($('#bcancel').dataset.sure!=='1'){$('#bcancel').dataset.sure='1';$('#bcancel').textContent='¿Seguro? Toque otra vez para cancelar';return}
  try{await api('/talleres/'+encodeURIComponent(t.id)+'/cancelar',{method:'POST'});await load();openT(t.id);ok('Suscripción cancelada.')}catch(e){bad(e.message)}};
 if($('#brev'))$('#brev').onclick=()=>save({revincular:true});
 $('#bsop').onclick=async()=>{try{const r=await api('/talleres/'+encodeURIComponent(t.id)+'/soporte',{method:'POST'});$('#sopout').innerHTML='<textarea id="sopcode" rows="3" readonly style="width:100%;margin-top:8px;font-family:monospace;font-size:12px">'+esc(r.codigo)+'</textarea><div class="row"><button type="button" id="bsopc">Copiar</button><span class="small muted">Vence: '+fdt(r.vence)+' · un solo uso</span></div>';$('#bsopc').onclick=async()=>{try{await navigator.clipboard.writeText(r.codigo);ok('Código copiado.')}catch{$('#sopcode').select();document.execCommand('copy');ok('Código copiado.')}}}catch(e){bad(e.message)}};
 $('#bunir').onclick=async()=>{const d=$('#f_dest').value;if(!d){bad('Elija el taller que sigue en uso.');return}if($('#bunir').dataset.sure!=='1'){$('#bunir').dataset.sure='1';$('#bunir').textContent='¿Seguro? Toque otra vez';return}
  try{await api('/talleres/'+encodeURIComponent(t.id)+'/unir',{method:'POST',body:{destino:d}});await load();openT(d);ok('Listo: se unió el duplicado en este taller.')}catch(e){bad(e.message)}};
 // v61.49: si el taller es sucursal de una empresa, plan, precio y usuarios extra se negocian en la EMPRESA.
 { const emp=(S.empresas||[]).find(e=>e.sucursales.some(x=>x.id===t.id)); if(emp){ ['#f_plan','#f_precio','#f_cextra',...Object.keys(CAPN).map(k=>'#x_'+k)].forEach(q=>{const el=$(q);if(el){el.disabled=true;el.title='Se cambia en la empresa'}});
   $('#dbody').insertAdjacentHTML('afterbegin','<div class="alert">Este taller es sucursal de <b>'+esc(emp.nombre)+'</b>: el plan, el precio y los usuarios extra se negocian para toda la empresa en la pestaña «Empresas» (toque el nombre de la empresa).</div>') } }
 {const bc=$('#bcash');if(bc)bc.onclick=()=>{if(bc.dataset.sure!=='1'){bc.dataset.sure='1';bc.textContent='¿Confirmar pago de '+money(t.precioEfectivo)+'? Toque otra vez';setTimeout(()=>{if(bc.isConnected&&bc.dataset.sure==='1'){bc.dataset.sure='';bc.textContent='💵 Pago recibido (1 mes, '+money(t.precioEfectivo)+')'}},6000);return}bc.disabled=true;save({agregarMeses:1,pagoManual:{monto:t.precioEfectivo,nota:'1 mes pagado en efectivo'}})}}
 $('#dlg').showModal()}
function ok(m){$('#dok').textContent=m;$('#dok').hidden=false}function bad(m){$('#derr').textContent=m;$('#derr').hidden=false}
async function save(extra){$('#derr').hidden=true;$('#dok').hidden=true;const t=cur;
 const body=extra||{nombre:$('#f_nombre').value,plan:$('#f_plan').value,precio:$('#f_precio').value===''?null:Number($('#f_precio').value),costoExtras:Number($('#f_cextra').value||0),notas:$('#f_notas').value,extras:Object.fromEntries(Object.keys(CAPN).map(k=>[k,Number($('#x_'+k).value||0)]))};
 if(!extra){const d=Number($('#f_dias').value||0);if(d>0)body.agregarDias=d;const ms=Number($('#f_meses').value||0);if(ms>0)body.agregarMeses=ms;const m=Number($('#f_monto').value||0);if(m>0)body.pagoManual={monto:m,nota:ms>0?(ms+' mes(es) por adelantado'):d>0?('+'+d+' días'):'Pago manual'};if($('#f_estado').value)body.estado=$('#f_estado').value}
 try{const r=await api('/talleres/'+encodeURIComponent(t.id),{method:'PUT',body});await load();openT(t.id);ok(r.aviso||'Guardado. La app del taller lo recibe en su próxima conexión (máximo 1 hora, o al momento si presionan «Actualizar» en Mi suscripción).')}catch(e){bad(e.message)}}
$('#dsave').onclick=()=>save();$('#dclose').onclick=()=>$('#dlg').close();
$('#buscar').oninput=render;
document.querySelectorAll('.tabs button').forEach(b=>b.onclick=()=>{tab=b.dataset.t;document.querySelectorAll('.tabs button').forEach(x=>x.classList.toggle('on',x===b));['talleres','empresas','planes','pagos','eventos','chat'].forEach(k=>$('#t-'+k).hidden=k!==tab);if(tab==='chat')loadChat().catch(e=>bad(e.message))});
$('#gplanes').onclick=async()=>{const planes={};document.querySelectorAll('#tp input').forEach(i=>{(planes[i.dataset.p]=planes[i.dataset.p]||{})[i.dataset.f]=Number(i.value)});
 try{await api('/planes',{method:'PUT',body:{planes}});$('#pmsg').textContent='Guardado.';await load()}catch(e){$('#pmsg').textContent=e.message}};
$('#revisar').onclick=async()=>{$('#revisar').disabled=true;try{await api('/revisar',{method:'POST'});await load()}catch(e){alertBox(e.message)}finally{$('#revisar').disabled=false}};
function alertBox(m){$('#avisos').insertAdjacentHTML('afterbegin','<div class="alert bad">'+esc(m)+'</div>')}
$('#salir').onclick=async()=>{await fetch('/admin/api/logout',{method:'POST',headers:{'x-panel':'1'}});show(false)};
async function login(){$('#lerr').hidden=true;try{await api('/login',{method:'POST',body:{password:$('#pw').value}});$('#pw').value='';await load()}catch(e){$('#lerr').textContent=e.message;$('#lerr').hidden=false}}
$('#lbtn').onclick=login;$('#pw').onkeydown=e=>{if(e.key==='Enter')login()};

// v61.53 — CHAT DE SOPORTE (todo con esc(): los mensajes nunca se pintan como HTML)
let CH={convs:[],abierta:null,ult:0};
const COL={visitante:'#6b7280',suscrito:'#16a34a',prueba:'#d97706',manual:'#2563eb',cancelado:'#7d2a33',suspendido:'#7d2a33',taller:'#6b7280'};
async function loadChat(){const r=await api('/chat');CH.convs=r.convs||[];const n=r.sinLeer||0;$('#chatn').hidden=!n;$('#chatn').textContent=n;
 if($('#t-chat').hidden)return;
 $('#clist').innerHTML=CH.convs.length?CH.convs.map(c=>'<div class="card" data-cv="'+esc(c.id)+'" style="margin:0 0 8px;padding:10px;cursor:pointer;'+(CH.abierta===c.id?'outline:2px solid var(--blue);':'')+(c.cerrado?'opacity:.6;':'')+'"><div class="row" style="justify-content:space-between"><b>'+esc(c.nombre||'(sin nombre)')+'</b>'+(c.sinLeer?'<span class="pill" style="background:#dc2626">'+c.sinLeer+' nuevo'+(c.sinLeer>1?'s':'')+'</span>':'')+'</div><div class="small" style="color:'+(COL[c.tipo]||'#6b7280')+';font-weight:700">'+esc(c.etiqueta)+'</div><div class="small muted">'+esc(c.contacto||c.usuario||'')+' · '+fdt(c.actualizado)+'</div><div class="small" style="margin-top:4px;white-space:pre-wrap;overflow:hidden;max-height:3.2em">'+esc(c.ultimo)+'</div></div>').join(''):'<p class="muted small">Todavía no hay mensajes.</p>';
 document.querySelectorAll('[data-cv]').forEach(d=>d.onclick=()=>abrirConv(d.dataset.cv));
 if(CH.abierta)await abrirConv(CH.abierta,true)}
async function abrirConv(id,silencio){CH.abierta=id;const r=await api('/chat/'+id);const c=r.conv;
 $('#chead').innerHTML='<b>'+esc(c.nombre||'(sin nombre)')+'</b> · <span style="color:'+(COL[c.tipo]||'#6b7280')+';font-weight:700">'+esc(c.etiqueta)+'</span><br><span class="small muted">'+(c.origen==='pagina'?'Contacto: '+esc(c.contacto):'Escribe el usuario: '+esc(c.usuario||'—'))+'</span>';
 const ms=r.mensajes||[];const nuevo=ms.length&&ms[ms.length-1].id!==CH.ult;CH.ult=ms.length?ms[ms.length-1].id:0;
 $('#cthread').innerHTML=ms.map(m=>'<div style="max-width:85%;align-self:'+(m.de==='soporte'?'flex-end':'flex-start')+';background:'+(m.de==='soporte'?'#1d4ed8':'var(--card2,#1f2937)')+';border:1px solid var(--line);border-radius:12px;padding:8px 10px"><div style="white-space:pre-wrap;word-break:break-word">'+esc(m.texto)+'</div><div class="small muted" style="margin-top:2px">'+(m.de==='soporte'?'Soporte':'Cliente')+' · '+fdt(m.creado)+'</div></div>').join('');
 if(nuevo||!silencio)$('#cthread').scrollTop=1e9;
 $('#cform').hidden=false;$('#ccerrar').textContent=c.cerrado?'Reabrir':'Marcar como atendida';$('#ccerrar').dataset.cerrado=c.cerrado?'1':'';
 if(!silencio)loadChat().catch(()=>{})}
$('#csend').onclick=async()=>{const t=$('#ctext').value.trim();if(!t||!CH.abierta)return;try{await api('/chat/'+CH.abierta,{method:'POST',body:{texto:t}});$('#ctext').value='';await abrirConv(CH.abierta)}catch(e){bad(e.message)}};
$('#ccerrar').onclick=async()=>{if(!CH.abierta)return;try{await api('/chat/'+CH.abierta+($('#ccerrar').dataset.cerrado?'/abrir':'/cerrar'),{method:'POST'});await loadChat()}catch(e){bad(e.message)}};
$('#cborrar').onclick=async()=>{const b=$('#cborrar');if(b.dataset.sure!=='1'){b.dataset.sure='1';b.textContent='¿Seguro? Toque otra vez para borrarla';setTimeout(()=>{b.dataset.sure='';b.textContent='Borrar conversación'},4000);return}
 try{await api('/chat/'+CH.abierta,{method:'DELETE'});CH.abierta=null;$('#cthread').innerHTML='';$('#cform').hidden=true;$('#chead').textContent='Elija una conversación.';b.dataset.sure='';b.textContent='Borrar conversación';await loadChat()}catch(e){bad(e.message)}};
setInterval(()=>{if(!$('#app').hidden)loadChat().catch(()=>{})},15000);
load().catch(()=>show(false));setInterval(()=>{if(!$('#app').hidden&&!$('#dlg').open)load().catch(()=>{})},60000);
</script></body></html>`
