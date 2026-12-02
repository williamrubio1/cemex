'use strict';

/**
 * Simula la conversación de la campaña sin BD ni WhatsApp.
 * Sirve para revisar los textos y el cuestionario antes de probar en el teléfono real.
 *
 *   npm run simular
 */

const { decidir, respuestaFinal, recordatorio, despedidaInactividad } = require('./conversacion');

// Fecha fija: las capacitaciones se ocultan tras su última sesión (src/oferta.js) y las
// comprobaciones no deben cambiar con el calendario.
process.env.OFERTA_HOY = '2026-11-20';

const CAMPANA = {
  id: 2,
  nombre: 'Capacitaciones CETEX noviembre y diciembre 2026',
  url_inscripcion: 'https://wa.me/573142511033',
  detalle: null,
};
const URL = 'https://<dominio>/r/abc123';
const ENLACES = { web: `${URL}?a=web`, comprobante: `${URL}?a=comprobante` };
const BASE = {
  id: 1, nombre: 'WILLIAM RUBIO', primer_nombre: 'WILLIAM', correo: 'wrubio@gmial.com', empresa: 'soluctia sas',
  ciudad: 'Bogotá', estado: 'contactado', opt_out: 0,
};

const txt = (t) => ({ clase: 'texto', texto: t });
const plantilla = (titulo) => ({ clase: 'boton_plantilla', titulo, payload: titulo });
const boton = (id, titulo = id) => ({ clase: 'boton', id, titulo });
const lista = (id, titulo = id) => ({ clase: 'lista', id, titulo });

function mostrar(a) {
  if (a.tipo === 'texto') return `  BOT: ${a.texto}`;
  if (a.tipo === 'cta_url') return `  BOT: ${a.cuerpo}\n       [ ${a.boton} → ${a.url} ]`;
  if (a.tipo === 'botones') return `  BOT: ${a.cuerpo}\n       ${a.botones.map((b) => `[ ${b.title} ]`).join(' ')}`;
  if (a.tipo === 'lista') return `  BOT: ${a.cuerpo}\n       ≡ ${a.boton}: ${a.filas.map((f) => f.title).join(' | ')}`;
  if (a.tipo === 'documento') return `  BOT: 📎 ${a.archivo} (public/docs/${a.pdf})
       ${a.leyenda}`;
  return `  BOT: (${a.tipo})`;
}

/**
 * Corre una conversación y devuelve el estado final (para las comprobaciones).
 * Guarda el chat y las solicitudes como lo hace index.js (src/db.js).
 */
const TODAS = []; // todas las acciones de todas las conversaciones (para revisar límites de WhatsApp)
function correr(nombre, pasos, contactoInicial = BASE, { silencioso = false, campana = CAMPANA, origen = null, registro: inicial = null, chat: chatInicial = null } = {}) {
  const log = (s) => !silencioso && console.log(s);
  log(`\n═══════════ ${nombre} ═══════════`);
  let c = contactoInicial && { ...contactoInicial };
  let registro = inicial && { ...inicial };
  let chat = chatInicial && { ...chatInicial };
  const solicitudes = [];
  const avisos = [];
  const turnos = [];
  let respuesta = null;
  let ultimas = [];
  let plan = null;
  for (const entrada of pasos) {
    let solicitud = chat?.solicitud_id ? solicitudes.find((s) => s.id === chat.solicitud_id) || null : null;
    // Botón e_* tocado después (index.js: db.ultimaSolicitud).
    if (!solicitud && /^e_/.test(entrada.id || '')) solicitud = [...solicitudes].reverse().find((s) => s.sector && s.tipo !== 'inscripcion') || null;
    plan = decidir({ contacto: c, campana, registro, origen, chat, solicitud, entrada, url: URL, enlaces: ENLACES });
    ultimas = plan.acciones;
    turnos.push(plan);
    TODAS.push(...plan.acciones);
    log(`\n▶ ${JSON.stringify(entrada)}`);
    for (const a of plan.acciones) log(mostrar(a));
    if (!plan.acciones.length) log('  BOT: (no responde)');
    if (c) c = { ...c, ...plan.contacto };
    if (plan.registro) registro = { ...(registro || {}), ...plan.registro };
    if (plan.respuesta) respuesta = respuestaFinal(respuesta, plan.respuesta);
    // Solicitud (con el id del chat ANTES de aplicar los cambios del turno, como index.js).
    let creada = null;
    if (plan.solicitud) {
      const s = plan.solicitud;
      const enCurso = solicitud;
      if (s.crear || !enCurso) {
        creada = { id: solicitudes.length + 1, tipo: s.tipo, estado: s.estado || 'incompleta', ...s.campos };
        solicitudes.push(creada);
      } else Object.assign(enCurso, s.campos, s.estado ? { estado: s.estado } : {});
      const objetivo = creada || enCurso;
      for (const evento of plan.avisos) avisos.push({ evento, ...objetivo });
    }
    if (plan.chat) chat = { paso: 'inicio', ...(chat || {}), ...plan.chat };
    if (creada && ['contacto', 'interesado'].includes(creada.tipo) && creada.estado === 'incompleta') chat.solicitud_id = creada.id;
    log(
      `  » respuesta=${respuesta || '—'} · paso=${registro?.paso || '—'} · ${registro?.clasificacion || ''}${c?.opt_out ? ' · OPT-OUT' : ''}` +
        (chat ? ` · chat=${chat.paso}${chat.interes ? '/' + chat.interes : ''}` : '') +
        (plan.espera ? ' · ⏱ espera' : '') +
        (plan.avisos.length ? ` · 🔔 aviso ${plan.avisos.join(',')}` : '')
    );
  }
  return { registro, contacto: c, respuesta, ultimas, chat, solicitudes, avisos, turnos, espera: plan?.espera, reenviar: plan?.reenviar };
}

const silencioso = process.argv.includes('--silencioso');
const res = {};

// El cuestionario ya no se inicia ("Quiero participar" va al pago); estos casos parten de un
// registro que lo empezó antes (paso = interes) y verifican que puede terminarlo.
const EN_CURSO = { paso: 'interes' };
const enCurso = { silencioso, registro: EN_CURSO };

res.participar = correr('Plantilla: Quiero participar -> formas de pago (sin cuestionario)', [plantilla('Quiero participar')], BASE, { silencioso });
res.bienvenida = correr('Desconocido: bienvenida y Quiero participar', [txt('Hola, quiero información'), boton('participar', 'Quiero participar')],
  { id: 8, nombre: null, primer_nombre: null, estado: 'contactado', opt_out: 0 }, { silencioso });
res.sale = correr('A mitad del cuestionario toca Quiero participar: sale al pago y conserva lo respondido', [
  plantilla('Quiero participar'),
  txt('gracias'),
], BASE, { silencioso, registro: { paso: 'nombre', interes: 'cierre', modalidad: 'individual', situacion: 'no', momento: 'ahora', pendiente: JSON.stringify({ campo: 'nombre', tipo: 'base', valor: 'William Rubio' }) } });

res.completo = correr('Cuestionario en curso: completo (datos de la base: confirma nombre, corrige correo)', [
  lista('a_cierre', 'Cierre Contable y Fiscal'),
  boton('b_empresa', 'Para una empresa'),
  boton('c_si', 'Sí'),
  lista('d_ahora', 'Inscribirme ahora'),
  boton('conf_si'), // nombre de la base
  boton('conf_si'), // correo de la base (ya corregido gmial -> gmail)
  boton('conf_si'), // ciudad Bogotá
  boton('conf_no'), // empresa: cambiarla
  txt('SOLUCTIA S.A.S.'),
  txt('contador publico'),
], BASE, enCurso);

res.escrito = correr('Cuestionario en curso, responde escribiendo', [
  txt('las dos'),
  txt('individual'),
  txt('soy independiente'),
  txt('necesito mas info'),
  txt('juan'), // incompleto
  txt('JUAN  david  DE LA  torre 😀'),
  txt('juan@hotmial.com'),
  boton('conf_no'), // "No, está bien así": deja hotmial
  txt('medellin, antioquia'),
  txt('aux. contable'),
], { id: 9, nombre: null, primer_nombre: null, estado: 'contactado', opt_out: 0 }, enCurso);

res.info = correr('Cuestionario en curso: "no" en A, Más información y luego baja', [
  txt('no'), // en la pregunta A: no es una baja
  lista('a_info'),
  txt('salir'),
], BASE, enCurso);

res.pagar = correr('Más información y luego Quiero participar (formas de pago, sin cuestionario)', [
  plantilla('Más información'),
  boton('pagar', 'Quiero participar'),
  boton('hablar', 'Hablar con asesor'),
], BASE, { silencioso });

res.alta = correr('De baja escribe algo, luego ALTA', [txt('hola'), txt('ALTA')], { ...BASE, opt_out: 1, estado: 'opt_out' }, { silencioso });

res.retoma = correr('Cuestionario en curso: empresa "no aplica"; registro completo y vuelve a escribir', [
  lista('a_sagrilaft'),
  boton('b_individual'),
  boton('c_no'),
  lista('d_empresa'),
  txt('si'),
  txt('si'),
  txt('si'),
  txt('no aplica'), // empresa: d_empresa obliga a preguntarla; "no aplica" la deja vacía
  txt('Gerente'),
  txt('gracias!'),
], BASE, enCurso);

// ── Seguimiento (plantillas de Utilidad por segmento) ──
const SEGUIMIENTO = { id: 4, tipo: 'seguimiento', origen_campana_id: 2, nombre: 'Seguimiento calientes', url_inscripcion: 'https://wa.me/573142511033', detalle: null };
const ORIGEN = { paso: 'fin', interes: 'sagrilaft', nombre: 'William Rubio', clasificacion: 'caliente', corporativo: 0 };
const seg = (nombre, pasos, origen = ORIGEN) => correr(nombre, pasos, BASE, { silencioso, campana: SEGUIMIENTO, origen });
res.segInscribirme = seg('Seguimiento: Inscribirme', [plantilla('Inscribirme')]);
res.segCotizacion = seg('Seguimiento: Recibir cotización', [plantilla('Recibir cotización')], { ...ORIGEN, interes: 'ambas' });
res.segVerInfo = seg('Seguimiento: Ver información', [plantilla('Ver información')]);
res.segInfo = seg('Seguimiento: Ver información y luego Inscribirme', [plantilla('Ver información'), boton('seg_inscribirme', 'Inscribirme')]);
res.segTexto = seg('Seguimiento: escribe una frase con "no quiero" (no es baja)', [txt('no quiero pagar en efectivo, ¿aceptan transferencia?')]);
res.segBaja = seg('Seguimiento: No deseo recibir mensajes', [plantilla('No deseo recibir mensajes')]);

// ── Campaña de una capacitación: Máster Class para el sector naviero (sin precio en el chat) ──
const NAVIEROS = {
  id: 7, tipo: 'invitacion', plantilla: 'cetex_info_regimen_sancionatorio', nombre: 'Navieros - Régimen Sancionatorio',
  url_inscripcion: 'https://wa.me/573142511033', detalle: null,
};
const nav = (nombre, pasos) => correr(nombre, pasos, BASE, { silencioso, campana: NAVIEROS });
res.navTexto = nav('Navieros: escribe una pregunta -> PDF + asesor', [txt('Buenas tardes, ¿cuánto cuesta?')]);
res.navTexto2 = nav('Navieros: vuelve a escribir -> solo asesor (sin repetir el PDF)', [txt('Hola'), txt('¿A qué hora es?')]);
res.navAsesor = nav('Navieros: respuesta rápida "Hablar con un asesor"', [plantilla('Hablar con un asesor')]);
res.navInfo = nav('Navieros: Más información', [boton('mas_info', 'Más información')]);
res.navPagar = nav('Navieros: Quiero participar', [boton('pagar', 'Quiero participar')]);
res.navBaja = nav('Navieros: No deseo recibir mensajes', [plantilla('No deseo recibir mensajes')]);
res.navMenu = nav('Navieros: después del PDF, Más opciones y Ver seminarios (la Máster Class de primera)', [
  txt('Buenas'),
  boton('m_menu', 'Más opciones'),
  boton('m_seminarios', 'Ver seminarios'),
]);

// ── Chat con menú (nov. 2026) ──
const NUEVO = { id: 21, nombre: null, primer_nombre: null, estado: 'contactado', opt_out: 0 };
res.saludo = correr('Chat: saludo (3 botones + enlace directo al asesor)', [txt('Hola')], BASE, { silencioso });
res.seminarios = correr('Chat: Ver seminarios -> SAGRILAFT -> Quiero inscribirme', [
  txt('hola'),
  boton('m_seminarios', 'Ver seminarios'),
  lista('s_sagrilaft', 'SAGRILAFT y PTEE'),
  boton('pagar', 'Quiero inscribirme'),
], BASE, { silencioso });
res.master = correr('Chat: Máster Class -> Quiero inscribirme (sin precio, al asesor)', [
  boton('m_seminarios', 'Ver seminarios'),
  lista('s_sancionatorio', 'Régimen Sancionatorio'),
  boton('pagar', 'Quiero inscribirme'),
], BASE, { silencioso });
res.contacto = correr('Chat: Que me contacten (confirma datos de la base)', [
  boton('m_contacto', 'Que me contacten'),
  boton('conf_si'), // nombre de la base
  boton('conf_si'), // correo de la base (gmial -> gmail)
  boton('pais_co', 'Colombia'),
  txt('contador publico'),
  lista('sec_logistica', 'Logística y transporte'),
], BASE, { silencioso });

// ── Campaña "Estoy interesado" (recordatorio de la Máster Class, dic. 2026) ──
const RECORDATORIO = {
  id: 8, tipo: 'invitacion', plantilla: 'cetex_recordatorio_master_class', nombre: 'Recordatorio Máster Class',
  url_inscripcion: 'https://wa.me/573142511033', detalle: null,
};
const rec = (nombre, pasos, contacto = BASE) => correr(nombre, pasos, contacto, { silencioso, campana: RECORDATORIO });
const DATOS_REC = [plantilla('Estoy interesado'), boton('conf_si'), boton('conf_si'), boton('pais_co', 'Colombia'), txt('contaduria publica'), lista('sec_aduanas', 'Agencia de aduanas')];
res.recDatos = rec('Recordatorio: Estoy interesado -> 5 datos -> cómo continuar', DATOS_REC);
res.recContacto = rec('Recordatorio: … -> Deseo ser contactado', [...DATOS_REC, boton('e_contacto', 'Deseo ser contactado')]);
res.recAsesor = rec('Recordatorio: … -> Hablar con un asesor', [...DATOS_REC, boton('e_asesor', 'Hablar con un asesor')]);
res.recAmbos = rec('Recordatorio: toca los dos botones y repite', [...DATOS_REC, boton('e_contacto'), boton('e_contacto'), boton('e_asesor')]);
res.recEscribe = rec('Recordatorio: escribe la elección', [...DATOS_REC, txt('mmm'), txt('prefiero que me contacten')]);
res.recOtro = rec('Recordatorio: sin datos en la base, otro país y otro sector (escritos)', [
  plantilla('Estoy interesado'), txt('Ana María López'), txt('ana@gmail.com'), boton('pais_otro', 'Otro país'), txt('panama'),
  txt('Derecho'), txt('otro sector'), txt('pesca artesanal'),
], { id: 22, nombre: null, primer_nombre: null, estado: 'contactado', opt_out: 0 });
res.recMitad = rec('Recordatorio: deja los datos a medias y vuelve a tocar el botón', [plantilla('Estoy interesado'), boton('conf_si'), plantilla('Estoy interesado')]);
res.recBaja = rec('Recordatorio: No deseo recibir mensajes', [plantilla('No deseo recibir mensajes')]);
res.recTexto = rec('Recordatorio: escribe en vez de tocar el botón', [txt('¿a qué hora es?')]);
res.recHablar = rec('Recordatorio: con los datos dados, toca Hablar con asesor del PDF', [...DATOS_REC, boton('hablar', 'Hablar con asesor')]);
res.contactoErr = correr('Chat: Que me contacten sin datos en la base: errores y luego SALIR', [
  txt('quiero que me llamen'),
  txt('ana'), // nombre incompleto
  txt('Ana María López'),
  txt('ana@@correo'), // correo inválido
  txt('salir'),
], NUEVO, { silencioso });
res.contactoVolver = correr('Chat: Que me contacten y escribe "menú" a mitad', [boton('m_contacto'), boton('conf_si'), txt('menú')], BASE, { silencioso });
res.contactoRetoma = correr('Chat: retoma la solicitud incompleta', [boton('m_contacto'), boton('conf_si'), txt('menú'), boton('m_contacto')], BASE, { silencioso });
res.esperaNombre = correr('Chat: Que me contacten (queda esperando el nombre)', [boton('m_contacto')], NUEVO, { silencioso });
res.faq = correr('Chat: Preguntas frecuentes (todas)', [
  boton('m_preguntas', 'Preguntas'),
  lista('f_valor'),
  lista('f_pago'),
  lista('f_certificado'),
  lista('f_modalidad'),
  lista('f_comprobante'),
  lista('f_empresa'),
  lista('f_fechas'),
], BASE, { silencioso });
res.libre = correr('Chat: texto libre', [
  txt('Buenas tardes, ¿cuánto cuesta el taller de sagrilaft?'),
  txt('quiero hablar con alguien'),
  txt('gracias'),
  txt('asdfgh'),
  txt('no quiero pagar con tarjeta, ¿hay transferencia bancaria?'),
], BASE, { silencioso });
res.libreInfo = correr('Chat: pide información de un seminario por nombre', [txt('hola, quiero información del seminario de cierre')], BASE, { silencioso });
res.sinCampana = correr('Chat sin campaña activa: saludo y todos los PDF', [txt('hola'), boton('m_seminarios'), lista('s_todos', 'Todas')], BASE, { silencioso, campana: null });
res.sinContacto = correr('Sin contacto en la base: menú y Que me contacten', [txt('hola'), boton('m_contacto')], null, { silencioso });
res.noLegible = correr('Chat: envía un audio', [{ clase: 'otro', tipo: 'audio' }], BASE, { silencioso });
res.segChat = seg('Seguimiento: texto sin acción -> chat normal (pregunta frecuente)', [txt('¿dan certificado?')]);

// ── Vigencia: el Cierre (última sesión 26 nov.) deja de ofrecerse el 27 ──
process.env.OFERTA_HOY = '2026-11-27';
res.vencInfo = correr('27 nov.: Más información (sin el Cierre)', [plantilla('Más información')], BASE, { silencioso });
res.vencPago = correr('27 nov.: Quiero participar (sin el Cierre)', [plantilla('Quiero participar')], BASE, { silencioso });
res.vencBienv = correr('27 nov.: bienvenida (sin el Cierre)', [txt('hola')], { id: 10, nombre: null, primer_nombre: null, estado: 'contactado', opt_out: 0 }, { silencioso });
res.vencCierre = correr('27 nov.: pide el Cierre por nombre', [txt('quiero info del cierre contable')], BASE, { silencioso });
process.env.OFERTA_HOY = '2026-11-20';

// ── Comprobaciones ──
const ok = (cond, msg) => {
  console.log(`${cond ? '✓' : '✗ FALLA'} ${msg}`);
  if (!cond) process.exitCode = 1;
};
console.log('\n═══════════ Comprobaciones ═══════════');
const a = res.completo.registro;
ok(a.paso === 'fin' && a.completado_en, 'flujo completo termina en "fin"');
ok(a.clasificacion === 'caliente' && a.corporativo === 1, 'inscribirse ahora + empresa = caliente y corporativo');
ok(a.nombre === 'William Rubio' && a.correo === 'wrubio@gmail.com' && a.ciudad === 'Bogotá', 'datos confirmados de la base normalizados');
ok(a.empresa === 'Soluctia S.A.S.' && a.cargo === 'Contador Público', `empresa y cargo normalizados (${a.empresa} · ${a.cargo})`);
const b = res.escrito.registro;
ok(b.paso === 'fin' && b.interes === 'ambas' && b.modalidad === 'individual' && b.situacion === 'independiente', 'respuestas escritas reconocidas');
ok(b.clasificacion === 'interesado' && b.corporativo === 0, 'necesita más info = interesado');
ok(b.nombre === 'Juan David de la Torre', `nombre limpio (${b.nombre})`);
ok(b.correo === 'juan@hotmial.com' && b.ciudad === 'Medellín' && b.empresa == null, `correo sin corregir por elección, ciudad normalizada, sin empresa (${b.correo} · ${b.ciudad})`);
ok(b.cargo === 'Auxiliar Contable', `cargo normalizado (${b.cargo})`);
const c = res.info;
ok(c.contacto.opt_out === 1 && c.respuesta === 'opt_out', '"salir" a mitad del cuestionario = baja');
ok(c.registro.interes === 'info' && c.registro.paso === 'modalidad', '"no" en la pregunta A no fue baja; "Más información" sigue a B');
ok(res.alta.contacto.opt_out === 0, 'ALTA reactiva');
const d = res.retoma.registro;
ok(d.paso === 'fin' && d.empresa == null && d.cargo === 'Gerente' && d.clasificacion === 'interesado' && d.corporativo === 1, 'retoma y "no aplica" en empresa');
ok(res.segInscribirme.respuesta === 'participar' && !res.segInscribirme.registro, 'seguimiento: Inscribirme = participar, sin cuestionario');
ok(res.segCotizacion.respuesta === 'participar', 'seguimiento: Recibir cotización = participar');
ok(res.segInfo.respuesta === 'participar', 'seguimiento: Ver información y luego Inscribirme');
ok(res.segTexto.respuesta === 'texto' && res.segTexto.contacto.opt_out === 0, 'seguimiento: "no quiero pagar…" no es baja');
ok(res.segBaja.contacto.opt_out === 1, 'seguimiento: No deseo recibir mensajes = baja');

// ── Información y pago (src/oferta.js) ──
const cuerpo = (x) => x.cuerpo || x.texto || x.leyenda || '';
const ctas = (acc) => acc.filter((x) => x.tipo === 'cta_url');
const fc = ctas(res.completo.ultimas);
ok(fc.length === 1 && fc[0].boton === 'Hablar con asesor' && /Valor por participante/.test(fc[0].cuerpo) && /\$190\.000 \+ IVA/.test(fc[0].cuerpo) && !/340\.000/.test(fc[0].cuerpo),
  'final corporativo: cotización con el valor de su capacitación y botón al asesor');
const fe = ctas(res.escrito.ultimas);
ok(fe.length === 2 && fe[0].boton === 'Inscribirme en línea' && fe[0].url === ENLACES.web && fe[1].boton === 'Enviar comprobante' && fe[1].url === ENLACES.comprobante,
  'final individual: [Inscribirme en línea] + [Enviar comprobante] medidos');
ok(/58999443557/.test(fe[0].cuerpo) && /900\.626\.419-4/.test(fe[0].cuerpo) && /Cetex Asesores S\.A\.S\./.test(fe[0].cuerpo) && /\$190\.000 \+ IVA/.test(fe[0].cuerpo) && /\$340\.000 \+ IVA/.test(fe[0].cuerpo),
  'final individual (ambas): cuenta, titular, NIT y los dos valores + IVA');
ok(res.escrito.ultimas.filter((x) => x.tipo === 'documento').length === 2, 'final con "necesito más info": antes van los 2 PDF');
ok(/capacitaciones@cetex\.com\.co/.test(fe[1].cuerpo), 'comprobante: correo de CETEX');
const si = ctas(res.segInscribirme.ultimas);
ok(si.length === 2 && /SAGRILAFT/.test(si[0].cuerpo) && /\$340\.000 \+ IVA/.test(si[0].cuerpo) && !/190\.000/.test(si[0].cuerpo) && /William/.test(si[0].cuerpo),
  'seguimiento Inscribirme: valor de la capacitación de origen (SAGRILAFT) y nombre');
ok(/\$190\.000/.test(ctas(res.segCotizacion.ultimas)[0].cuerpo) && /\$340\.000/.test(ctas(res.segCotizacion.ultimas)[0].cuerpo), 'seguimiento cotización "ambas": los dos valores por participante');
const vi = res.segVerInfo.ultimas;
ok(vi.length === 2 && vi[0].tipo === 'documento' && /sagrilaft/.test(vi[0].pdf) && vi[1].tipo === 'botones' && !/Jenith/.test(vi[1].cuerpo),
  'seguimiento Ver información: solo el PDF de su capacitación y luego los botones');
ok(!TODAS.some((x) => x.tipo !== 'documento' && /👥 Para/.test(cuerpo(x))), 'la ficha en texto no se envía junto al PDF (solo es respaldo)');
ok(TODAS.filter((x) => x.tipo === 'documento').every((x) => x.respaldo && /👥/.test(x.respaldo)), 'cada PDF lleva la ficha de respaldo por si falla');
// "Más información" -> PDFs -> [Quiero participar] [Hablar con asesor] -> formas de pago, sin cuestionario
const P = res.pagar;
ok(P.registro && P.registro.paso === 'inicio' && !P.registro.interes && P.respuesta === 'asesor', 'Quiero participar tras la información: no inicia el cuestionario');
ok(TODAS.some((x) => x.tipo === 'botones' && x.botones.map((b) => b.id).join() === 'pagar,hablar,m_menu'), 'tras los PDF: botones [Quiero inscribirme] [Hablar con asesor] [Más opciones]');

ok(!TODAS.some((x) => /226\.100|404\.600/.test(cuerpo(x))), 'nunca se muestra el total con IVA');
const largo = TODAS.filter((x) => cuerpo(x).length > 1024);
ok(!largo.length, `ningún mensaje supera 1024 caracteres (máx. ${Math.max(...TODAS.map((x) => cuerpo(x).length))})`);
const pg = ctas(TODAS).filter((x) => x.boton === 'Inscribirme en línea');
ok(pg.length && pg.every((x) => /checkout\.wompi\.co\/l\/VPOS_kvde1L/.test(x.cuerpo) && /58999443557/.test(x.cuerpo) && /Inscribirme en línea/.test(x.cuerpo)),
  'formas de pago: página de CETEX, datáfono Wompi y transferencia');
const titulos = TODAS.flatMap((x) => (x.tipo === 'cta_url' ? [x.boton] : x.tipo === 'botones' ? x.botones.map((b) => b.title) : []));
ok(titulos.every((t) => t.length <= 20), `botones de máx. 20 caracteres (${[...new Set(titulos)].join(' · ')})`);

// ── "Quiero participar" va directo al pago (nov. 2026) ──
const pp = res.participar;
ok(pp.registro.paso === 'inicio' && !pp.registro.interes && pp.respuesta === 'participar' && pp.contacto.estado === 'interesado', 'plantilla Quiero participar: sin cuestionario, respuesta participar');
ok(ctas(pp.ultimas).map((x) => x.boton).join() === 'Inscribirme en línea,Enviar comprobante' && !pp.ultimas.some((x) => x.tipo === 'lista'),
  'plantilla Quiero participar: formas de pago + comprobante, sin preguntas');
ok(/190\.000/.test(pp.ultimas[0].cuerpo) && /340\.000/.test(pp.ultimas[0].cuerpo) && /wompi/.test(pp.ultimas[0].cuerpo), 'sin capacitación elegida: los dos valores y Wompi');
ok(ctas(res.bienvenida.ultimas).length === 2 && res.bienvenida.registro.paso === 'inicio', 'desconocido: bienvenida -> Quiero participar -> formas de pago');
const sa = res.sale;
ok(sa.registro.paso === 'inicio' && sa.registro.pendiente === null && sa.registro.interes === 'cierre' && sa.registro.momento === 'ahora',
  'a mitad del cuestionario: sale (paso inicio) y conserva lo respondido');
ok(sa.ultimas.length === 1 && sa.ultimas[0].tipo === 'botones' && !/nombre/i.test(sa.ultimas[0].cuerpo), 'después de salir, "gracias" no se toma como nombre');

// ── Campaña navieros: solo la Máster Class y sin precio (la asesora lo da por WhatsApp) ──
const sinPrecio = (acc) => !acc.some((x) => /\$\s?\d|wompi|58999443557/i.test(cuerpo(x)));
const ids = (x) => (x.botones || x.filas || []).map((b) => b.id).join();
const nt = res.navTexto;
ok(nt.ultimas.length === 2 && nt.ultimas[0].tipo === 'documento' && /master-class/.test(nt.ultimas[0].pdf)
  && nt.ultimas[1].tipo === 'botones' && ids(nt.ultimas[1]) === 'pagar,hablar,m_menu' && /Máster Class/.test(nt.ultimas[1].cuerpo) && /William/.test(nt.ultimas[1].cuerpo) && sinPrecio(nt.ultimas),
  'navieros: al escribir recibe el PDF de la Máster Class y luego las opciones, sin precio');
ok(nt.espera && nt.reenviar.length === 1 && nt.reenviar[0].tipo === 'botones', 'navieros: queda esperando respuesta (se reenvían las opciones, no el PDF)');
const nt2 = res.navTexto2.ultimas;
ok(nt2.length === 1 && nt2[0].tipo === 'botones' && /3 de diciembre/.test(nt2[0].cuerpo) && /5:00 a 9:00/.test(nt2[0].cuerpo) && !/SAGRILAFT|Cierre/.test(nt2[0].cuerpo),
  'navieros: si vuelve a escribir ("¿a qué hora es?") responde la pregunta sin repetir el PDF');
const nm = res.navMenu.turnos;
ok(nm[1].acciones.length === 2 && ids(nm[1].acciones[0]) === 'm_seminarios,m_contacto,m_preguntas', 'navieros: Más opciones = menú');
ok(nm[2].acciones[0].tipo === 'lista' && nm[2].acciones[0].filas[0].id === 's_sancionatorio', 'navieros: en Ver seminarios la Máster Class va de primera');
ok(nt.registro.paso === 'inicio' && nt.respuesta === 'texto' && !nt.ultimas.some((x) => x.tipo === 'lista'), 'navieros: sin cuestionario');
ok(res.navAsesor.ultimas.length === 1 && res.navAsesor.ultimas[0].url === URL && res.navAsesor.respuesta === 'asesor',
  'respuesta rápida "Hablar con un asesor" = enlace al asesor');
const ni = res.navInfo.ultimas;
ok(ni.length === 2 && ni[0].tipo === 'documento' && /master-class/.test(ni[0].pdf) && /conferencista/.test(ni[0].leyenda) && ni[1].tipo === 'botones' && /confirma el valor/.test(ni[1].cuerpo),
  'navieros Más información: solo el PDF de la Máster Class');
const np = res.navPagar.ultimas;
ok(np.length === 1 && np[0].tipo === 'cta_url' && np[0].boton === 'Hablar con asesor' && /confirma el valor/.test(np[0].cuerpo) && sinPrecio(np),
  'navieros Quiero participar: al asesor, sin precio ni formas de pago');
ok(res.navBaja.contacto.opt_out === 1, 'navieros: No deseo recibir mensajes = baja');

// ── Vigencia: lo que ya pasó no se ofrece ──
const vd = res.vencInfo.ultimas.filter((x) => x.tipo === 'documento');
ok(vd.length === 2 && !vd.some((x) => /cierre/.test(x.pdf)), '27 nov.: Más información ya no envía el PDF del Cierre');
const vp = res.vencPago.ultimas[0].cuerpo;
ok(!/190\.000|Cierre/.test(vp) && /340\.000/.test(vp) && /te lo confirma un asesor/.test(vp), '27 nov.: formas de pago sin el Cierre; la Máster Class sin precio');
const vb = res.vencBienv.ultimas[0].cuerpo;
ok(!/Cierre/.test(vb) && /SAGRILAFT/.test(vb) && /Régimen Sancionatorio/.test(vb) && !/dos excelentes/.test(vb), '27 nov.: bienvenida solo con lo vigente');

const vc = res.vencCierre.ultimas;
ok(vc.length === 1 && vc[0].tipo === 'lista' && /ya se realizó/.test(vc[0].cuerpo) && !vc[0].filas.some((f) => f.id === 's_cierre'),
  '27 nov.: si pide el Cierre por nombre, se le dice que ya se realizó y se listan las abiertas');

// ── Chat con menú (nov. 2026) ──
const sl = res.saludo.ultimas;
ok(sl.length === 2 && ids(sl[0]) === 'm_seminarios,m_contacto,m_preguntas' && /Bienvenido/.test(sl[0].cuerpo) && /SAGRILAFT/.test(sl[0].cuerpo),
  'saludo: bienvenida con las capacitaciones y [Ver seminarios] [Que me contacten] [Preguntas]');
ok(sl[1].tipo === 'cta_url' && sl[1].boton === 'Hablar con asesor' && sl[1].url === URL && /SALIR/.test(sl[1].cuerpo), 'saludo: enlace directo al asesor y cómo darse de baja');
ok(res.saludo.espera && res.saludo.reenviar.length === 2 && res.saludo.chat.paso === 'menu', 'saludo: queda esperando respuesta (se reenvían los 2 mensajes)');

const sm = res.seminarios.turnos;
ok(sm[1].acciones[0].tipo === 'lista' && ids(sm[1].acciones[0]) === 's_cierre,s_sagrilaft,s_sancionatorio,s_todos', 'Ver seminarios: lista cerrada con las vigentes y "Todas"');
const sg = sm[2].acciones;
ok(sg.length === 2 && sg[0].tipo === 'documento' && /sagrilaft/.test(sg[0].pdf) && sg[1].tipo === 'botones' && ids(sg[1]) === 'pagar,hablar,m_menu',
  'elige SAGRILAFT: primero el PDF y luego [Quiero inscribirme] [Hablar con asesor] [Más opciones]');
ok(sm[2].espera && sm[2].reenviar.length === 1 && sm[2].reenviar[0].tipo === 'botones', 'tras el PDF: espera respuesta y el recordatorio no reenvía el PDF');
const si2 = ctas(sm[3].acciones);
ok(si2.length === 2 && /340\.000/.test(si2[0].cuerpo) && !/190\.000/.test(si2[0].cuerpo) && !sm[3].espera, 'Quiero inscribirme (SAGRILAFT): solo su valor y formas de pago, sin temporizador');
const av = res.seminarios.avisos;
ok(av.length === 1 && av[0].evento === 'inscripcion' && av[0].interes === 'sagrilaft' && av[0].nombre === 'William Rubio' && av[0].correo === 'wrubio@gmail.com',
  'Quiero inscribirme: solicitud de inscripción y aviso al asesor con nombre, correo y seminario');
const ms = res.master;
ok(ms.ultimas.length === 1 && ms.ultimas[0].tipo === 'cta_url' && /confirma el valor/.test(ms.ultimas[0].cuerpo) && sinPrecio(ms.ultimas)
  && ms.avisos.length === 1 && ms.avisos[0].interes === 'sancionatorio', 'Máster Class: Quiero inscribirme va al asesor sin precio y avisa al asesor');

const ct = res.contacto;
const s1 = ct.solicitudes[0];
ok(ct.turnos[0].acciones[0].tipo === 'texto' && /5 datos/.test(ct.turnos[0].acciones[0].texto) && /Dato 1 de 5/.test(ct.turnos[0].acciones[1].cuerpo),
  'Que me contacten: explica y pide el dato 1 de 5 (propone el nombre de la base)');
ok(ct.solicitudes.length === 1 && s1.tipo === 'contacto' && s1.estado === 'nueva' && s1.nombre === 'William Rubio' && s1.correo === 'wrubio@gmail.com'
  && s1.pais === 'Colombia' && s1.profesion === 'Contador Público' && s1.sector === 'Logística y transporte', `Que me contacten: solicitud completa y normalizada (${s1.pais} · ${s1.profesion} · ${s1.sector})`);
ok(ct.avisos.length === 1 && ct.avisos[0].evento === 'contacto', 'Que me contacten: aviso al asesor al completar');
ok(ct.ultimas.length === 1 && ct.ultimas[0].tipo === 'cta_url' && /Listo, William/.test(ct.ultimas[0].cuerpo) && !ct.espera && ct.chat.paso === 'menu' && ct.chat.solicitud_id === null,
  'Que me contacten: cierre con enlace al asesor, sin temporizador; la solicitud sale del chat');
const ce = res.contactoErr;
ok(/nombre y apellido/.test(ce.turnos[1].acciones[0].texto) && /no parece válido/.test(ce.turnos[3].acciones[0].texto), 'Que me contacten: nombre incompleto y correo inválido se vuelven a pedir');
ok(ce.contacto.opt_out === 1 && ce.solicitudes[0].estado === 'incompleta' && ce.solicitudes[0].nombre === 'Ana María López' && !ce.avisos.length
  && ce.chat.paso === 'inicio' && ce.chat.solicitud_id === null, 'SALIR a mitad de los datos: baja, solicitud incompleta y sin aviso');
const cv = res.contactoVolver;
ok(cv.ultimas.length === 2 && ids(cv.ultimas[0]) === 'm_seminarios,m_contacto,m_preguntas' && cv.chat.paso === 'menu' && cv.chat.solicitud_id === 1
  && cv.solicitudes[0].estado === 'incompleta' && cv.solicitudes[0].nombre === 'William Rubio', '"menú" a mitad de los datos: vuelve al menú y la solicitud queda incompleta');
const cr = res.contactoRetoma;
ok(cr.solicitudes.length === 1 && /William Rubio/.test(cr.ultimas[1].cuerpo), 'retoma "Que me contacten": usa la misma solicitud y propone lo que ya dio');

const fq = res.faq.turnos;
ok(fq[0].acciones[0].tipo === 'lista' && fq[0].acciones[0].filas.length === 7, 'Preguntas: lista con las 7 preguntas frecuentes');
const fr = (i) => fq[i].acciones.map(cuerpo).join('\n');
ok(/\$190\.000 \+ IVA/.test(fr(1)) && /\$340\.000 \+ IVA/.test(fr(1)) && /te lo confirma un asesor/.test(fr(1)), 'pregunta valor: valores + IVA y la Máster Class sin precio');
ok(/58999443557/.test(fr(2)) && /wompi/.test(fr(2)) && /cetex\.com\.co\/inscripcion/.test(fr(2)), 'pregunta pago: página, Wompi y transferencia');
ok(/^🎓 Sí\./.test(fr(3)) && /certificado digital/.test(fr(3)), 'pregunta certificado');
ok(/usuario y contraseña/.test(fr(4)) && /Google Meet/.test(fr(4)), 'pregunta modalidad');
ok(fq[5].acciones[0].tipo === 'cta_url' && fq[5].acciones[0].boton === 'Enviar comprobante' && fq[5].acciones[0].url === ENLACES.comprobante, 'pregunta comprobante: botón Enviar comprobante');
ok(fq[6].acciones[0].tipo === 'cta_url' && /Valor por participante/.test(fq[6].acciones[0].cuerpo) && fq[6].acciones[0].url === URL, 'pregunta empresa: cotización con el asesor');
ok(/3 de diciembre/.test(fr(7)) && /5 y 12 de diciembre/.test(fr(7)), 'pregunta fechas y horarios');
ok(fq.slice(1).every((p) => p.espera && ids(p.acciones[p.acciones.length - 1]) === 'm_seminarios,m_contacto,m_menu'), 'cada respuesta termina con [Ver seminarios] [Que me contacten] [Más opciones]');

const lb = res.libre.turnos;
ok(/^¡Hola, William! 👋/.test(lb[0].acciones[0].cuerpo) && /340\.000/.test(lb[0].acciones[0].cuerpo) && !/190\.000/.test(lb[0].acciones[0].cuerpo),
  'texto "¿cuánto cuesta el taller de sagrilaft?": saluda y da solo ese valor');
ok(lb[1].acciones.length === 1 && lb[1].acciones[0].tipo === 'cta_url' && lb[1].acciones[0].url === URL, 'texto "quiero hablar con alguien": enlace al asesor');
ok(lb[2].acciones.length === 1 && lb[2].acciones[0].tipo === 'botones' && !lb[2].espera, 'texto "gracias": responde con opciones y sin temporizador');
ok(lb[3].acciones.length === 2 && /No logré entender/.test(lb[3].acciones[0].cuerpo), 'texto que no se entiende: el menú');
ok(res.libre.contacto.opt_out === 0 && /58999443557/.test(lb[4].acciones[0].cuerpo), '"no quiero pagar con tarjeta…" no es baja: responde las formas de pago');
const li = res.libreInfo.ultimas;
ok(li.length === 2 && li[0].tipo === 'documento' && /cierre/.test(li[0].pdf), 'pide un seminario por nombre: su PDF');
ok(!res.sinCampana.registro && res.sinCampana.ultimas.filter((x) => x.tipo === 'documento').length === 3 && res.sinCampana.chat.paso === 'menu',
  'sin campaña activa: el chat funciona igual (Todas = 3 PDF)');
const sc = res.sinContacto;
ok(sc.ultimas.length === 1 && sc.ultimas[0].tipo === 'cta_url' && !sc.chat && !sc.solicitudes.length, 'sin contacto en la base: "Que me contacten" va al asesor (no se guarda nada)');
ok(/solo puedo leer texto/.test(res.noLegible.ultimas[0].cuerpo) && res.noLegible.ultimas.length === 2, 'audio o imagen: avisa y muestra el menú');
ok(/certificado digital/.test(res.segChat.ultimas[0].cuerpo) && /SAGRILAFT/.test(res.segChat.ultimas[0].cuerpo) && !/Cierre/.test(res.segChat.ultimas[0].cuerpo),
  'seguimiento: un texto sin acción se responde como pregunta frecuente de su capacitación');

// ── Campaña "Estoy interesado" ──
const rd = res.recDatos;
ok(/Máster Class/.test(rd.turnos[0].acciones[0].texto) && /5 datos/.test(rd.turnos[0].acciones[0].texto) && rd.turnos[0].respuesta === 'interesado',
  'Estoy interesado: queda registrado el botón y pide 5 datos');
ok(ids(rd.turnos[2].acciones[0]) === 'pais_co,pais_otro' && rd.turnos[4].acciones[0].tipo === 'lista' && rd.turnos[4].acciones[0].filas.length === 10, 'país con botones y sector con lista');
ok(rd.ultimas.length === 1 && ids(rd.ultimas[0]) === 'e_contacto,e_asesor' && rd.espera && rd.chat.paso === 'eleccion' && !rd.avisos.length,
  'con los 5 datos: [Deseo ser contactado] [Hablar con un asesor]');
const rs = rd.solicitudes[0];
ok(rs.tipo === 'interesado' && rs.nombre === 'William Rubio' && rs.correo === 'wrubio@gmail.com' && rs.pais === 'Colombia' && rs.profesion === 'Contaduría Pública'
  && rs.sector === 'Agencia de aduanas' && rs.interes === 'sancionatorio', `datos normalizados (${rs.pais} · ${rs.profesion} · ${rs.sector})`);
const rk = res.recContacto;
ok(rk.avisos.length === 1 && rk.avisos[0].evento === 'contacto' && rk.solicitudes[0].tipo === 'contacto' && rk.solicitudes[0].estado === 'nueva' && rk.respuesta === 'contacto'
  && /te contactará pronto/.test(rk.ultimas[0].cuerpo) && rk.chat.solicitud_id === null && !rk.espera, 'Deseo ser contactado: aviso al asesor con los datos y el botón');
const ra = res.recAsesor;
ok(ra.avisos.length === 1 && ra.avisos[0].evento === 'asesor' && ra.avisos[0].sector === 'Agencia de aduanas' && ra.solicitudes[0].tipo === 'asesor' && ra.respuesta === 'asesor'
  && ra.ultimas.length === 1 && ra.ultimas[0].tipo === 'cta_url' && ra.ultimas[0].url === URL && sinPrecio(ra.ultimas), 'Hablar con un asesor: enlace directo y aviso con los datos');
ok(res.recAmbos.avisos.map((x) => x.evento).join() === 'contacto,asesor' && res.recAmbos.solicitudes.length === 1, 'toca los dos botones: un aviso por cada uno, sin repetir');
ok(ids(res.recEscribe.turnos[6].acciones[0]) === 'e_contacto,e_asesor' && res.recEscribe.avisos.length === 1 && res.recEscribe.avisos[0].evento === 'contacto', 'si escribe la elección también sirve');
const ro = res.recOtro.solicitudes[0];
ok(ro.pais === 'Panamá' && ro.profesion === 'Derecho' && ro.sector === 'Pesca artesanal' && res.recOtro.chat.paso === 'eleccion', `otro país y otro sector escritos (${ro.pais} · ${ro.sector})`);
ok(res.recMitad.solicitudes.length === 1 && /William Rubio/.test(res.recMitad.ultimas[1].cuerpo), 'vuelve a tocar el botón: sigue la misma solicitud');
ok(res.recBaja.contacto.opt_out === 1, 'recordatorio: No deseo recibir mensajes = baja');
ok(res.recTexto.ultimas[0].tipo === 'documento' && /master-class/.test(res.recTexto.ultimas[0].pdf), 'recordatorio: si escribe, primero el PDF de la Máster Class');
ok(res.recHablar.avisos.length === 1 && res.recHablar.avisos[0].evento === 'asesor', 'con los datos dados, Hablar con asesor también avisa');

// ── Inactividad (src/inactividad.js) ──
const rc = recordatorio(res.saludo.reenviar, 'WILLIAM');
ok(rc.length === 2 && /^¿Sigues ahí, William\? 👋/.test(rc[0].cuerpo) && rc[1].tipo === 'cta_url' && !/Sigues/.test(rc[1].cuerpo), 'recordatorio: el último mensaje otra vez, con "¿Sigues ahí?"');
const rq = recordatorio(JSON.stringify(res.esperaNombre.reenviar), null);
ok(rq.length === 1 && /^¿Sigues ahí\? 👋/.test(rq[0].texto) && /Dato 1 de 5/.test(rq[0].texto), 'recordatorio de una pregunta de datos (guardado como JSON)');
ok(recordatorio(null, 'x').length === 0, 'sin mensaje guardado no hay recordatorio');
const dp = despedidaInactividad('ana maría');
ok(dp.length === 1 && /Gracias por escribirnos, Ana/.test(dp[0].texto) && /\*Hola\*/.test(dp[0].texto) && /cetex\.com\.co/.test(dp[0].texto), 'despedida por inactividad');

// ── Límites de WhatsApp ──
const listas = TODAS.filter((x) => x.tipo === 'lista');
ok(listas.every((x) => x.filas.length >= 1 && x.filas.length <= 10 && x.boton.length <= 20 && x.seccion.length <= 24), 'listas: 1 a 10 filas, botón ≤ 20 y sección ≤ 24');
const filas = listas.flatMap((x) => x.filas);
ok(filas.every((f) => f.title.length <= 24 && (!f.description || f.description.length <= 72)), `filas: título ≤ 24 y descripción ≤ 72 (máx. ${Math.max(...filas.map((f) => f.title.length))})`);
ok(TODAS.filter((x) => x.tipo === 'botones').every((x) => x.botones.length >= 1 && x.botones.length <= 3), 'mensajes con 1 a 3 botones');
ok(!TODAS.some((x) => cuerpo(x).length > 1024), 'ningún mensaje del chat supera 1024 caracteres');
