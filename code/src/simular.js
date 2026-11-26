'use strict';

/**
 * Simula la conversación de la campaña sin BD ni WhatsApp.
 * Sirve para revisar los textos y el cuestionario antes de probar en el teléfono real.
 *
 *   npm run simular
 */

const { decidir, respuestaFinal } = require('./conversacion');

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

/** Corre una conversación y devuelve el registro final (para las comprobaciones). */
const TODAS = []; // todas las acciones de todas las conversaciones (para revisar límites de WhatsApp)
function correr(nombre, pasos, contactoInicial = BASE, { silencioso = false, campana = CAMPANA, origen = null, registro: inicial = null } = {}) {
  const log = (s) => !silencioso && console.log(s);
  log(`\n═══════════ ${nombre} ═══════════`);
  let c = contactoInicial && { ...contactoInicial };
  let registro = inicial && { ...inicial };
  let respuesta = null;
  let ultimas = [];
  for (const entrada of pasos) {
    const plan = decidir({ contacto: c, campana, registro, origen, entrada, url: URL, enlaces: ENLACES });
    ultimas = plan.acciones;
    TODAS.push(...plan.acciones);
    log(`\n▶ ${JSON.stringify(entrada)}`);
    for (const a of plan.acciones) log(mostrar(a));
    if (!plan.acciones.length) log('  BOT: (no responde)');
    if (c) c = { ...c, ...plan.contacto };
    if (plan.registro) registro = { ...(registro || {}), ...plan.registro };
    if (plan.respuesta) respuesta = respuestaFinal(respuesta, plan.respuesta);
    log(`  » respuesta=${respuesta || '—'} · paso=${registro?.paso || '—'} · ${registro?.clasificacion || ''}${c?.opt_out ? ' · OPT-OUT' : ''}`);
  }
  return { registro, contacto: c, respuesta, ultimas };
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

// ── Vigencia: el Cierre (última sesión 26 nov.) deja de ofrecerse el 27 ──
process.env.OFERTA_HOY = '2026-11-27';
res.vencInfo = correr('27 nov.: Más información (sin el Cierre)', [plantilla('Más información')], BASE, { silencioso });
res.vencPago = correr('27 nov.: Quiero participar (sin el Cierre)', [plantilla('Quiero participar')], BASE, { silencioso });
res.vencBienv = correr('27 nov.: bienvenida (sin el Cierre)', [txt('hola')], { id: 10, nombre: null, primer_nombre: null, estado: 'contactado', opt_out: 0 }, { silencioso });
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
ok(P.registro && P.registro.paso === 'inicio' && !P.registro.interes && P.respuesta === 'participar', 'Quiero participar tras la información: no inicia el cuestionario');
ok(TODAS.some((x) => x.tipo === 'botones' && x.botones.map((b) => b.id).join() === 'pagar,hablar'), 'tras los PDF: botones [Quiero participar] [Hablar con asesor]');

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
const nt = res.navTexto;
ok(nt.ultimas.length === 2 && nt.ultimas[0].tipo === 'documento' && /master-class/.test(nt.ultimas[0].pdf)
  && nt.ultimas[1].tipo === 'cta_url' && nt.ultimas[1].url === URL && /Máster Class/.test(nt.ultimas[1].cuerpo) && /William/.test(nt.ultimas[1].cuerpo) && sinPrecio(nt.ultimas),
  'navieros: al escribir recibe el PDF de la Máster Class y luego el enlace al asesor, sin precio');
const nt2 = res.navTexto2.ultimas;
ok(nt2.length === 1 && nt2[0].tipo === 'cta_url' && nt2[0].url === URL && /Máster Class/.test(nt2[0].cuerpo), 'navieros: si vuelve a escribir, solo el enlace al asesor (no repite el PDF)');
ok(nt.registro.paso === 'inicio' && nt.respuesta === 'texto' && !nt.ultimas.some((x) => x.tipo === 'lista'), 'navieros: sin cuestionario');
ok(res.navAsesor.ultimas.length === 1 && res.navAsesor.ultimas[0].url === URL && res.navAsesor.respuesta === 'participar',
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
