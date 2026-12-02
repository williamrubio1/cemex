'use strict';

/**
 * Inactividad del chat. Cuando el último mensaje del bot pide elegir o responder, index.js deja
 * el chat con espera = 'recordar' y espera_hasta = ahora + INACTIVIDAD_MIN (def. 10 min):
 *
 *   recordar  -> se reenvía ese mensaje con "¿Sigues ahí?" y queda espera = 'despedir'
 *   despedir  -> despedida; la charla vuelve al inicio. Si dejó los datos a medias, la solicitud
 *                queda incompleta; si los dio y no eligió botón, queda nueva ("interesado").
 *                En los dos casos se avisa al asesor (src/avisos.js).
 *
 * Si la persona escribe, index.js apaga el temporizador. El estado está en la tabla `chats`,
 * así que sigue después de un reinicio. Para no enviar dos veces (varios procesos o una
 * respuesta justo a tiempo), cada chat se toma con un UPDATE condicional (espera -> recordando /
 * despidiendo) y el paso siguiente solo se guarda si nadie lo cambió entretanto.
 *
 *   INACTIVIDAD_MIN=0 desactiva los recordatorios.
 */

const db = require('./db');
const { recordatorio, despedidaInactividad, datosCompletos } = require('./conversacion');
const avisos = require('./avisos');

const MIN = Number(process.env.INACTIVIDAD_MIN ?? 10);
const ACTIVA = Number.isFinite(MIN) && MIN > 0;
const ESPERA_MS = (ACTIVA ? MIN : 10) * 60 * 1000;
const REVISION_MS = Math.min(60 * 1000, ESPERA_MS);

const q = async (sql, p = []) => (await db.pool.query(sql, p))[0];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const EN_CURSO = { recordar: 'recordando', despedir: 'despidiendo' };

let corriendo = false;

/** Arranca la revisión periódica (una vez por proceso). `enviarAccion(celular, accion)` viene de index.js. */
function iniciar({ enviarAccion }) {
  if (corriendo) return;
  if (!ACTIVA) {
    console.log('[inactividad] desactivada (INACTIVIDAD_MIN=0)');
    return;
  }
  corriendo = true;
  console.log(`[inactividad] activa: recordatorio a los ${MIN} min y despedida ${MIN} min después`);
  let avisoSinTabla = false;
  (async () => {
    await sleep(5000); // dejar que arranque el servidor
    for (;;) {
      try {
        await revisar(enviarAccion);
      } catch (err) {
        if (err.code === 'ER_NO_SUCH_TABLE') {
          if (!avisoSinTabla) console.warn('[inactividad] falta la tabla chats (migración db/008_chat.sql)');
          avisoSinTabla = true;
        } else console.error('[inactividad] error:', err.message);
      }
      await sleep(REVISION_MS);
    }
  })();
}

async function revisar(enviarAccion) {
  // Recordatorios que quedaron a medias (el proceso se cayó mientras enviaba): se descartan.
  await q(`UPDATE chats SET espera = NULL, espera_hasta = NULL WHERE espera IN ('recordando','despidiendo') AND espera_hasta < UTC_TIMESTAMP()`);
  // Fuera de la ventana de 24 h de WhatsApp ya no se puede escribir: se apagan.
  await q(
    `UPDATE chats SET espera = NULL, espera_hasta = NULL
     WHERE espera IN ('recordar','despedir') AND (ultimo_in IS NULL OR ultimo_in <= UTC_TIMESTAMP() - INTERVAL 23 HOUR)`
  );
  const vencidos = await q(
    `SELECT contacto_id, espera FROM chats
     WHERE espera IN ('recordar','despedir') AND espera_hasta <= UTC_TIMESTAMP()
     ORDER BY espera_hasta LIMIT 50`
  );
  for (const v of vencidos) {
    try {
      await atender(v.contacto_id, v.espera, enviarAccion);
    } catch (err) {
      console.error(`[inactividad] chat ${v.contacto_id}:`, err.message);
      await q(`UPDATE chats SET espera = NULL, espera_hasta = NULL WHERE contacto_id = ? AND espera = ?`, [v.contacto_id, EN_CURSO[v.espera]]);
    }
  }
}

/** Guarda el paso siguiente solo si el chat sigue tomado por este envío (nadie escribió entretanto). */
async function terminar(contactoId, enCurso, campos) {
  const cols = Object.keys(campos);
  const vals = cols.map((c) => (c === 'pendiente' || c === 'reenviar' ? (campos[c] == null ? null : JSON.stringify(campos[c])) : campos[c]));
  const r = await q(`UPDATE chats SET ${cols.map((c) => `\`${c}\` = ?`).join(', ')} WHERE contacto_id = ? AND espera = ?`, [
    ...vals,
    contactoId,
    enCurso,
  ]);
  return r.affectedRows === 1;
}

async function atender(contactoId, espera, enviarAccion) {
  const enCurso = EN_CURSO[espera];
  const tomado = await q(
    `UPDATE chats SET espera = ?, espera_hasta = UTC_TIMESTAMP() + INTERVAL 5 MINUTE
     WHERE contacto_id = ? AND espera = ? AND espera_hasta <= UTC_TIMESTAMP()`,
    [enCurso, contactoId, espera]
  );
  if (tomado.affectedRows !== 1) return; // la persona escribió u otro proceso lo tomó

  const [chat, contacto] = await Promise.all([db.getChat(contactoId), db.getContacto(contactoId)]);
  if (!chat || !contacto || contacto.opt_out) {
    await terminar(contactoId, enCurso, { espera: null, espera_hasta: null });
    return;
  }
  const solicitud = chat.solicitud_id ? await db.getSolicitud(chat.solicitud_id) : null;
  const nombre = solicitud?.nombre || contacto.primer_nombre || contacto.nombre || '';

  if (espera === 'recordar') {
    const acciones = recordatorio(chat.reenviar, nombre);
    if (!acciones.length) {
      await terminar(contactoId, enCurso, { espera: null, espera_hasta: null });
      return;
    }
    for (const a of acciones) await enviarAccion(contacto.celular, a);
    await terminar(contactoId, enCurso, { espera: 'despedir', espera_hasta: new Date(Date.now() + ESPERA_MS), ultimo_out: new Date() });
    console.log(`[inactividad] ${contacto.celular} recordatorio enviado`);
    return;
  }

  for (const a of despedidaInactividad(nombre)) await enviarAccion(contacto.celular, a);
  const cerrado = await terminar(contactoId, enCurso, {
    espera: null,
    espera_hasta: null,
    paso: 'inicio',
    pendiente: null,
    solicitud_id: null,
    reenviar: null,
    ultimo_out: new Date(),
  });
  console.log(`[inactividad] ${contacto.celular} despedida enviada`);
  // Dejó sus datos a medias (incompleta) o completos pero sin elegir botón (interesado): se avisa al asesor.
  if (cerrado && solicitud && ['contacto', 'interesado'].includes(solicitud.tipo) && solicitud.estado === 'incompleta') {
    const completos = datosCompletos(solicitud);
    if (completos) await db.actualizarSolicitud(solicitud.id, {}, 'nueva');
    await avisos
      .avisarAsesor(solicitud.id, completos ? 'interesado' : 'incompleta')
      .catch((err) => console.error('[inactividad] aviso:', err.message));
  }
}

module.exports = { iniciar, ESPERA_MS, ACTIVA, revisar, atender };
