// Pagina /sim: disparar eventos y poner equipos en linea o fuera de linea.
export function simPageHtml() {
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Simulador BioStar X</title>
<style>body{font-family:system-ui,sans-serif;margin:20px;background:#10151c;color:#e6edf3}h1{font-size:20px}h2{font-size:15px;margin-top:22px}
table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #2a3340;padding:5px 8px;text-align:left;font-size:13px}
button{background:#1f6feb;color:#fff;border:0;border-radius:4px;padding:5px 10px;margin:2px;cursor:pointer}button.r{background:#b62324}button.g{background:#238636}
.on{color:#3fb950}.off{color:#f85149}small{color:#8b949e}</style></head><body>
<h1>Simulador BioStar X</h1><small>Solo para pruebas locales. La API real esta bajo /api.</small>
<h2>Eventos</h2><div id="ev"></div>
<h2>Equipos</h2><table id="dev"></table>
<h2>Puertas</h2><table id="door"></table>
<h2>Ultimos eventos</h2><table id="log"></table>
<script>
const post=(u,b)=>fetch(u,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b||{})}).then(r=>r.json());
const kinds=[['granted','Acceso concedido','g'],['denied','Acceso denegado','r'],['forced','Puerta forzada','r'],['held','Puerta abierta mucho tiempo','r'],['tamper','Sabotaje',''],['disconnected','Equipo desconectado','r'],['reconnected','Equipo reconectado','g']];
document.getElementById('ev').innerHTML=kinds.map(k=>'<button class="'+k[2]+'" onclick="ev(\\''+k[0]+'\\')">'+k[1]+'</button>').join('');
async function ev(t){await post('/sim/api/event',{type:t});load()}
async function online(id,v){await post('/sim/api/device/'+id+'/online',{online:v});load()}
async function load(){const s=await (await fetch('/sim/api/state')).json();
document.getElementById('dev').innerHTML='<tr><th>Equipo</th><th>IP</th><th>Estado</th><th></th></tr>'+s.devices.map(d=>'<tr><td>'+d.name+' <small>'+d.id+'</small></td><td>'+d.ip+'</td><td class="'+(d.online?'on':'off')+'">'+(d.online?'En linea':'Sin conexion')+'</td><td><button onclick="online('+d.id+','+(!d.online)+')">'+(d.online?'Desconectar':'Conectar')+'</button></td></tr>').join('');
document.getElementById('door').innerHTML='<tr><th>Puerta</th><th>Estado</th><th>Alarma</th></tr>'+s.doors.map(d=>'<tr><td>'+d.name+'</td><td>'+d.status+'</td><td>'+(d.alarm||'')+'</td></tr>').join('');
document.getElementById('log').innerHTML='<tr><th>Hora</th><th>Evento</th><th>Equipo</th><th>Puerta</th><th>Usuario</th></tr>'+s.events.map(e=>'<tr><td>'+e.datetime+'</td><td>'+e.event_type_id.code+' '+e.event_type_id.name+'</td><td>'+(e.device_id?e.device_id.name:'')+'</td><td>'+(e.door_id?e.door_id.name:'')+'</td><td>'+(e.user_id?e.user_id.name:'')+'</td></tr>').join('')}
load();setInterval(load,3000);
</script></body></html>`;
}
