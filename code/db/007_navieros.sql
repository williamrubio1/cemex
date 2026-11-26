-- ============================================================
--  Migración 007 — campaña "Navieros: Máster Class Régimen Sancionatorio"
--  Ejecutar UNA sola vez en phpMyAdmin (pestaña SQL) sobre la base de CETEX (u154452028_cetex).
--  Solo inserta una campaña (no cambia tablas).
--
--  Plantilla de Marketing cetex_info_regimen_sancionatorio (Spanish (COL) = es_CO):
--    encabezado con imagen (public/docs/encabezados/cetex_info_regimen_sancionatorio.jpeg),
--    variable {{nombre}}, botón de URL "Hablar con un asesor" y respuesta rápida
--    "No deseo recibir mensajes".
--  El bot solo habla de la Máster Class en esta campaña (src/oferta.js, CURSO_DE_PLANTILLA)
--  y no muestra precio: lo que la persona escriba va al WhatsApp del asesor (314 251 1033).
--  activa = 0: no atiende a números desconocidos (eso sigue en capacitaciones-2026).
-- ============================================================

INSERT INTO campanas (codigo, tipo, origen_campana_id, nombre, plantilla, idioma, variables,
                      seminario, fechas, horario, url_inscripcion, detalle, activa)
VALUES ('navieros-regimen-sancionatorio-2026', 'invitacion', NULL,
        'Navieros - Máster Class Régimen Sancionatorio 2026', 'cetex_info_regimen_sancionatorio', 'es_CO', 'nombre',
        'Máster Class Nuevo Régimen Sancionatorio (Ley 2586 de 2026)', 'Dic 3', '5:00 a 9:00 p. m.',
        'https://wa.me/573142511033?text=Hola%2C%20recib%C3%AD%20la%20informaci%C3%B3n%20de%20la%20M%C3%A1ster%20Class%20del%20Nuevo%20R%C3%A9gimen%20Sancionatorio%20y%20tengo%20una%20consulta.',
        NULL, 0)
ON DUPLICATE KEY UPDATE codigo = VALUES(codigo);

-- Comprobación
SELECT id, codigo, tipo, plantilla, idioma, variables, activa FROM campanas ORDER BY id;
