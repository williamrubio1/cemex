'use strict';

/**
 * Avisos al asesor por WhatsApp (plantilla de Utilidad `cetex_aviso_asesor`, es_CO).
 *
 *   Persona: {{nombre}} · Solicitud: {{solicitud}} · Capacitación: {{seminario}}
 *   (se envían solo las variables que la plantilla tenga en Meta, ver parametros()).
 *   Botón de URL dinámica: Ver solicitud -> /l/{{1}} ({{1}} = token de la solicitud): ficha con
 *   todos los datos y los botones Llamar y Escribir por WhatsApp. La plantilla lleva pocas
 *   variables y ningún dato de contacto (Meta rechazó la versión con 8 variables).
 *
 * Eventos (el botón que tocó): contacto, asesor e inscripcion; y, al despedirse por inactividad
 * (src/inactividad.js), incompleta (dejó los datos a medias) e interesado (los dio sin elegir).
 * No se repite: un aviso por solicitud (otro si después elige contacto o asesor) y ninguno si ya
 * se avisó otra igual (persona, tipo y seminario) en 24 h, salvo los números de prueba.
 * Si Meta no tiene la plantilla aprobada (132xxx) se intenta como texto normal: solo llega si el
 * asesor le escribió al número del bot en las últimas 24 h. Si falla, el error queda en /chat.
 *
 *   PLANTILLA_AVISO_ASESOR  nombre de la plantilla (vacío = solo la plataforma)
 *   ASESOR_AVISO_NUMEROS    números que reciben el aviso, separados por coma (def. CLIENTE_WHATSAPP)
 */

const db = require('./db');
const wa = require('./whatsapp');
const O = require('./oferta');
const { limpio, CAPACITACION } = require('./variables');
const { tipoTitulo } = require('./normalizar');

const PLANTILLA = String(process.env.PLANTILLA_AVISO_ASESOR ?? 'cetex_aviso_asesor').trim();
const IDIOMA = String(process.env.PLANTILLA_AVISO_IDIOMA || 'es_CO').trim();
const NUMEROS = String(process.env.ASESOR_AVISO_NUMEROS || process.env.CLIENTE_WHATSAPP || '573142511033')
  .split(',')
  .map((s) => s.replace(/\D/g, ''))
  .filter((n) => n.length >= 10);
const MARCA = process.env.CLIENTE_NOMBRE || 'CETEX';
const SIN_DATO = 'sin dato';

const EVENTOS = {
  contacto: { texto: 'Desea ser contactado(a)', estados: ['nueva', 'atendida'] },
  asesor: { texto: 'Eligió hablar con un asesor', estados: ['nueva', 'atendida'] },
  inscripcion: { texto: 'Quiere inscribirse', estados: ['nueva', 'atendida'] },
  interesado: { texto: 'Está interesado(a) y dejó sus datos', estados: ['nueva', 'atendida'] },
  incompleta: { texto: 'Dejó sus datos incompletos', estados: ['incompleta'] },
};
/** Evento de una solicitud ya guardada (para la ficha). */
const eventoDe = (s) => (s.estado === 'incompleta' ? 'incompleta' : EVENTOS[s.tipo] ? s.tipo : 'contacto');

const digitos = (c) => String(c || '').replace(/\D/g, '');
/** +573001234567 -> "+57 300 123 4567" (WhatsApp lo muestra como número para llamar o escribir). */
function celularLegible(c) {
  const d = digitos(c);
  const m = d.match(/^57(\d{3})(\d{3})(\d{4})$/);
  return m ? `+57 ${m[1]} ${m[2]} ${m[3]}` : d ? `+${d}` : SIN_DATO;
}
const seminarioDe = (s) => O.CURSOS[s.interes]?.titulo || (s.tipo === 'inscripcion' ? 'varias capacitaciones' : 'sin definir');
const primerNombre = (n) => (n ? tipoTitulo(String(n).split(' ')[0]) : '');

/** Parámetros con nombre de la plantilla (Meta rechaza valores vacíos o con saltos de línea). */
function parametros(s, evento, nombre) {
  return [
    { nombre: 'nombre', valor: limpio(nombre, SIN_DATO) },
    { nombre: 'solicitud', valor: EVENTOS[evento].texto },
    { nombre: 'evento', valor: EVENTOS[evento].texto },
    { nombre: 'celular', valor: celularLegible(s.celular) },
    { nombre: 'correo', valor: limpio(s.correo, SIN_DATO) },
    { nombre: 'pais', valor: limpio(s.pais, SIN_DATO) },
    { nombre: 'carrera', valor: limpio(s.profesion, SIN_DATO) },
    { nombre: 'sector', valor: limpio(s.sector, SIN_DATO) },
    { nombre: 'seminario', valor: limpio(seminarioDe(s), SIN_DATO) },
  ];
}

/** Datos de la persona para la ficha y el aviso en texto. */
const ficha = (s, evento) => [
  ['Solicitud', EVENTOS[evento].texto],
  ['Celular', celularLegible(s.celular)],
  ['Correo', limpio(s.correo, SIN_DATO)],
  ['País', limpio(s.pais, SIN_DATO)],
  ['Carrera', limpio(s.profesion, SIN_DATO)],
  ['Sector laboral', limpio(s.sector, SIN_DATO)],
  ['Seminario', limpio(seminarioDe(s), SIN_DATO)],
];

/** Aviso en texto (respaldo mientras Meta aprueba la plantilla). */
function textoAviso(s, evento, nombre) {
  const base = (process.env.PUBLIC_URL || '').replace(/\/+$/, '');
  return (
    `🔔 Nueva solicitud en el chat de ${MARCA}\n\nNombre: ${limpio(nombre, SIN_DATO)}\n` +
    ficha(s, evento).map(([k, v]) => `${k}: ${v}`).join('\n') +
    `\n\nEscribirle: ${base ? `${base}/a/${s.token}` : enlaceCliente(s)}`
  );
}

/**
 * Envía el aviso de la solicitud al asesor y guarda el resultado en la solicitud.
 * @returns {Promise<{ok:boolean, motivo?:string, wamid?:string}>}
 */
async function avisarAsesor(solicitudId, evento) {
  if (!EVENTOS[evento]) throw new Error(`Evento de aviso desconocido: ${evento}`);
  const s = await db.getSolicitud(solicitudId);
  if (!s) return { ok: false, motivo: 'sin solicitud' };
  const eligio = evento === 'contacto' || evento === 'asesor';
  if (s.aviso_en && !eligio) return { ok: false, motivo: 'ya avisada' };
  const contacto = await db.getContacto(s.contacto_id);
  if (contacto?.hoja_origen !== 'PRUEBA' && (await db.avisoReciente(s, EVENTOS[evento].estados))) {
    console.log(`[aviso] solicitud #${s.id} (${evento}): ya se avisó una igual en las últimas 24 h`);
    return { ok: false, motivo: 'repetida' };
  }
  if (!PLANTILLA || !NUMEROS.length) return { ok: false, motivo: 'sin plantilla o sin número (solo plataforma)' };

  // El nombre: el que dio en el chat o, si no, el de la base / perfil de WhatsApp.
  const nombre = s.nombre || (contacto?.nombre ? tipoTitulo(contacto.nombre) : '');
  const params = parametros(s, evento, nombre);

  let wamid = null;
  const errores = [];
  for (const n of NUMEROS) {
    try {
      const id = await wa.enviarPlantilla(`+${n}`, {
        plantilla: PLANTILLA,
        idioma: IDIOMA,
        parametros: params,
        urlToken: s.token,
        variablesDefecto: ['nombre', 'solicitud', 'seminario'],
        indicesUrlDefecto: [0], // Ver solicitud, si no se puede leer la plantilla en Meta
      });
      wamid = wamid || id;
    } catch (err) {
      errores.push(err.message);
      if (err.code >= 132000 && err.code < 133000) {
        const id = await wa.enviarTexto(`+${n}`, textoAviso(s, evento, nombre)).catch((e) => (errores.push(e.message), null));
        wamid = wamid || id;
      }
      console.warn(`[aviso] solicitud #${s.id}: no se pudo avisar a un asesor:`, err.message);
    }
  }
  await db.marcarAviso(s.id, { wamid, error: errores.join(' | ') || null });
  console.log(`[aviso] solicitud #${s.id} (${evento}) -> ${wamid ? 'enviado' : 'falló'}`);
  return wamid ? { ok: true, wamid } : { ok: false, motivo: errores[0] || 'error' };
}

/** WhatsApp del cliente con un mensaje ya escrito para el asesor (botón "Escribir" y panel /chat). */
function enlaceCliente(s) {
  const nombre = primerNombre(s.nombre);
  const sobre = CAPACITACION[s.interes] ? ` sobre ${CAPACITACION[s.interes]}` : '';
  const motivos = { inscripcion: 'tu interés en inscribirte', contacto: 'tu solicitud de contacto' };
  const motivo = `${motivos[s.tipo] || 'tu interés'}${sobre}`;
  const texto = `Hola${nombre ? ', ' + nombre : ''}. Te escribo de ${MARCA} por ${motivo}.`;
  return `https://wa.me/${digitos(s.celular)}?text=${encodeURIComponent(texto)}`;
}

const esc = (v) => String(v ?? '').replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' })[c]);

/** Ficha del botón "Ver solicitud": datos de la persona, Llamar y Escribir por WhatsApp. */
function paginaFicha(s) {
  const tel = `+${digitos(s.celular)}`;
  const filas = ficha(s, eventoDe(s)).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('');
  return `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>Solicitud · ${esc(MARCA)}</title>
<style>
  :root { color-scheme: light dark; --b:#f6f6f3; --t:#29292a; --m:#70706a; --a:#3f6b5e; --l:#e6e5df; }
  @media (prefers-color-scheme: dark) { :root { --b:#191a19; --t:#e9e8e2; --m:#9b9b92; --a:#77b0a0; --l:#34352f; } }
  body { margin:0; font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif; background:var(--b); color:var(--t); }
  main { max-width:440px; margin:6vh auto 0; padding:0 18px 40px; }
  h1 { font-size:21px; margin:0 0 14px; }
  dl { display:grid; grid-template-columns:auto 1fr; gap:8px 16px; margin:0 0 22px; border-top:1px solid var(--l); padding-top:14px; }
  dt { color:var(--m); } dd { margin:0; overflow-wrap:anywhere; }
  a { display:block; padding:14px; border-radius:12px; margin:10px 0; text-align:center; text-decoration:none; font-weight:600; }
  .llamar { background:#3f6b5e; color:#fff; } .escribir { border:1px solid var(--a); color:var(--a); }
</style></head>
<body><main>
  <h1>${esc(s.nombre || 'Persona sin nombre')}</h1>
  <dl>${filas}</dl>
  <a class="escribir" href="${esc(enlaceCliente(s))}">💬 Escribir por WhatsApp</a>
  <a class="llamar" href="tel:${esc(tel)}">📞 Llamar</a>
</main></body></html>`;
}

module.exports = { avisarAsesor, enlaceCliente, paginaFicha, parametros, celularLegible, EVENTOS, PLANTILLA, NUMEROS };
