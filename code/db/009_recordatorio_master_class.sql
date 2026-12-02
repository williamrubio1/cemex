-- ============================================================
--  Migración 009 — campaña "Recordatorio Máster Class" (botón "Estoy interesado")
--  Ejecutar UNA sola vez en phpMyAdmin (pestaña SQL) sobre la base de CETEX (u154452028_cetex),
--  DESPUÉS de la 008 (tablas chats y solicitudes) y ANTES de redesplegar.
--
--  - solicitudes: país y sector laboral (la carrera va en `profesion`).
--  - solicitudes.tipo = botón que tocó: interesado | contacto | asesor | inscripcion.
--  - campaña nueva con la plantilla de Marketing cetex_recordatorio_master_class.
-- ============================================================

ALTER TABLE solicitudes
  ADD COLUMN pais   VARCHAR(80)  NULL AFTER ciudad,
  ADD COLUMN sector VARCHAR(120) NULL AFTER profesion;

INSERT INTO campanas (codigo, tipo, origen_campana_id, nombre, plantilla, idioma, variables,
                      seminario, fechas, horario, url_inscripcion, detalle, activa)
VALUES ('recordatorio-master-class-2026', 'invitacion', NULL,
        'Recordatorio Máster Class Régimen Sancionatorio 2026', 'cetex_recordatorio_master_class', 'es_CO', 'nombre',
        'Máster Class Nuevo Régimen Sancionatorio (Ley 2586 de 2026)', 'Dic 3', '5:00 a 9:00 p. m.',
        'https://wa.me/573142511033?text=Hola%2C%20recib%C3%AD%20el%20recordatorio%20de%20la%20M%C3%A1ster%20Class%20del%20Nuevo%20R%C3%A9gimen%20Sancionatorio%20y%20tengo%20una%20consulta.',
        NULL, 0)
ON DUPLICATE KEY UPDATE codigo = VALUES(codigo);

-- Comprobación
SHOW COLUMNS FROM solicitudes;
SELECT id, codigo, plantilla, activa FROM campanas ORDER BY id DESC LIMIT 1;
