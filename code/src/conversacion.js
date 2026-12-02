'use strict';

/**
 * Conversación del chat de CETEX. Función pura: no toca BD ni WhatsApp.
 * decidir() devuelve { acciones, respuesta, contacto, registro, chat, espera, reenviar, solicitud, avisos }
 * y index.js lo ejecuta.
 *
 *   Menú (desde nov. 2026). Saludo = dos mensajes:
 *     [Ver seminarios] [Que me contacten] [Preguntas]  +  [Hablar con asesor] (enlace directo)
 *     Ver seminarios    -> lista de las capacitaciones vigentes -> PDF y luego
 *                          [Quiero inscribirme] [Hablar con asesor] [Más opciones]
 *     Que me contacten  -> nombre, correo, país, carrera, sector laboral -> solicitud para el asesor
 *     Preguntas         -> lista de preguntas frecuentes (src/oferta.js) -> respuesta + opciones
 *     Texto libre       -> palabras clave (precio, pago, certificado, asesor, un seminario…);
 *                          si no se entiende: el saludo o el menú
 *
 *   "Estoy interesado" (botón de la plantilla cetex_recordatorio_master_class): pide esos mismos
 *   datos y después [Deseo ser contactado] [Hablar con un asesor]. El botón que toca queda en
 *   solicitudes.tipo (interesado | contacto | asesor) y en envios.respuesta.
 *
 *   Avisos al asesor (index.js -> src/avisos.js): desea ser contactado, eligió hablar con un
 *   asesor, quiere inscribirse; y, al despedirse por inactividad (src/inactividad.js), dejó los
 *   datos incompletos o los dio sin elegir.
 *   Inactividad: si el último mensaje pide elegir o responder (`espera`), a los 10 min se
 *   reenvía (`reenviar`, ver recordatorio()) y 10 min después va la despedida.
 *
 *   Plantilla de campaña (marketing) con botones de respuesta rápida:
 *     Quiero participar          -> formas de pago (valor + IVA, página, Wompi, transferencia) + comprobante
 *     Más información            -> PDF de cada capacitación + [Quiero inscribirme] [Hablar con asesor] [Más opciones]
 *     No deseo recibir mensajes  -> opt-out en todas las campañas
 *
 *   Campaña de UNA capacitación (plantilla en O.cursoDeCampana, ej. sector naviero): la
 *   primera vez que escribe recibe el PDF de esa capacitación y las opciones; después, el menú.
 *   Sin valor (Máster Class): "Quiero inscribirme" va al asesor, que da el precio por WhatsApp.
 *
 *   Cuestionario A–D (ya no se inicia desde nov. 2026). Se conserva para los registros que lo
 *   empezaron antes y para la segmentación de los seguimientos
 *   (tabla `registros`, una fila por contacto y campaña; `paso` = pregunta pendiente):
 *     interes   A ¿Cuál capacitación te interesa?   cierre | sagrilaft | ambas | info
 *     modalidad B ¿Cómo deseas participar?          individual | empresa | varias
 *     situacion C ¿Trabajas en una empresa?          si | no | independiente
 *     momento   D ¿Cuándo inscribirte?               ahora | info | empresa
 *     nombre, correo, ciudad, empresa (si aplica), cargo   -> normalizados (src/normalizar.js)
 *     fin       individual: valor + medios de pago; corporativo: cotización con el asesor
 *   Clasificación: caliente (D = ahora) · interesado (D = más info / opciones para empresa)
 *                  · potencial (no llegó a D). `corporativo` = empresa o varias personas.
 *
 *   Valores, medios de pago, fichas y preguntas frecuentes: src/oferta.js.
 *   Solo se ofrecen las capacitaciones vigentes (hasta su última sesión).
 */

const N = require('./normalizar');
const O = require('./oferta');

const MARCA = process.env.CLIENTE_NOMBRE || 'CETEX';
const WEB = process.env.CLIENTE_WEB_TEXTO || 'www.cetex.com.co';
const TELEFONO = process.env.CLIENTE_TELEFONO || '314 251 1033';
const WA_ASESOR = 'https://wa.me/' + String(process.env.CLIENTE_WHATSAPP || '573142511033').replace(/\D/g, '');

const despedida = () => `¡En ${MARCA} seguimos impulsando tu crecimiento profesional!\n🌐 ${WEB} · 📞 ${TELEFONO}`;

// ─── Botones ────────────────────────────────────────────────

// Intenciones globales (botones de la plantilla y del chat).
const BTN = {
  participar: { id: 'participar', title: 'Quiero participar' },
  mas_info: { id: 'mas_info', title: 'Más información' },
  opt_out: { id: 'opt_out', title: 'No deseo mensajes' },
  // Después de la información (PDF): formas de pago o asesor.
  pagar: { id: 'pagar', title: 'Quiero inscribirme' },
  hablar: { id: 'hablar', title: 'Hablar con asesor' },
  // Botones con enlace (cta_url, máx. 20 caracteres)
  asesor: 'Hablar con asesor',
  web: 'Inscribirme en línea',
  comprobante: 'Enviar comprobante',
};

// Menú del chat.
const MENU = {
  seminarios: { id: 'm_seminarios', title: 'Ver seminarios' },
  contacto: { id: 'm_contacto', title: 'Que me contacten' },
  preguntas: { id: 'm_preguntas', title: 'Preguntas' },
  mas: { id: 'm_menu', title: 'Más opciones' },
};
// Después de "Estoy interesado" y de los datos: cómo quiere seguir (máx. 20 caracteres por botón).
const ELEGIR = [
  { id: 'e_contacto', title: 'Deseo ser contactado' },
  { id: 'e_asesor', title: 'Hablar con un asesor' },
];
const BOTONES_INFO = [BTN.pagar, BTN.hablar, MENU.mas];
const BOTONES_SEGUIR = [MENU.seminarios, MENU.contacto, MENU.mas];

// ─── Preguntas de opción del cuestionario antiguo (A–D) ─────

const k = (s) => N.clave(s);

const PREGUNTAS = {
  interes: {
    tipo: 'lista',
    texto: '*A.* ¿Cuál de nuestras capacitaciones te interesa?',
    boton: 'Ver opciones',
    seccion: 'Capacitaciones',
    opciones: [
      { id: 'a_cierre', valor: 'cierre', title: 'Cierre Contable y Fiscal', description: 'Con IA y sin IA · 23, 25 y 26 de noviembre' },
      { id: 'a_sagrilaft', valor: 'sagrilaft', title: 'SAGRILAFT y PTEE', description: 'Taller práctico · 5 y 12 de diciembre' },
      { id: 'a_sancionatorio', valor: 'sancionatorio', title: 'Régimen Sancionatorio', description: 'Máster Class · 3 de diciembre' },
      { id: 'a_ambas', valor: 'ambas', title: 'Cierre y SAGRILAFT' },
      { id: 'a_info', valor: 'info', title: 'Más información', description: 'Deseo conocer más información' },
    ],
    escrito(t) {
      const cierre = /cierre|contab|fiscal/.test(t);
      const sagri = /sagrilaft|ptee|lavado/.test(t);
      if (/sancionatori|aduaner|2586|master/.test(t)) return 'sancionatorio';
      if (/ambas|ambos|las dos|los dos|todas|todos/.test(t) || (cierre && sagri)) return 'ambas';
      if (cierre) return 'cierre';
      if (sagri) return 'sagrilaft';
      if (/info|detalle|conocer/.test(t)) return 'info';
      return null;
    },
  },
  modalidad: {
    tipo: 'botones',
    texto: '*B.* ¿Cómo deseas participar?\n\n• Inscripción individual\n• Inscripción para una empresa\n• Inscripción para varias personas',
    opciones: [
      { id: 'b_individual', valor: 'individual', title: 'Individual' },
      { id: 'b_empresa', valor: 'empresa', title: 'Para una empresa' },
      { id: 'b_varias', valor: 'varias', title: 'Varias personas' },
    ],
    escrito(t) {
      if (/varias|varios|grupo|personas|equipo|colaboradores|empleados/.test(t)) return 'varias';
      if (/individual|personal|yo solo|solo yo|para mi\b/.test(t)) return 'individual';
      if (/empresa|compania|corporativ/.test(t)) return 'empresa';
      return null;
    },
  },
  situacion: {
    tipo: 'botones',
    texto: '*C.* ¿Actualmente trabajas en una empresa?',
    opciones: [
      { id: 'c_si', valor: 'si', title: 'Sí' },
      { id: 'c_no', valor: 'no', title: 'No' },
      { id: 'c_indep', valor: 'independiente', title: 'Soy independiente' },
    ],
    escrito(t) {
      if (/independiente|freelance|por mi cuenta|negocio propio|empresa propia/.test(t)) return 'independiente';
      if (/^(si|claro|correcto|afirmativo|asi es|s)\b/.test(t)) return 'si';
      if (/^no\b|desemplead|no trabajo/.test(t)) return 'no';
      return null;
    },
  },
  momento: {
    tipo: 'lista',
    texto: '*D.* ¿Cuándo te gustaría realizar la inscripción?',
    boton: 'Ver opciones',
    seccion: 'Inscripción',
    opciones: [
      { id: 'd_ahora', valor: 'ahora', title: 'Inscribirme ahora', description: 'Deseo inscribirme ahora' },
      { id: 'd_info', valor: 'info', title: 'Necesito más info', description: 'Estoy interesado(a), pero necesito más información' },
      { id: 'd_empresa', valor: 'empresa', title: 'Opciones para empresa', description: 'Estoy consultando opciones para mi empresa' },
    ],
    escrito(t) {
      if (/empresa|compania/.test(t)) return 'empresa';
      if (/ahora|ya mismo|inscribirme|inscribir|de una|hoy/.test(t)) return 'ahora';
      if (/info|duda|pregunta|mas datos|pensar/.test(t)) return 'info';
      return null;
    },
  },
};

// ─── Datos (cuestionario antiguo y "Que me contacten") ──────

const DATOS = {
  nombre: {
    pregunta: '¿Cuál es tu *nombre completo*?',
    confirmar: (v) => `¿Tu nombre completo es *${v}*?`,
  },
  correo: {
    pregunta: '¿Cuál es tu *correo electrónico*?',
    confirmar: (v) => `¿Tu correo electrónico es *${v}*?`,
  },
  ciudad: {
    pregunta: '¿En qué *ciudad* resides?',
    confirmar: (v) => `¿Resides en *${v}*?`,
  },
  empresa: {
    pregunta: '¿A qué *empresa* perteneces?\nSi no aplica, toca el botón.',
    confirmar: (v) => `¿Perteneces a la empresa *${v}*?`,
  },
  cargo: {
    pregunta: '¿Qué *cargo* desempeñas?',
    confirmar: (v) => `¿Tu cargo es *${v}*?`,
  },
  pais: {
    pregunta: '¿En qué *país* resides?',
    confirmar: (v) => `¿Resides en *${v}*?`,
  },
  profesion: {
    pregunta: '¿Cuál es tu *carrera* o profesión?',
    confirmar: (v) => `¿Tu carrera o profesión es *${v}*?`,
  },
  sector: {
    pregunta: '¿En qué *sector laboral* te desempeñas?',
    confirmar: (v) => `¿Tu sector laboral es *${v}*?`,
  },
};

// Opciones cerradas (también se puede escribir). Sin `valor`: se pide escribirlo.
const opcion = (id, title) => ({ id, title, valor: title });
const OPCIONES_DATO = {
  pais: [opcion('pais_co', 'Colombia'), { id: 'pais_otro', title: 'Otro país' }],
  sector: [
    opcion('sec_naviero', 'Naviero y portuario'),
    opcion('sec_aduanas', 'Agencia de aduanas'),
    opcion('sec_logistica', 'Logística y transporte'),
    opcion('sec_comex', 'Importador o exportador'),
    opcion('sec_zf', 'Zona franca'),
    opcion('sec_contable', 'Contable y financiero'),
    opcion('sec_legal', 'Legal y consultoría'),
    opcion('sec_publico', 'Sector público'),
    opcion('sec_educacion', 'Educación'),
    { id: 'sec_otro', title: 'Otro sector' },
  ],
};

// Cómo se pide escribir el dato cuando la persona no acepta el que propone el bot.
const ESCRIBE = {
  nombre: '*nombre completo*',
  correo: '*correo electrónico*',
  ciudad: '*ciudad* de residencia',
  cargo: '*cargo*',
  pais: '*país* de residencia',
  profesion: '*carrera* o profesión',
  sector: '*sector laboral*',
};

const VALIDAR = {
  nombre: N.nombre,
  correo: N.correo,
  ciudad: N.ciudad,
  empresa: N.empresa,
  cargo: N.cargo,
  pais: N.pais,
  sector: N.sector,
  profesion: (t) => {
    const r = N.cargo(t);
    return r.ok ? r : { ...r, motivo: 'profesion_invalida' };
  },
};

const ERRORES = {
  nombre_incompleto: 'Por favor escribe tu nombre y apellido. Ejemplo: *María Fernanda Gómez*',
  nombre_largo: 'Escribe solo tu nombre y apellidos, por favor.',
  correo_invalido: 'Ese correo no parece válido 🤔. Escríbelo de nuevo, por ejemplo: *nombre@empresa.com*',
  ciudad_invalida: 'No reconocí la ciudad. Escríbela de nuevo, por ejemplo: *Bogotá*',
  empresa_invalida: 'Escribe el nombre de la empresa o toca *No aplica*.',
  cargo_invalido: 'Escribe tu cargo, por ejemplo: *Contador Público*',
  pais_invalido: 'No reconocí el país. Escríbelo de nuevo, por ejemplo: *Colombia*',
  profesion_invalida: 'Escribe tu carrera o profesión, por ejemplo: *Contador Público*',
  sector_invalido: 'Escribe tu sector laboral, por ejemplo: *Logística y transporte*',
};

const BTN_SI = { id: 'conf_si', title: 'Sí, es correcto' };
const BTN_NO = { id: 'conf_no', title: 'No, cambiarlo' };
const BTN_NA = { id: 'emp_na', title: 'No aplica' };

const PASOS_OPCION = ['interes', 'modalidad', 'situacion', 'momento'];
/** Datos que piden "Que me contacten" y "Estoy interesado" (en `chats.paso` mientras los da; profesion = carrera). */
const PASOS_CONTACTO = ['nombre', 'correo', 'pais', 'profesion', 'sector'];
/** ¿La solicitud ya tiene los datos? (el sector es el último que se pide). */
const datosCompletos = (s) => !!(s && s.nombre && s.correo && s.sector);

/** ¿Se le pregunta la empresa? Solo si trabaja en una o se inscribe por/para una empresa. */
const pideEmpresa = (r) => r.situacion === 'si' || r.modalidad === 'empresa' || r.modalidad === 'varias' || r.momento === 'empresa';

const pasosDatos = (r) => ['nombre', 'correo', 'ciudad', ...(pideEmpresa(r) ? ['empresa'] : []), 'cargo'];

function siguiente(paso, r) {
  const orden = [...PASOS_OPCION, ...pasosDatos(r), 'fin'];
  const i = orden.indexOf(paso);
  return i < 0 ? 'interes' : orden[i + 1];
}

/** Clasificación comercial a partir de las respuestas. */
function clasificar(r) {
  if (r.momento === 'ahora') return 'caliente';
  if (r.momento === 'info' || r.momento === 'empresa') return 'interesado';
  return 'potencial';
}
const esCorporativo = (r) => (r.modalidad === 'empresa' || r.modalidad === 'varias' || r.momento === 'empresa' ? 1 : 0);

/** Dato que ya tenemos del contacto (base de CETEX) para pedir solo confirmación. */
function datoConocido(campo, contacto) {
  if (!contacto) return null;
  if (campo === 'nombre') {
    const r = N.nombre(contacto.nombre);
    return r.ok ? r.valor : null;
  }
  if (campo === 'correo') {
    for (const parte of String(contacto.correo || '').split(/[;,\s/]+/)) {
      const r = N.correo(parte);
      if (r.ok) return r.sugerencia || r.valor;
    }
    return null;
  }
  if (campo === 'ciudad') {
    // contactos.ciudad es una región deducida ("Medellín / Antioquia"); solo sirve si es una ciudad conocida.
    return contacto.ciudad && N.esCiudadConocida(contacto.ciudad) ? contacto.ciudad : null;
  }
  if (campo === 'empresa') {
    const r = N.empresa(contacto.empresa);
    return contacto.empresa && r.ok ? r.valor : null;
  }
  return null;
}

// ─── Intenciones ────────────────────────────────────────────

const RE_BAJA =
  /\b(salir|stop|baja|darme de baja|cancelar suscripci[oó]n|no (me )?interesa|no deseo|no quiero|no (me )?(escriban|env[ií]en|contacten)|eliminar(me)?)\b/i;
// En un flujo (cuestionario, datos, seguimiento) solo cuenta un pedido de baja explícito (para no confundir "No" con la baja).
const RE_BAJA_EXPLICITA =
  /^\s*(salir|stop|parar|baja|darme de baja|cancelar|no me interesa|no (deseo|quiero) recibir( m[aá]s)? mensajes|no me escriban( m[aá]s)?)\s*[.!]*\s*$/i;
const RE_ALTA = /^\s*alta\s*$/i;
const RE_SI = /^(si|sí|correcto|es correcto|ok|okay|dale|listo|claro|exacto|asi es)$/;
const RE_NO = /^(no|no es|incorrecto|cambiar|cambiarlo|otro)$/;
const RE_NO_APLICA = /^(no aplica|n a|na|ninguna|ninguno|no tengo|no trabajo|independiente|no)$/;
// Mientras da sus datos: volver al menú sin terminar la solicitud.
const RE_VOLVER = /^(menu|menu principal|volver|inicio|atras|regresar|mas opciones)$/;

/** Clasifica el botón de la plantilla por su payload o su texto. */
function botonPlantilla(entrada) {
  const t = `${entrada.payload || ''} ${entrada.titulo || ''}`;
  if (/no deseo|no recibir|no me interesa|no estoy interesad|opt_?out|baja/i.test(t)) return 'opt_out';
  if (/interesad[oa]/i.test(t)) return 'interesado'; // "Estoy interesado": pide los datos
  if (/contactad[oa]|contacten/i.test(t)) return 'contacto';
  if (/asesor|hablar/i.test(t)) return 'hablar'; // respuesta rápida "Hablar con (un) asesor"
  if (/m[aá]s info|informaci[oó]n|mas_info/i.test(t)) return 'mas_info';
  if (/participar|inscrib/i.test(t)) return 'participar';
  return 'texto';
}

/**
 * Botón (o texto) en respuesta a una plantilla de seguimiento:
 * inscribirme | cotizacion | asesor | duda | info | null.
 */
function accionSeguimiento(entrada) {
  const t = N.clave(`${entrada.id || ''} ${entrada.payload || ''} ${entrada.titulo || ''} ${entrada.texto || ''}`);
  if (/cotiza/.test(t)) return 'cotizacion';
  // "pagar" = botón "Quiero inscribirme" que va tras la información (solo por id: "no quiero pagar…" es texto).
  if (entrada.id === 'pagar' || /inscrib/.test(t)) return 'inscribirme';
  if (entrada.id === 'hablar') return 'asesor';
  if (/asesor/.test(t)) return 'asesor';
  if (/duda|pregunta/.test(t)) return 'duda';
  if (/ver info|informacion|mas info/.test(t)) return 'info';
  return null;
}

/** Capacitación nombrada en un texto (ya pasado por N.clave). */
const CURSO_EN_TEXTO = [
  ['sancionatorio', /sancionatori|aduaner|2586|master|naviero|regimen/],
  ['sagrilaft', /sagrilaft|ptee|lavado de activos|oficial de cumplimiento/],
  ['cierre', /cierre|contab|fiscal|niif|decreto 701/],
];
const cursoEnTexto = (tk) => (CURSO_EN_TEXTO.find(([, re]) => re.test(tk)) || [])[0] || null;

/**
 * Qué pide un texto libre (ya pasado por N.clave). El orden importa: lo más específico primero.
 * f_* = pregunta frecuente (src/oferta.js).
 */
function intencionTexto(tk) {
  if (!tk) return null;
  const n = tk.split(' ').length;
  if (/comprobante|ya pague|ya hice el pago|ya realice el pago|soporte de pago/.test(tk)) return 'f_comprobante';
  if (/\b(llamen|llamenme|llamarme|llamada|contacten|contactenme|contactarme|me contacte|me llame)\b/.test(tk)) return 'contacto';
  if (/\b(asesor|asesora|asesoria|humano|una persona|alguien|hablar con)\b/.test(tk)) return 'asesor';
  if (/\b(inscrib\w*|matricul\w*|participar|apuntarme|separar (un )?cupo)\b/.test(tk)) return 'inscribir';
  if (/\b(empresa|empresas|grupo|grupal|cotizacion|cotizar|factura|colaboradores|empleados|varias personas)\b/.test(tk)) return 'f_empresa';
  if (/\b(pago|pagar|pagos|transferencia|wompi|tarjeta|consignar|consignacion|nequi|daviplata|bancolombia|numero de cuenta|pse)\b/.test(tk)) return 'f_pago';
  if (/\b(precio|precios|valor|cuesta|cuestan|costo|costos|cuanto|tarifa|inversion)\b/.test(tk)) return 'f_valor';
  if (/certificad|diploma|constancia/.test(tk)) return 'f_certificado';
  if (/\b(virtual|presencial|en linea|online|link|enlace|plataforma|conectarme|conectar|meet|zoom|modalidad|duracion)\b/.test(tk)) return 'f_modalidad';
  if (/\b(fecha|fechas|horario|horarios|hora|cuando|inicia|empieza|comienza)\b/.test(tk)) return 'f_fechas';
  if (/\b(seminario|seminarios|curso|cursos|taller|talleres|capacitacion|capacitaciones|informacion|info|temario|programa|brochure|pdf|detalles|conferencista)\b/.test(tk)) return 'seminarios';
  if (n <= 5 && /^(gracias|muchas gracias|mil gracias|ok gracias|listo gracias|perfecto|ok|okay|listo|dale|entendido)\b/.test(tk)) return 'gracias';
  if (/^(hola|holi|buen dia|buenos dias|buenas|buenas tardes|buenas noches|menu|inicio|opciones|empezar|saludos|hi|hello)\b/.test(tk)) return 'menu';
  return null;
}

// Prioridad para no "bajar" la respuesta registrada en un envío.
const PRIORIDAD = { texto: 1, mas_info: 2, interesado: 3, participar: 3, contacto: 4, asesor: 4, opt_out: 5 };
const respuestaFinal = (anterior, nueva) =>
  !anterior || (PRIORIDAD[nueva] || 0) >= (PRIORIDAD[anterior] || 0) ? nueva : anterior;

const leerJson = (p) => {
  if (!p) return null;
  if (typeof p === 'object') return p;
  try {
    return JSON.parse(p);
  } catch {
    return null;
  }
};

// ─── Decisión ───────────────────────────────────────────────

/**
 * @param {object} o
 * @param {object|null} o.contacto  fila de `contactos`
 * @param {object|null} o.campana   fila de `campanas`
 * @param {object|null} o.registro  fila de `registros` (null si aún no hay)
 * @param {object|null} o.origen    en un seguimiento: registro del cuestionario en la campaña de origen
 * @param {object|null} o.chat      fila de `chats` (menú, datos que está dando)
 * @param {object|null} o.solicitud fila de `solicitudes` en curso (chats.solicitud_id)
 * @param {object} o.entrada        { clase: 'boton_plantilla'|'boton'|'lista'|'texto'|'otro', titulo?, payload?, id?, texto? }
 * @param {string} o.url            enlace del botón "Hablar con asesor" (medido vía /r/<token> si hay dominio)
 * @param {object} [o.enlaces]      { web, comprobante } (medidos vía /r/<token>?a=…)
 *
 * Devuelve además de las acciones:
 *   chat       cambios para `chats` (paso, pendiente, interes, solicitud_id) — null sin contacto
 *   espera     true si el último mensaje pide elegir o responder (arranca el temporizador)
 *   reenviar   acciones que se reenvían si no responde en 10 min
 *   solicitud  { crear, tipo, estado?, campos } para `solicitudes` (o null)
 *   avisos     eventos para el asesor: 'contacto' | 'asesor' | 'inscripcion'
 */
function decidir({ contacto, campana, registro, origen = null, chat = null, solicitud = null, entrada, url, enlaces = {} }) {
  const acciones = [];
  const texto = (t) => acciones.push({ tipo: 'texto', texto: t });
  const botones = (cuerpo, lista) => acciones.push({ tipo: 'botones', cuerpo, botones: lista });
  const lista = (cuerpo, boton, seccion, filas) => acciones.push({ tipo: 'lista', cuerpo, boton, seccion, filas });
  const cta = (cuerpo, boton = BTN.asesor, destino = url || WA_ASESOR) => acciones.push({ tipo: 'cta_url', cuerpo, boton, url: destino });
  // PDF de public/docs/; index.js lo envía (subido a Meta o por enlace) y, si falla, manda el respaldo en texto.
  const documento = (c) =>
    acciones.push({ tipo: 'documento', pdf: c.pdf, archivo: c.archivo, leyenda: O.leyendaPdf(c), respaldo: O.resumen(c) });

  // Temporizador de inactividad: el último mensaje (o los `n` últimos) espera respuesta.
  let espera = false;
  let reenviar = null;
  const esperar = (n = 1) => {
    espera = true;
    reenviar = acciones.slice(-n);
  };

  const r = registro ? { ...registro, pendiente: leerJson(registro.pendiente) } : null;
  const cambios = {}; // registro de la campaña (cuestionario)
  const actual = () => ({ ...(r || {}), ...cambios });

  const ch = { paso: 'inicio', ...(chat || {}), pendiente: leerJson(chat?.pendiente) };
  const chatCambios = {};
  const chatActual = () => ({ ...ch, ...chatCambios });
  const paso = (p) => {
    chatCambios.paso = p;
  };
  // Inicio de la charla (primera vez, después de una despedida o tras 12 h sin escribir).
  const inicio = ch.paso === 'inicio';

  let sol = null; // solicitud que se crea o actualiza en este turno
  const avisos = [];
  const solDatos = () => ({ ...(solicitud || {}), ...(sol?.campos || {}) });

  const primer = () => {
    const n = solDatos().nombre || actual().nombre || origen?.nombre || contacto?.primer_nombre || '';
    return n ? N.tipoTitulo(String(n).split(' ')[0]) : '';
  };
  const saludo = () => (primer() ? `, ${primer()}` : '');
  const hola = () => (inicio ? `¡Hola${saludo()}! 👋 ` : '');

  // Campaña de una sola capacitación (ej. Máster Class para el sector naviero).
  const foco = campana?.tipo !== 'seguimiento' ? O.cursoDeCampana(campana) : null;
  const elegido = (interes) => (O.CURSOS[interes] && O.vigente(O.CURSOS[interes]) ? O.CURSOS[interes] : null);
  /** Capacitaciones de las que se habla: la elegida, si no la de la campaña, si no todas las vigentes. */
  const cursosPara = (interes) => {
    if (elegido(interes)) return [elegido(interes)];
    if (foco && O.vigente(foco)) return [foco];
    return O.cursosDe(interes);
  };
  const interesActual = () => chatActual().interes || r?.interes || origen?.interes || null;
  /** Vigentes, con la capacitación de la campaña de primera. */
  const vigentes = () => {
    const todas = O.cursosDe(null).filter(O.vigente);
    return foco ? [...todas.filter((c) => c === foco), ...todas.filter((c) => c !== foco)] : todas;
  };
  const conValor = (cursos) => cursos.some((c) => c.valor);
  // "de el Taller…" -> "del Taller…"
  const deFrase = (cursos) => {
    const f = cursos.length === 1 ? cursos[0].frase : 'nuestras capacitaciones';
    return f.startsWith('el ') ? `del ${f.slice(3)}` : `de ${f}`;
  };

  // En una campaña: la primera interacción crea el registro (para /respuestas).
  const marcar = () => {
    if (campana && !r && !cambios.paso) cambios.paso = 'inicio';
  };

  let respuesta = null;
  const contactoCambios = {};
  const fin = () => {
    const reg = Object.keys(cambios).length ? { ...cambios } : null;
    if (reg) {
      const a = actual();
      reg.clasificacion = clasificar(a);
      reg.corporativo = esCorporativo(a);
      if (!r && !reg.paso) reg.paso = 'inicio';
    }
    return {
      acciones,
      respuesta,
      contacto: contactoCambios,
      registro: campana && contacto && reg ? reg : null,
      chat: contacto ? chatCambios : null,
      espera: !!contacto && espera,
      reenviar: contacto && espera ? reenviar : null,
      solicitud: contacto ? sol : null,
      avisos: contacto && sol ? avisos : [],
    };
  };

  // ── Menú ──
  const bienvenida = () => {
    const abiertas = vigentes();
    return (
      `¡Hola${saludo()}! 👋 Bienvenido(a) a ${MARCA}.\n` +
      'Nos alegra que quieras fortalecer tus conocimientos y actualizarte profesionalmente.' +
      (abiertas.length ? `\n\nEstas son nuestras próximas capacitaciones:\n\n${O.agenda(abiertas)}` : '')
    );
  };

  /** Saludo / menú: [Ver seminarios] [Que me contacten] [Preguntas] + enlace directo al asesor. */
  function menu(intro) {
    botones(`${intro}\n\n¿Cómo te podemos ayudar?`, [MENU.seminarios, MENU.contacto, MENU.preguntas]);
    cta(`Si prefieres hablar ya con un asesor de ${MARCA}, toca el botón. 👇\n\nSi no deseas recibir más mensajes, escribe *SALIR*.`);
    esperar(2);
    paso('menu');
    marcar();
  }

  const asesor = () => {
    cta(`Con gusto${saludo()}. Un asesor de ${MARCA} te atiende por WhatsApp; escríbele aquí:`);
    paso('menu');
    marcar();
  };

  function sinCursos() {
    cta(`${hola()}Por ahora no tenemos capacitaciones abiertas. Un asesor de ${MARCA} te cuenta las próximas; escríbele aquí:`);
    paso('menu');
    marcar();
  }

  // ── Información y pago ──
  const PIE_INFO = (cursos) =>
    conValor(cursos)
      ? '¿Te gustaría inscribirte? Toca *Quiero inscribirme* para ver las formas de pago, *Hablar con asesor* si tienes alguna duda, o *Más opciones*.'
      : '¿Te gustaría inscribirte? Toca *Quiero inscribirme* y un asesor te confirma el valor y la inscripción, o *Más opciones* para ver el menú.';

  /** PDF de cada capacitación y luego [Quiero inscribirme] [Hablar con asesor] [Más opciones]. */
  function info(cursos) {
    if (!cursos.length) return sinCursos();
    cursos.forEach(documento);
    if (cursos.length === 1) chatCambios.interes = cursos[0].clave;
    botones(`${hola()}Te compartimos la información ${deFrase(cursos)} 👆\n\n${PIE_INFO(cursos)}`, BOTONES_INFO);
    esperar();
    paso('menu');
    marcar();
  }

  /** Solo los PDF (y, si se piden, botones propios). Para los seguimientos y el cuestionario antiguo. */
  function infoCursos(cursos, pie, lista) {
    cursos.forEach(documento);
    if (lista) {
      botones(pie, lista);
      esperar();
    }
  }

  /** Lista cerrada de capacitaciones vigentes (si hay una sola, va su PDF). */
  function verSeminarios(intro = '') {
    const cursos = vigentes();
    if (!cursos.length) return sinCursos();
    if (cursos.length === 1) return info(cursos);
    lista(
      `${intro}${hola()}Estas son nuestras capacitaciones abiertas. Elige una y te enviamos su información en PDF. 👇`,
      'Ver seminarios',
      'Capacitaciones',
      [...cursos.map(O.filaCurso), { id: 's_todos', title: 'Todas', description: 'Recibir la información de todas' }]
    );
    esperar();
    paso('menu');
    marcar();
  }

  /** Una capacitación pedida por nombre (botón o texto). Si ya pasó, la lista de las abiertas. */
  function infoDe(clave) {
    const c = elegido(clave);
    if (c) return info([c]);
    const pasada = O.CURSOS[clave];
    return verSeminarios(pasada ? `${pasada.frase.charAt(0).toUpperCase()}${pasada.frase.slice(1)} ya se realizó. ` : '');
  }

  /** Respuesta a una pregunta frecuente y opciones para seguir. */
  function frecuente(id, cursos) {
    if (!cursos.length) return sinCursos();
    const res = O.respuestaFrecuente(id, cursos);
    if (!res) return menu(`Con gusto${saludo()}.`);
    const seguir = `¿Te ayudo con algo más${saludo()}?`;
    if (res.boton === 'comprobante') cta(res.texto, BTN.comprobante, enlaces.comprobante || O.waComprobante());
    else if (res.boton === 'asesor') cta(`${hola()}${res.texto}`);
    if (res.boton) botones(seguir, BOTONES_SEGUIR);
    else botones(`${hola()}${res.texto}\n\n${seguir}`, BOTONES_SEGUIR);
    esperar();
    paso('menu');
    marcar();
  }

  function listaPreguntas() {
    lista(`${hola()}Estas son las preguntas más frecuentes. Elige una. 👇`, 'Ver preguntas', 'Preguntas frecuentes', O.PREGUNTAS_FRECUENTES);
    esperar();
    paso('menu');
    marcar();
  }

  /** Valor + medios de pago [Inscribirme en línea] y envío del comprobante [Enviar comprobante]. */
  function pasosPago(cursos, encabezado) {
    // Sin valor en el chat (Máster Class): el asesor da el precio y acompaña la inscripción por WhatsApp.
    if (!conValor(cursos)) {
      const cual = cursos.length === 1 ? ` en ${cursos[0].frase}` : '';
      cta(`¡Con gusto${saludo()}! 🙌 Un asesor de ${MARCA} te confirma el valor y te ayuda con tu inscripción${cual}. Escríbele aquí:`);
      return;
    }
    cta(O.inscripcion(cursos, encabezado), BTN.web, enlaces.web || O.PAGO.web);
    cta(`${O.comprobante()}\n\n${despedida()}`, BTN.comprobante, enlaces.comprobante || O.waComprobante());
  }

  /** Cierre según el registro: cotización con el asesor (corporativo) o pasos de pago (individual). */
  function pago(a, encabezado, { conInfo = false } = {}) {
    const cursos = cursosPara(a.interes);
    if (esCorporativo(a)) {
      cta(O.cotizacion(cursos, `${encabezado}\nComo es una inscripción empresarial, un asesor de ${MARCA} te prepara la cotización.`));
      return;
    }
    if (conInfo) infoCursos(cursos);
    pasosPago(cursos, `${encabezado}\nAsí completas tu inscripción:`);
  }

  /** "Quiere inscribirse": solicitud para el asesor con lo que ya sabemos de la persona. */
  function registrarInscripcion(cursos) {
    if (!contacto) return;
    const a = { ...(origen || {}), ...actual() };
    const d = solDatos(); // lo que ya dio en "Que me contacten" / "Estoy interesado"
    sol = {
      crear: true,
      tipo: 'inscripcion',
      estado: 'nueva',
      campos: {
        nombre: d.nombre || a.nombre || (contacto.nombre ? N.tipoTitulo(contacto.nombre) : null),
        correo: d.correo || a.correo || datoConocido('correo', contacto),
        ciudad: a.ciudad || contacto.ciudad || null,
        pais: d.pais || null,
        profesion: d.profesion || a.cargo || null,
        sector: d.sector || null,
        interes: cursos.length === 1 ? cursos[0].clave : null,
      },
    };
    avisos.push('inscripcion');
  }

  // ── "Que me contacten" y "Estoy interesado" ──
  function preguntarContacto(campo, { proponer = true } = {}) {
    paso(campo);
    const prefijo = `*Dato ${PASOS_CONTACTO.indexOf(campo) + 1} de ${PASOS_CONTACTO.length}* · `;
    const conocido = proponer ? solicitud?.[campo] || datoConocido(campo, contacto) : null;
    if (conocido) {
      chatCambios.pendiente = { campo, tipo: 'base', valor: conocido };
      botones(prefijo + DATOS[campo].confirmar(conocido), [BTN_SI, BTN_NO]);
    } else {
      chatCambios.pendiente = null;
      if (campo === 'pais') botones(prefijo + DATOS.pais.pregunta, OPCIONES_DATO.pais);
      else if (campo === 'sector') lista(prefijo + DATOS.sector.pregunta, 'Ver sectores', 'Sector laboral', OPCIONES_DATO.sector);
      else texto(prefijo + DATOS[campo].pregunta);
    }
    esperar();
  }

  /** tipo: 'contacto' (Que me contacten) | 'interesado' (botón "Estoy interesado" de la plantilla). */
  function iniciarContacto(tipo = 'contacto') {
    respuesta = tipo;
    if (!contacto) {
      // Sin registro en la base no se pueden guardar los datos: directo al asesor.
      cta(`Con gusto${saludo()}. Escríbele a un asesor de ${MARCA} y te atiende por WhatsApp:`);
      return;
    }
    contactoCambios.estado = 'interesado';
    const interes = interesActual() || foco?.clave || null;
    marcar();
    const enCurso = solicitud && ['contacto', 'interesado'].includes(solicitud.tipo) && solicitud.estado === 'incompleta';
    if (enCurso) sol = { crear: false, tipo, campos: { tipo, ...(interes ? { interes } : {}) } };
    else sol = { crear: true, tipo, estado: 'incompleta', campos: { interes } };
    // Ya dio sus datos y solo le faltaba elegir: no se le piden otra vez.
    if (enCurso && datosCompletos(solicitud)) return terminarDatos(tipo);
    const n = PASOS_CONTACTO.length;
    if (tipo === 'interesado') {
      const en = foco && O.vigente(foco) ? ` en ${foco.frase}` : '';
      texto(`¡Qué bueno que te interese participar${en}${saludo()}! 🙌 Compártenos ${n} datos rápidos para atenderte. 👇`);
    } else {
      texto(`¡Con gusto${saludo()}! 🙌 Déjanos tus datos y un asesor de ${MARCA} te contactará por WhatsApp o por llamada. Son ${n} datos rápidos. 👇`);
    }
    preguntarContacto(PASOS_CONTACTO[0]);
  }

  /** Con los datos completos: "Estoy interesado" elige cómo seguir; "Que me contacten" ya eligió. */
  function terminarDatos(tipo) {
    if (tipo !== 'interesado') return cerrarSolicitud('contacto');
    paso('eleccion');
    botones(`¡Gracias${saludo()}! ✅ Ya tenemos tus datos. ¿Cómo quieres continuar?`, ELEGIR);
    esperar();
  }

  /** Solicitud lista para el asesor (plataforma + WhatsApp) con el botón que tocó la persona. */
  function cerrarSolicitud(boton, { avisar = true } = {}) {
    if (avisar) {
      sol = { crear: false, ...(sol || {}), tipo: boton, estado: 'nueva' };
      sol.campos = { ...(sol.campos || {}), tipo: boton };
      avisos.push(boton);
    }
    respuesta = boton;
    contactoCambios.estado = 'interesado';
    Object.assign(chatCambios, { paso: 'menu', pendiente: null, solicitud_id: null });
    if (boton === 'asesor') {
      cta(`¡Con gusto${saludo()}! 🙌 Un asesor de ${MARCA} te atiende por WhatsApp; escríbele aquí:`);
      return;
    }
    cta(
      `¡Listo${saludo()}! ✅ Recibimos tus datos. Un asesor de ${MARCA} te contactará pronto por WhatsApp o por llamada.\n\n` +
        'Si prefieres no esperar, escríbele ya:'
    );
  }

  /** [Deseo ser contactado] / [Hablar con un asesor] después de dar los datos. */
  function elegir(boton) {
    marcar();
    if (datosCompletos(solicitud)) {
      // El mismo botón otra vez no repite el aviso.
      cerrarSolicitud(boton, { avisar: !(solicitud.tipo === boton && solicitud.estado !== 'incompleta') });
    } else if (boton === 'contacto') iniciarContacto('contacto');
    else {
      respuesta = 'asesor';
      contactoCambios.estado = 'interesado';
      asesor();
    }
  }

  function aceptarContacto(campo, valor) {
    const tipo = solicitud?.tipo === 'interesado' ? 'interesado' : 'contacto';
    sol = { crear: false, tipo, ...(sol || {}) };
    sol.campos = { ...(sol.campos || {}), [campo]: valor };
    chatCambios.pendiente = null;
    const sig = PASOS_CONTACTO[PASOS_CONTACTO.indexOf(campo) + 1];
    if (sig) return preguntarContacto(sig);
    terminarDatos(tipo);
  }

  // ── Cuestionario antiguo: preguntas ──
  function preguntar(pasoR, { proponer = true } = {}) {
    const a = actual();
    if (PREGUNTAS[pasoR]) {
      const p = PREGUNTAS[pasoR];
      if (p.tipo === 'lista') lista(p.texto, p.boton, p.seccion, p.opciones);
      else botones(p.texto, p.opciones);
      esperar();
      return;
    }
    const pasos = pasosDatos(a);
    const prefijo = `*Dato ${pasos.indexOf(pasoR) + 1} de ${pasos.length}* · `;
    const conocido = proponer ? datoConocido(pasoR, contacto) : null;
    if (conocido) {
      cambios.pendiente = { campo: pasoR, tipo: 'base', valor: conocido };
      botones(prefijo + DATOS[pasoR].confirmar(conocido), [BTN_SI, BTN_NO]);
    } else if (pasoR === 'empresa') {
      cambios.pendiente = null;
      botones(prefijo + DATOS.empresa.pregunta, [BTN_NA]);
    } else {
      cambios.pendiente = null;
      texto(prefijo + DATOS[pasoR].pregunta);
    }
    esperar();
  }

  function avanzar(desde) {
    const sig = siguiente(desde, actual());
    cambios.paso = sig;
    if (sig === 'fin') {
      cambios.pendiente = null;
      cambios.completado_en = new Date();
      contactoCambios.estado = 'interesado';
      const a = actual();
      // Quien pidió más información en D recibe antes la ficha y el PDF.
      pago(a, `¡Gracias por tu interés en ${MARCA}${primer() ? ', ' + primer() : ''}! 🙌 Recibimos tus datos.`, {
        conInfo: a.momento === 'info',
      });
      return;
    }
    if (sig === 'nombre') texto('¡Perfecto! Para continuar con tu proceso de inscripción, compártenos algunos datos. Solo toma un minuto. 👇');
    preguntar(sig);
  }

  // ── Entrada ──
  const t = entrada.clase === 'texto' ? String(entrada.texto || '') : '';
  const tk = k(t);
  const noLegible = entrada.clase !== 'texto' && entrada.clase !== 'boton' && entrada.clase !== 'lista' && entrada.clase !== 'boton_plantilla';
  const id = entrada.clase === 'boton' || entrada.clase === 'lista' ? String(entrada.id || '') : '';
  const esMenu = /^(m|s|f|e)_/.test(id);

  /**
   * Respuesta a una pregunta de datos (cuestionario antiguo o "Que me contacten").
   * est = { pend, setPend(p), aceptar(valor), repreguntar(opciones) }
   */
  function responderDato(campo, est) {
    const { pend } = est;
    const si = entrada.id === 'conf_si' || (t && RE_SI.test(tk));
    const no = entrada.id === 'conf_no' || (t && RE_NO.test(tk));
    if (pend && pend.tipo === 'base') {
      if (si) return est.aceptar(pend.valor);
      if (no) {
        est.setPend(null);
        if (campo === 'empresa') botones('Escribe el nombre de tu *empresa*:', [BTN_NA]);
        else texto(`Escribe tu ${ESCRIBE[campo]}:`);
        esperar();
        return;
      }
    }
    if (pend && pend.tipo === 'sugerencia') {
      if (si) return est.aceptar(pend.valor);
      if (no) return est.aceptar(pend.original);
    }
    if (campo === 'empresa' && (entrada.id === 'emp_na' || (t && RE_NO_APLICA.test(tk)))) return est.aceptar(null);

    if (!t.trim()) {
      texto(noLegible ? 'Por ahora solo puedo leer texto 🙂. Escribe tu respuesta, por favor.' : 'Escribe tu respuesta, por favor.');
      return est.repreguntar({ proponer: !!pend });
    }

    const res = VALIDAR[campo](t);
    if (!res.ok) {
      est.setPend(null);
      if (campo === 'empresa') botones(ERRORES[res.motivo], [BTN_NA]);
      else texto(ERRORES[res.motivo] || 'No entendí tu respuesta. Escríbela de nuevo, por favor.');
      esperar();
      return;
    }
    if (res.sugerencia) {
      est.setPend({ campo, tipo: 'sugerencia', valor: res.sugerencia, original: res.valor });
      botones(`¿Quisiste decir *${res.sugerencia}*?`, [
        { id: 'conf_si', title: 'Sí, corregir' },
        { id: 'conf_no', title: 'No, está bien así' },
      ]);
      esperar();
      return;
    }
    return est.aceptar(res.valor);
  }

  // ── Intención global ──
  // En un flujo (cuestionario, datos de contacto, seguimiento) la gente escribe frases
  // ("no quiero pagar en efectivo"): ahí solo cuenta un pedido de baja explícito. Fuera de un
  // flujo, la forma amplia ("no me interesa", "no quiero") solo en mensajes cortos.
  const legado = !!(r && r.paso !== 'inicio' && r.paso !== 'fin' && (PREGUNTAS[r.paso] || DATOS[r.paso]));
  const enDatos = PASOS_CONTACTO.includes(ch.paso);
  const enFlujo = legado || enDatos || campana?.tipo === 'seguimiento';
  const corto = tk && tk.split(' ').length <= 6;
  let intencion = null;
  if (entrada.clase === 'boton_plantilla') intencion = botonPlantilla(entrada);
  else if ((entrada.clase === 'boton' || entrada.clase === 'lista') && BTN[entrada.id]) intencion = entrada.id;
  else if (t && RE_ALTA.test(t) && contacto?.opt_out) intencion = 'alta';
  else if (t && (RE_BAJA_EXPLICITA.test(t) || (!enFlujo && corto && RE_BAJA.test(t)))) intencion = 'opt_out';

  // Número que no está en la base (y no se pudo registrar): se le atiende sin guardar nada.
  if (!contacto && intencion === 'opt_out') return fin();

  // Ya pidió no recibir mensajes.
  if (contacto?.opt_out && intencion !== 'alta') {
    if (intencion !== 'opt_out') {
      texto(`Estás excluido(a) de los envíos de ${MARCA}. Si deseas volver a recibir información, escribe *ALTA*.`);
    }
    return fin();
  }

  if (intencion === 'alta') {
    texto(`¡Listo! Volverás a recibir información de las capacitaciones de ${MARCA}. 🙌`);
    Object.assign(contactoCambios, { opt_out: 0, opt_out_en: null, estado: 'contactado' });
    return fin();
  }

  if (intencion === 'opt_out') {
    texto(
      `Entendido. No te volveremos a enviar mensajes de ${MARCA} por este medio. ` +
        'Si cambias de opinión, escribe *ALTA*. ¡Que tengas un excelente día!'
    );
    respuesta = 'opt_out';
    Object.assign(contactoCambios, { opt_out: 1, opt_out_en: new Date(), estado: 'opt_out' });
    if (r?.pendiente) cambios.pendiente = null;
    Object.assign(chatCambios, { paso: 'inicio', pendiente: null, solicitud_id: null });
    return fin();
  }

  // ── "Estoy interesado" / "Quiero ser contactado" (botones de una plantilla): piden los datos ──
  if (intencion === 'interesado' || intencion === 'contacto') {
    iniciarContacto(intencion);
    return fin();
  }

  // ── Dando sus datos ("Que me contacten" / "Estoy interesado") ──
  // Lo que escriba es el dato pedido; los botones del menú o de una plantilla lo sacan del flujo.
  if (enDatos && contacto && !esMenu && !intencion && entrada.clase !== 'boton_plantilla') {
    if (RE_VOLVER.test(tk)) {
      chatCambios.pendiente = null;
      menu(`Con gusto${saludo()}. Si quieres terminar tu solicitud, toca *Que me contacten*.`);
      return fin();
    }
    const campo = ch.paso;
    // Opción de un dato cerrado (país, sector), tocada o escrita. "Otro": se pide escribirlo.
    const op = (OPCIONES_DATO[campo] || []).find((o) => o.id === id || (tk && k(o.title) === tk));
    if (op) {
      if (op.valor) aceptarContacto(campo, op.valor);
      else {
        chatCambios.pendiente = null;
        texto(`Escribe tu ${ESCRIBE[campo]}:`);
        esperar();
      }
      return fin();
    }
    responderDato(campo, {
      pend: ch.pendiente && ch.pendiente.campo === campo ? ch.pendiente : null,
      setPend: (p) => {
        chatCambios.pendiente = p;
      },
      aceptar: (v) => aceptarContacto(campo, v),
      repreguntar: (o) => preguntarContacto(campo, o),
    });
    return fin();
  }

  // ── Botones del menú ──
  if (esMenu) {
    respuesta = 'mas_info';
    if (id === 'm_menu') {
      respuesta = 'texto';
      menu(`Con gusto${saludo()}.`);
    } else if (id === 'm_seminarios') verSeminarios();
    else if (id === 'm_contacto') iniciarContacto();
    else if (id === 'e_contacto') elegir('contacto');
    else if (id === 'e_asesor') elegir('asesor');
    else if (id === 'm_preguntas') listaPreguntas();
    else if (id === 's_todos') info(vigentes());
    else if (id.startsWith('s_')) infoDe(id.slice(2));
    else if (id.startsWith('f_')) frecuente(id, cursosPara(interesActual()));
    else menu(`Con gusto${saludo()}.`);
    if (respuesta === 'mas_info') contactoCambios.estado = contactoCambios.estado || 'interesado';
    return fin();
  }

  // ── Campaña de seguimiento (plantillas de Utilidad por segmento) ──
  // Cada botón responde con la información pedida (de la capacitación que eligió en la campaña
  // de origen) y lleva al pago o al asesor. Un texto sin acción clara sigue al chat normal.
  if (campana?.tipo === 'seguimiento') {
    // La que vio en el chat (si pasó por el menú) o la que eligió en la campaña de origen.
    const cursos = cursosPara(chatActual().interes || origen?.interes);
    const accion = accionSeguimiento(entrada);
    if (accion || entrada.clase !== 'texto') {
      const respuestaDe = { inscribirme: 'participar', cotizacion: 'participar', asesor: 'participar', duda: 'mas_info', info: 'mas_info' };
      respuesta = respuestaDe[accion] || 'texto';
      if (accion) contactoCambios.estado = 'interesado';
      paso('menu');
      switch (accion) {
        case 'inscribirme':
          pasosPago(cursos, `¡Perfecto${saludo()}! 🙌 Así te inscribes:`);
          registrarInscripcion(cursos);
          break;
        case 'cotizacion':
          cta(O.cotizacion(cursos, `Con gusto${saludo()}.`));
          registrarInscripcion(cursos);
          break;
        case 'asesor':
          asesor();
          break;
        case 'duda':
          cta(`Con gusto${saludo()}. Escríbele tu pregunta a un asesor de ${MARCA} aquí:`);
          break;
        case 'info':
          infoCursos(cursos, 'Toca *Inscribirme* para ver las formas de pago, o *Tengo una duda* para hablar con un asesor.', [
            { id: 'seg_inscribirme', title: 'Inscribirme' },
            { id: 'seg_duda', title: 'Tengo una duda' },
          ]);
          break;
        default:
          cta(`Gracias por escribirnos${saludo()}. Un asesor de ${MARCA} te responde por WhatsApp; escríbele aquí:`);
      }
      return fin();
    }
  }

  // ── "Quiero participar" / "Quiero inscribirme" y "Hablar con asesor" ──
  // Van directo a las formas de pago o al asesor (el cuestionario ya no se inicia). Quien estaba
  // a mitad del cuestionario sale de él (paso -> inicio) y conserva lo que ya respondió.
  if (intencion === 'participar' || intencion === 'pagar' || intencion === 'hablar') {
    respuesta = 'participar';
    contactoCambios.estado = 'interesado';
    if (intencion === 'hablar') {
      respuesta = 'asesor';
      if (datosCompletos(solicitud)) elegir('asesor');
      else asesor();
      return fin();
    }
    paso('menu');
    if (!r || r.paso !== 'fin') Object.assign(cambios, { paso: 'inicio', pendiente: null });
    if (r?.paso === 'fin') {
      pago(r, `¡Perfecto${saludo()}! 🙌`); // corporativo -> cotización
      registrarInscripcion(cursosPara(r.interes));
    } else {
      const cursos = cursosPara(interesActual());
      pasosPago(cursos, `¡Perfecto${saludo()}! 🙌 Así te inscribes:`);
      registrarInscripcion(cursos);
    }
    return fin();
  }

  // ── En medio del cuestionario antiguo ──
  // Solo registros que lo empezaron antes de nov. 2026.
  if (legado) {
    const pasoR = r.paso;
    if (intencion === 'mas_info') {
      infoCursos(O.cursosDe(r.interes));
      preguntar(pasoR);
      return fin();
    }

    // Preguntas de opción (A–D).
    if (PREGUNTAS[pasoR]) {
      const p = PREGUNTAS[pasoR];
      const porId = p.opciones.find((o) => o.id === entrada.id);
      const porNumero = /^[1-9]$/.test(tk) ? p.opciones[Number(tk) - 1] : null;
      const valor = porId?.valor || porNumero?.valor || (tk ? p.escrito(tk) : null);
      if (!valor) {
        texto(noLegible ? 'Por ahora solo puedo leer texto y botones 🙂. Elige una opción, por favor 👇' : 'Por favor elige una de las opciones 👇');
        preguntar(pasoR);
        return fin();
      }
      cambios[pasoR] = valor;
      if (pasoR === 'interes' && valor === 'info') infoCursos(O.cursosDe(null));
      avanzar(pasoR);
      return fin();
    }

    // Datos de inscripción.
    responderDato(pasoR, {
      pend: r.pendiente && r.pendiente.campo === pasoR ? r.pendiente : null,
      setPend: (p) => {
        cambios.pendiente = p;
      },
      aceptar: (v) => {
        cambios[pasoR] = v;
        cambios.pendiente = null;
        avanzar(pasoR);
      },
      repreguntar: (o) => preguntar(pasoR, o),
    });
    return fin();
  }

  // ── "Más información" (plantilla o botón): PDF de cada capacitación y opciones ──
  if (intencion === 'mas_info') {
    respuesta = 'mas_info';
    contactoCambios.estado = 'interesado';
    info(cursosPara(null));
    return fin();
  }

  // ── Campaña de una capacitación: la primera vez que escribe, su PDF y las opciones ──
  if (foco && !r && O.vigente(foco)) {
    respuesta = 'texto';
    info([foco]);
    return fin();
  }

  // ── Texto libre ──
  respuesta = 'texto';
  if (noLegible) {
    menu(`${hola()}Por ahora solo puedo leer texto y botones 🙂.`);
    return fin();
  }
  const quiere = intencionTexto(tk);
  const mencion = cursoEnTexto(tk);
  // Ya dio sus datos y falta que elija: puede escribirlo.
  if (ch.paso === 'eleccion' && datosCompletos(solicitud)) {
    if (quiere === 'contacto' || /contact/.test(tk)) elegir('contacto');
    else if (quiere === 'asesor') elegir('asesor');
    else if (!quiere && !mencion) {
      botones(`Elige una opción, por favor${saludo()} 👇`, ELEGIR);
      esperar();
    }
    if (acciones.length) return fin();
  }
  if (mencion && elegido(mencion)) chatCambios.interes = mencion;
  switch (quiere) {
    case 'menu':
      menu(inicio ? bienvenida() : `¡Hola${saludo()}! 👋`);
      break;
    case 'gracias':
      botones(`¡Con gusto${saludo()}! 🙌 Si necesitas algo más, aquí estamos.`, BOTONES_SEGUIR);
      paso('menu');
      marcar();
      break;
    case 'asesor':
      respuesta = 'asesor';
      contactoCambios.estado = 'interesado';
      asesor();
      break;
    case 'contacto':
      iniciarContacto();
      break;
    case 'inscribir': {
      respuesta = 'participar';
      contactoCambios.estado = 'interesado';
      paso('menu');
      marcar();
      const cursos = cursosPara(mencion || interesActual());
      pasosPago(cursos, `¡Perfecto${saludo()}! 🙌 Así te inscribes:`);
      registrarInscripcion(cursos);
      break;
    }
    case 'seminarios':
      if (mencion) infoDe(mencion);
      else verSeminarios();
      break;
    default:
      if (quiere && quiere.startsWith('f_')) frecuente(quiere, cursosPara(mencion || interesActual()));
      else if (mencion) infoDe(mencion);
      else if (inicio) menu(bienvenida());
      else menu(`No logré entender tu mensaje${saludo()} 🙂. Puedes elegir una opción o escribirle a un asesor.`);
  }
  return fin();
}

// ─── Inactividad (src/inactividad.js) ───────────────────────

const saludoDe = (nombre) => {
  const n = nombre ? N.tipoTitulo(String(nombre).split(' ')[0]) : '';
  return n ? `, ${n}` : '';
};

/** A los 10 min sin respuesta: el último mensaje otra vez, con "¿Sigues ahí?" al inicio. */
function recordatorio(reenviar, nombre) {
  const acc = (Array.isArray(leerJson(reenviar)) ? leerJson(reenviar) : []).filter((a) => a && a.tipo !== 'documento');
  if (!acc.length) return [];
  const pre = `¿Sigues ahí${saludoDe(nombre)}? 👋\n\n`;
  return acc.map((a, i) => {
    if (i) return a;
    if (a.tipo === 'texto') return { ...a, texto: pre + a.texto };
    return { ...a, cuerpo: pre + a.cuerpo };
  });
}

/** 10 min después del recordatorio sin respuesta: despedida (la charla vuelve al inicio). */
function despedidaInactividad(nombre) {
  return [
    {
      tipo: 'texto',
      texto:
        `Gracias por escribirnos${saludoDe(nombre)}. 👋 Damos por terminada esta conversación; ` +
        `cuando quieras retomarla, escríbenos *Hola*.\n\n${despedida()}`,
    },
  ];
}

module.exports = {
  decidir,
  respuestaFinal,
  botonPlantilla,
  accionSeguimiento,
  intencionTexto,
  clasificar,
  pasosDatos,
  recordatorio,
  despedidaInactividad,
  RE_BAJA,
  PREGUNTAS,
  PASOS_CONTACTO,
  datosCompletos,
};
