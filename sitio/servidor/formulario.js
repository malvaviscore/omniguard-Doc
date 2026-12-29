// HTML de los formularios de licencia y de demo (con valores y errores ya escapados).
import { escapar } from './comun.js';
import { MODULOS, nombreModulo } from './modulos.js';
import { LARGOS_DEMO as LARGOS } from './solicitud.js';

export function formulario(valores = {}, errores = {}, tipo = 'licencia') {
  const demo = tipo === 'demo';
  const aviso = (n) => `<p class="error" id="e-${n}"${errores[n] ? '' : ' hidden'}>${escapar(errores[n] ?? '')}</p>`;
  const estado = (n, extra = '') => {
    const ids = [extra, errores[n] ? `e-${n}` : ''].filter(Boolean).join(' ');
    return `${errores[n] ? ' aria-invalid="true"' : ''}${ids ? ` aria-describedby="${ids}"` : ''}`;
  };
  const campo = (n, rotulo, tipo, auto, requerido) =>
    `<div class="campo"><label for="${n}">${rotulo}</label><input id="${n}" name="${n}" type="${tipo}" autocomplete="${auto}" maxlength="${LARGOS[n]}" value="${escapar(valores[n] ?? '')}"${requerido ? ' required' : ''}${estado(n)}>${aviso(n)}</div>`;
  const casillas = MODULOS.map((m) => {
    const req = m.requires && !demo ? ` <em>Requiere ${nombreModulo(m.requires)}.</em>` : '';
    return `<label class="casilla"><input type="checkbox" name="modulos" value="${m.key}"${m.requires && !demo ? ` data-requiere="${m.requires}"` : ''}${valores.modulos?.includes(m.key) ? ' checked' : ''}><span><strong>${m.name}</strong> <small>${m.description}${req}</small></span></label>`;
  }).join('');
  return `<form id="solicitud" method="post" action="/${tipo}" enctype="multipart/form-data" novalidate>
<div class="campos">
${campo('nombre', 'Nombre', 'text', 'name', true)}
${campo('empresa', 'Empresa', 'text', 'organization', true)}
${campo('correo', 'Correo', 'email', 'email', true)}
${campo('telefono', 'Teléfono (opcional)', 'tel', 'tel', false)}
</div>
<fieldset id="modulos" tabindex="-1"${errores.modulos ? ' aria-describedby="e-modulos"' : ''}><legend>${demo ? 'Qué le interesa ver' : 'Módulos que necesita'}</legend>
<p class="nota">${demo ? 'Opcional. Video, grabación y mapas forman parte de toda instalación.' : 'Video, grabación, mapas, dispositivos, usuarios, auditoría y respaldo vienen siempre incluidos.'}</p>
${casillas}${aviso('modulos')}</fieldset>
${demo ? campo('horario', 'Días y horarios que prefiere (opcional)', 'text', 'off', false) : ''}
<div class="campo"><label for="comentario">Comentario (opcional)</label><textarea id="comentario" name="comentario" rows="4" maxlength="${LARGOS.comentario}"${estado('comentario')}>${escapar(valores.comentario ?? '')}</textarea>${aviso('comentario')}</div>
${demo ? '' : `<div class="campo"><label for="req">Archivo de solicitud .req (opcional)</label><input id="req" name="req" type="file" accept=".req"${estado('req', 'ayuda-req')}>
<p class="nota" id="ayuda-req">Se genera en OmniGuard, en Configuración, Licencia. Máximo 64 KB. Si todavía no instaló, envíe el formulario sin archivo para pedir una cotización.</p>${aviso('req')}</div>`}
<div class="trampa" aria-hidden="true"><label for="sitio_web">No complete este campo</label><input id="sitio_web" name="sitio_web" type="text" tabindex="-1" autocomplete="off"></div>
<div class="campo"><label class="casilla"><input id="consentimiento" type="checkbox" name="consentimiento" value="si" required${valores.consentimiento ? ' checked' : ''}${estado('consentimiento')}><span>Acepto que se guarden estos datos para responder mi solicitud, según el <a href="/privacidad">aviso de privacidad</a>.</span></label>${aviso('consentimiento')}</div>
<p><button class="boton" type="submit">${demo ? 'Solicitar demo' : 'Enviar solicitud'}</button></p>
</form>`;
}
