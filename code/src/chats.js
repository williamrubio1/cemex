'use strict';

/**
 * Consultas de la vista interna /chat (datos personales -> solo por endpoints con sesión):
 *   solicitudes      qué botón tocó cada persona, sus datos y el estado del aviso al asesor
 *   conversaciones   chats recientes: en qué paso van y si esperan respuesta
 *   transcripcion    mensajes de un contacto (tabla `mensajes`, sin acuses de estado)
 */

const db = require('./db');
const O = require('./oferta');
const { enlaceCliente } = require('./avisos');

const q = async (sql, p = []) => (await db.pool.query(sql, p))[0];

const entero = (v, def, max) => {
  const n = parseInt(v, 10);
  if (!Number.isFinite(n) || n < 1) return def;
  return Math.min(n, max);
};
const buscar = (s) => `%${String(s).trim().slice(0, 100)}%`;
const leer = (v) => {
  if (v == null || typeof v === 'object') return v;
  try {
    return JSON.parse(v);
  } catch {
    return null;
  }
};

// ─── Solicitudes ────────────────────────────────────────────

async function solicitudes(f = {}) {
  const dias = entero(f.dias, 30, 365);
  const where = [`s.creada_en >= UTC_TIMESTAMP() - INTERVAL ${dias} DAY`];
  const params = [];
  if (['incompleta', 'nueva', 'atendida'].includes(f.estado)) {
    where.push('s.estado = ?');
    params.push(f.estado);
  } else if (f.estado === 'pendientes') where.push("s.estado IN ('nueva','incompleta')");
  if (['interesado', 'contacto', 'asesor', 'inscripcion'].includes(f.tipo)) {
    where.push('s.tipo = ?');
    params.push(f.tipo);
  }
  if (f.q) {
    where.push('(s.nombre LIKE ? OR s.celular LIKE ? OR s.correo LIKE ? OR k.nombre LIKE ?)');
    params.push(...Array(4).fill(buscar(f.q)));
  }
  const filas = await q(
    `SELECT s.id, s.tipo, s.estado, s.celular, s.nombre, s.correo, s.ciudad, s.pais, s.profesion, s.sector, s.interes,
            s.aviso_estado, s.aviso_error, s.aviso_en, s.asesor_clic_en, s.creada_en, s.completada_en,
            s.atendida_en, s.atendida_por, s.contacto_id, k.nombre AS nombre_base, k.hoja_origen, c.nombre AS campana
     FROM solicitudes s
     JOIN contactos k ON k.id = s.contacto_id
     LEFT JOIN campanas c ON c.id = s.campana_id
     WHERE ${where.join(' AND ')}
     ORDER BY s.id DESC LIMIT 300`,
    params
  );
  const [conteo] = await q(
    `SELECT SUM(estado = 'nueva') AS nuevas, SUM(estado = 'incompleta') AS incompletas, SUM(estado = 'atendida') AS atendidas
     FROM solicitudes WHERE creada_en >= UTC_TIMESTAMP() - INTERVAL ${dias} DAY`
  );
  return {
    conteo: { nuevas: Number(conteo?.nuevas || 0), incompletas: Number(conteo?.incompletas || 0), atendidas: Number(conteo?.atendidas || 0) },
    filas: filas.map((s) => ({
      ...s,
      seminario: O.CURSOS[s.interes]?.corto || null,
      whatsapp: enlaceCliente(s),
      tel: `+${String(s.celular || '').replace(/\D/g, '')}`,
    })),
  };
}

/** Marca (o desmarca) una solicitud como atendida. */
async function marcarAtendida(id, atendida, usuario) {
  if (atendida) {
    await q(`UPDATE solicitudes SET estado = 'atendida', atendida_en = UTC_TIMESTAMP(), atendida_por = ? WHERE id = ?`, [
      String(usuario || '').slice(0, 60) || null,
      id,
    ]);
  } else {
    await q(
      `UPDATE solicitudes SET estado = IF(completada_en IS NULL, 'incompleta', 'nueva'), atendida_en = NULL, atendida_por = NULL
       WHERE id = ? AND estado = 'atendida'`,
      [id]
    );
  }
  const [s] = await q('SELECT id, estado, atendida_en, atendida_por FROM solicitudes WHERE id = ?', [id]);
  return s || null;
}

// ─── Conversaciones ─────────────────────────────────────────

/** Resumen de un mensaje guardado en `mensajes` para mostrarlo como burbuja. */
function resumir(m) {
  const c = leer(m.contenido) || {};
  const base = { id: m.id, dir: m.direccion, fecha: m.created_at };
  if (m.direccion === 'in') {
    if (c.type === 'text') return { ...base, texto: c.text?.body || '' };
    if (c.type === 'button') return { ...base, texto: c.button?.text || '', boton: true };
    if (c.type === 'interactive') {
      const i = c.interactive || {};
      return { ...base, texto: i.button_reply?.title || i.list_reply?.title || '(respuesta)', boton: true };
    }
    return { ...base, texto: `(${c.type || m.tipo})` };
  }
  if (m.tipo === 'text') return { ...base, texto: c.body || '' };
  if (m.tipo === 'document') return { ...base, texto: `📎 ${c.filename || 'Documento'}${c.caption ? '\n' + c.caption : ''}` };
  if (m.tipo === 'template') return { ...base, texto: `Plantilla de campaña: ${c.name || ''}`, plantilla: true };
  if (m.tipo === 'interactive') {
    const a = c.action || {};
    const opciones = a.buttons
      ? a.buttons.map((b) => b.reply?.title)
      : a.sections
        ? a.sections.flatMap((s) => (s.rows || []).map((r) => r.title))
        : a.parameters
          ? [`🔗 ${a.parameters.display_text}`]
          : [];
    return { ...base, texto: c.body?.text || '', opciones: opciones.filter(Boolean) };
  }
  return { ...base, texto: `(${m.tipo})` };
}

async function conversaciones(f = {}) {
  const dias = entero(f.dias, 7, 90);
  const where = [`ch.ultimo_in >= UTC_TIMESTAMP() - INTERVAL ${dias} DAY`];
  const params = [];
  if (f.q) {
    where.push('(k.nombre LIKE ? OR k.celular LIKE ?)');
    params.push(buscar(f.q), buscar(f.q));
  }
  if (f.estado === 'esperando') where.push("ch.espera IN ('recordar','recordando')");
  else if (f.estado === 'recordados') where.push("ch.espera IN ('despedir','despidiendo')");
  else if (f.estado === 'datos') where.push("ch.paso IN ('nombre','correo','pais','profesion','sector','eleccion')");
  const filas = await q(
    `SELECT ch.contacto_id, ch.paso, ch.interes, ch.espera, ch.espera_hasta, ch.ultimo_in, ch.ultimo_out, ch.solicitud_id,
            k.nombre, k.celular, k.hoja_origen, k.opt_out, c.nombre AS campana
     FROM chats ch
     JOIN contactos k ON k.id = ch.contacto_id
     LEFT JOIN campanas c ON c.id = ch.campana_id
     WHERE ${where.join(' AND ')}
     ORDER BY ch.ultimo_in DESC LIMIT 200`,
    params
  );
  // Último mensaje que escribió cada persona.
  const celulares = [...new Set(filas.map((x) => x.celular))];
  const ultimos = new Map();
  if (celulares.length) {
    const ms = await q(
      `SELECT m.id, m.celular, m.direccion, m.tipo, m.contenido, m.created_at FROM mensajes m
       JOIN (SELECT celular, MAX(id) AS id FROM mensajes WHERE direccion = 'in' AND celular IN (?) GROUP BY celular) x ON x.id = m.id`,
      [celulares]
    );
    for (const m of ms) ultimos.set(m.celular, resumir(m).texto);
  }
  return {
    filas: filas.map((x) => ({ ...x, seminario: O.CURSOS[x.interes]?.corto || null, ultimo: ultimos.get(x.celular) || '' })),
  };
}

async function transcripcion(contactoId) {
  const [k] = await q('SELECT id, nombre, celular, hoja_origen, opt_out FROM contactos WHERE id = ? LIMIT 1', [contactoId]);
  if (!k) return null;
  const filas = await q(
    `SELECT id, direccion, tipo, contenido, created_at FROM mensajes
     WHERE celular = ? AND tipo <> 'status' ORDER BY id DESC LIMIT 300`,
    [k.celular]
  );
  return { contacto: k, mensajes: filas.reverse().map(resumir) };
}

module.exports = { solicitudes, marcarAtendida, conversaciones, transcripcion, resumir };
