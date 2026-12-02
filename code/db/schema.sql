-- ============================================================
--  Campañas de WhatsApp CETEX — Esquema de base de datos
--  MySQL 8 / MariaDB 10.5+  ·  InnoDB  ·  utf8mb4
--  Base nueva en Hostinger (no comparte datos con otros proyectos).
--  Los DATETIME se guardan en UTC (la aplicación convierte).
--  Ejecutar en hPanel -> phpMyAdmin (pestaña SQL) o con `npm run db:init`.
--
--  Es ADITIVO e idempotente: usa CREATE TABLE IF NOT EXISTS, no borra nada.
-- ============================================================

-- ---------- Contactos (importados del Excel de CETEX) ----------
CREATE TABLE IF NOT EXISTS contactos (
  id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  celular             VARCHAR(20)  NOT NULL,                 -- E.164: +573XXXXXXXXX
  nombre              VARCHAR(160) NULL,                     -- nombre completo tal como viene
  primer_nombre       VARCHAR(60)  NULL,                     -- para el saludo de la plantilla
  empresa             VARCHAR(200) NULL,
  ciudad              VARCHAR(60)  NULL,                     -- deducida de la hoja / indicativo del fijo
  correo              VARCHAR(255) NULL,
  hoja_origen         VARCHAR(255) NULL,                     -- hoja(s) del Excel, separadas por "; "
  seminarios_previos  TEXT         NULL,                     -- seminarios a los que asistió, "; "
  -- no_contactado | contactado | interesado | opt_out | sin_whatsapp
  estado              VARCHAR(30)  NOT NULL DEFAULT 'no_contactado',
  opt_out             TINYINT(1)   NOT NULL DEFAULT 0,       -- 1 = no desea recibir mensajes (todas las campañas)
  opt_out_en          DATETIME     NULL,
  ultima_interaccion  DATETIME     NULL,
  created_at          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_contactos_celular (celular),
  KEY idx_contactos_estado (estado),
  KEY idx_contactos_optout (opt_out),
  KEY idx_contactos_ciudad (ciudad)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------- Campañas (una por seminario / plantilla) ----------
CREATE TABLE IF NOT EXISTS campanas (
  id               INT UNSIGNED NOT NULL AUTO_INCREMENT,
  codigo           VARCHAR(60)  NOT NULL,                    -- ej. cierre-2026
  tipo             VARCHAR(20)  NOT NULL DEFAULT 'invitacion', -- invitacion | seguimiento
  origen_campana_id INT UNSIGNED NULL,                       -- seguimiento: campaña cuyos registros se siguen
  nombre           VARCHAR(200) NOT NULL,
  plantilla        VARCHAR(120) NOT NULL,                    -- nombre de la plantilla aprobada en Meta
  idioma           VARCHAR(10)  NOT NULL DEFAULT 'es_CO',
  variables        VARCHAR(255) NULL,                        -- variables de la plantilla, ej. "nombre,capacitacion"
  seminario        VARCHAR(255) NULL,
  fechas           VARCHAR(120) NULL,
  horario          VARCHAR(60)  NULL,
  url_inscripcion  VARCHAR(500) NOT NULL,                    -- a dónde lleva "Quiero participar"
  detalle          TEXT         NULL,                        -- texto de "Más información"
  activa           TINYINT(1)   NOT NULL DEFAULT 1,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_campanas_codigo (codigo)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------- Envíos: un registro por contacto y campaña ----------
CREATE TABLE IF NOT EXISTS envios (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  campana_id     INT UNSIGNED    NOT NULL,
  contacto_id    BIGINT UNSIGNED NOT NULL,
  celular        VARCHAR(20)     NOT NULL,
  token          VARCHAR(16)     NOT NULL,                   -- para el enlace /r/<token> (medir clics)
  wa_message_id  VARCHAR(128)    NULL,                       -- id de la plantilla enviada
  -- enviado | entregado | leido | fallido
  estado_envio   VARCHAR(20)     NOT NULL DEFAULT 'enviado',
  intentos       INT             NOT NULL DEFAULT 1,
  enviado_en     DATETIME        NULL,
  entregado_en   DATETIME        NULL,
  leido_en       DATETIME        NULL,
  fallido_en     DATETIME        NULL,
  error_code     INT             NULL,
  error_texto    VARCHAR(255)    NULL,
  -- participar | mas_info | opt_out | texto   (último botón tocado / tipo de respuesta)
  respuesta      VARCHAR(20)     NULL,
  respondido_en  DATETIME        NULL,                       -- primera respuesta
  clic_en        DATETIME        NULL,                       -- primer clic en "Quiero participar" (vía /r/)
  PRIMARY KEY (id),
  UNIQUE KEY uq_envios_campana_contacto (campana_id, contacto_id),
  UNIQUE KEY uq_envios_token (token),
  KEY idx_envios_waid (wa_message_id),
  KEY idx_envios_celular (celular),
  KEY idx_envios_respuesta (respuesta),
  CONSTRAINT fk_envios_campana  FOREIGN KEY (campana_id)  REFERENCES campanas (id),
  CONSTRAINT fk_envios_contacto FOREIGN KEY (contacto_id) REFERENCES contactos (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------- Mensajes (log / auditoría de todo lo que entra y sale) ----------
CREATE TABLE IF NOT EXISTS mensajes (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  celular        VARCHAR(20)  NULL,
  direccion      ENUM('in','out') NOT NULL,
  tipo           VARCHAR(20)  NOT NULL,        -- template | text | interactive | button | status
  contenido      JSON         NULL,
  wa_message_id  VARCHAR(128) NULL,
  created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_mensajes_celular (celular),
  KEY idx_mensajes_waid    (wa_message_id),
  KEY idx_mensajes_dir_fecha (direccion, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------- Idempotencia: no procesar dos veces el mismo evento entrante ----------
CREATE TABLE IF NOT EXISTS eventos_procesados (
  wa_message_id  VARCHAR(128) NOT NULL,
  procesado_en   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (wa_message_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------- Usuarios de la vista interna (login) ----------
CREATE TABLE IF NOT EXISTS usuarios (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  usuario    VARCHAR(60)  NOT NULL,
  hash       VARCHAR(255) NOT NULL,
  creado_en  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_usuarios_usuario (usuario)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------- Lotes: cada envío masivo lanzado desde /envios ----------
CREATE TABLE IF NOT EXISTS lotes (
  id             INT UNSIGNED NOT NULL AUTO_INCREMENT,
  campana_id     INT UNSIGNED NOT NULL,
  nombre         VARCHAR(200) NULL,
  filtros        JSON         NULL,
  total          INT          NOT NULL DEFAULT 0,
  enviados       INT          NOT NULL DEFAULT 0,
  fallidos       INT          NOT NULL DEFAULT 0,
  omitidos       INT          NOT NULL DEFAULT 0,
  -- en_curso | esperando_cupo | pausado | completado | cancelado
  estado         VARCHAR(20)  NOT NULL DEFAULT 'en_curso',
  motivo         VARCHAR(255) NULL,
  tope_diario    INT          NULL,
  mps            DECIMAL(4,1) NOT NULL DEFAULT 5.0,
  creado_por     VARCHAR(60)  NULL,
  creado_en      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  finalizado_en  DATETIME     NULL,
  worker         VARCHAR(80)  NULL,
  lease_hasta    DATETIME     NULL,
  PRIMARY KEY (id),
  KEY idx_lotes_estado (estado),
  CONSTRAINT fk_lotes_campana FOREIGN KEY (campana_id) REFERENCES campanas (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------- Contactos de cada lote (lista fija; permite continuar tras un reinicio) ----------
CREATE TABLE IF NOT EXISTS lote_contactos (
  lote_id       INT UNSIGNED    NOT NULL,
  contacto_id   BIGINT UNSIGNED NOT NULL,
  orden         INT             NOT NULL,
  -- pendiente | enviando | enviado | fallido | omitido
  estado        VARCHAR(12)     NOT NULL DEFAULT 'pendiente',
  error_texto   VARCHAR(255)    NULL,
  procesado_en  DATETIME        NULL,
  PRIMARY KEY (lote_id, contacto_id),
  KEY idx_lc_pendientes (lote_id, estado, orden),
  KEY idx_lc_contacto (contacto_id),
  CONSTRAINT fk_lc_lote     FOREIGN KEY (lote_id)     REFERENCES lotes (id),
  CONSTRAINT fk_lc_contacto FOREIGN KEY (contacto_id) REFERENCES contactos (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------- Registros: respuestas del cuestionario del chat por contacto y campaña ----------
CREATE TABLE IF NOT EXISTS registros (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  contacto_id    BIGINT UNSIGNED NOT NULL,
  campana_id     INT UNSIGNED    NOT NULL,
  -- inicio | interes | modalidad | situacion | momento | nombre | correo | ciudad | empresa | cargo | fin
  paso           VARCHAR(20)  NOT NULL DEFAULT 'inicio',
  interes        VARCHAR(20)  NULL,      -- A: cierre | sagrilaft | ambas | info
  modalidad      VARCHAR(20)  NULL,      -- B: individual | empresa | varias
  situacion      VARCHAR(20)  NULL,      -- C: si | no | independiente
  momento        VARCHAR(20)  NULL,      -- D: ahora | info | empresa
  nombre         VARCHAR(160) NULL,
  correo         VARCHAR(255) NULL,
  ciudad         VARCHAR(80)  NULL,
  empresa        VARCHAR(200) NULL,
  cargo          VARCHAR(120) NULL,
  pendiente      JSON         NULL,      -- dato propuesto que espera confirmación
  clasificacion  VARCHAR(20)  NOT NULL DEFAULT 'potencial',   -- caliente | interesado | potencial
  corporativo    TINYINT(1)   NOT NULL DEFAULT 0,
  iniciado_en    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completado_en  DATETIME     NULL,
  actualizado_en DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_registros_contacto_campana (contacto_id, campana_id),
  KEY idx_registros_campana_clasif (campana_id, clasificacion),
  KEY idx_registros_paso (paso),
  CONSTRAINT fk_registros_contacto FOREIGN KEY (contacto_id) REFERENCES contactos (id),
  CONSTRAINT fk_registros_campana  FOREIGN KEY (campana_id)  REFERENCES campanas (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------- Primera campaña ----------
INSERT INTO campanas (codigo, nombre, plantilla, idioma, seminario, fechas, horario, url_inscripcion, detalle)
VALUES (
  'cierre-2026',
  'Taller Cierre contable y fiscal 2026',
  'cetex_seminario_cierre_2026',
  'es_CO',
  'Taller Cierre contable y fiscal con IA y sin IA bajo NIIF para Pymes 2026 – Decreto 701',
  'Noviembre 23, 25 y 26',
  '5:00 p. m. a 9:00 p. m.',
  'https://wa.me/573142511033?text=Quiero%20participar%20en%20el%20Taller%20de%20Cierre%20Contable%20y%20Fiscal%202026',
  NULL
)
ON DUPLICATE KEY UPDATE codigo = codigo;

-- ---------- Campaña de las dos capacitaciones (plantilla con cuestionario) ----------
INSERT INTO campanas (codigo, nombre, plantilla, idioma, seminario, fechas, horario, url_inscripcion, detalle)
VALUES (
  'capacitaciones-2026',
  'Capacitaciones CETEX noviembre y diciembre 2026',
  'cetex_capacitaciones_2026',
  'es_CO',
  'Cierre Contable y Fiscal con IA y sin IA / Taller SAGRILAFT y PTEE',
  'Nov 23, 25 y 26 / Dic 5 y 12',
  NULL,
  'https://wa.me/573142511033?text=Hola%2C%20quiero%20inscribirme%20en%20las%20capacitaciones%20de%20CETEX',
  NULL
)
ON DUPLICATE KEY UPDATE codigo = codigo;

-- ---------- Campañas de seguimiento (plantillas de Utilidad por segmento) ----------
SET @origen := (SELECT id FROM campanas WHERE codigo = 'capacitaciones-2026');

INSERT INTO campanas (codigo, tipo, origen_campana_id, nombre, plantilla, idioma, variables,
                      seminario, fechas, horario, url_inscripcion, detalle, activa)
VALUES ('seguimiento-corporativos-2026', 'seguimiento', @origen,
        'Seguimiento corporativos - capacitaciones 2026', 'cetex_solicitud_corporativa', 'es_CO', 'nombre,capacitacion',
        'Cierre Contable y Fiscal con IA y sin IA / Taller SAGRILAFT y PTEE', 'Nov 23, 25 y 26 / Dic 5 y 12', NULL,
        'https://wa.me/573142511033?text=Hola%2C%20quiero%20una%20cotizaci%C3%B3n%20empresarial%20para%20las%20capacitaciones%20de%20CETEX',
        NULL, 0),
       ('seguimiento-calientes-2026', 'seguimiento', @origen,
        'Seguimiento calientes - capacitaciones 2026', 'cetex_solicitud_inscripcion', 'es_CO', 'nombre,capacitacion',
        'Cierre Contable y Fiscal con IA y sin IA / Taller SAGRILAFT y PTEE', 'Nov 23, 25 y 26 / Dic 5 y 12', NULL,
        'https://wa.me/573142511033?text=Hola%2C%20quiero%20completar%20mi%20inscripci%C3%B3n%20a%20las%20capacitaciones%20de%20CETEX',
        NULL, 0),
       ('seguimiento-interesados-2026', 'seguimiento', @origen,
        'Seguimiento interesados - capacitaciones 2026', 'cetex_informacion_solicitada', 'es_CO', 'nombre,capacitacion',
        'Cierre Contable y Fiscal con IA y sin IA / Taller SAGRILAFT y PTEE', 'Nov 23, 25 y 26 / Dic 5 y 12', NULL,
        'https://wa.me/573142511033?text=Hola%2C%20quiero%20informaci%C3%B3n%20para%20inscribirme%20en%20las%20capacitaciones%20de%20CETEX',
        NULL, 0)
ON DUPLICATE KEY UPDATE codigo = VALUES(codigo);

-- ---------- Recordatorio a interesados (migración 005) ----------
SET @origen := (SELECT id FROM campanas WHERE codigo = 'capacitaciones-2026');

INSERT INTO campanas (codigo, tipo, origen_campana_id, nombre, plantilla, idioma, variables,
                      seminario, fechas, horario, url_inscripcion, detalle, activa)
VALUES ('recordatorio-interesados-2026', 'seguimiento', @origen,
        'Recordatorio interesados - seminarios diciembre 2026', 'cetex_recordatorio_interes', 'es_CO', 'nombre',
        'Máster Class Régimen Sancionatorio / Taller SAGRILAFT y PTEE', 'Dic 3 / Dic 5 y 12', NULL,
        'https://wa.me/573142511033?text=Hola%2C%20recib%C3%AD%20el%20recordatorio%20de%20los%20seminarios%20de%20diciembre%20de%20CETEX%20y%20tengo%20una%20consulta.',
        NULL, 0)
ON DUPLICATE KEY UPDATE codigo = VALUES(codigo);

-- Migración 006: el recordatorio va a toda la base que recibió la invitación (no exige registro)
UPDATE campanas SET tipo = 'invitacion', origen_campana_id = NULL, nombre = 'Recordatorio seminarios diciembre 2026'
 WHERE codigo = 'recordatorio-interesados-2026';

-- ---------- Navieros: Máster Class Régimen Sancionatorio (migración 007) ----------
INSERT INTO campanas (codigo, tipo, origen_campana_id, nombre, plantilla, idioma, variables,
                      seminario, fechas, horario, url_inscripcion, detalle, activa)
VALUES ('navieros-regimen-sancionatorio-2026', 'invitacion', NULL,
        'Navieros - Máster Class Régimen Sancionatorio 2026', 'cetex_info_regimen_sancionatorio', 'es_CO', 'nombre',
        'Máster Class Nuevo Régimen Sancionatorio (Ley 2586 de 2026)', 'Dic 3', '5:00 a 9:00 p. m.',
        'https://wa.me/573142511033?text=Hola%2C%20recib%C3%AD%20la%20informaci%C3%B3n%20de%20la%20M%C3%A1ster%20Class%20del%20Nuevo%20R%C3%A9gimen%20Sancionatorio%20y%20tengo%20una%20consulta.',
        NULL, 0)
ON DUPLICATE KEY UPDATE codigo = VALUES(codigo);

-- ---------- Chat con menú, solicitudes de contacto y avisos al asesor (migración 008) ----------
CREATE TABLE IF NOT EXISTS chats (
  contacto_id     BIGINT UNSIGNED NOT NULL,
  campana_id      INT UNSIGNED    NULL,                  -- campaña de la última respuesta (si hay)
  paso            VARCHAR(20)     NOT NULL DEFAULT 'inicio', -- inicio | menu | nombre | correo | ciudad | profesion
  pendiente       JSON            NULL,                  -- dato propuesto que espera confirmación
  interes         VARCHAR(20)     NULL,                  -- último seminario que vio
  solicitud_id    BIGINT UNSIGNED NULL,                  -- solicitud de contacto en curso
  reenviar        JSON            NULL,                  -- último mensaje con opciones (recordatorio)
  espera          VARCHAR(12)     NULL,                  -- recordar | despedir | NULL
  espera_hasta    DATETIME        NULL,                  -- UTC
  ultimo_in       DATETIME        NULL,
  ultimo_out      DATETIME        NULL,
  actualizado_en  DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (contacto_id),
  KEY idx_chats_espera (espera, espera_hasta),
  KEY idx_chats_ultimo_in (ultimo_in),
  CONSTRAINT fk_chats_contacto FOREIGN KEY (contacto_id) REFERENCES contactos (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS solicitudes (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  tipo            VARCHAR(12)     NOT NULL,              -- botón: interesado | contacto | asesor | inscripcion
  contacto_id     BIGINT UNSIGNED NOT NULL,
  campana_id      INT UNSIGNED    NULL,
  celular         VARCHAR(20)     NOT NULL,
  nombre          VARCHAR(160)    NULL,
  correo          VARCHAR(255)    NULL,
  ciudad          VARCHAR(80)     NULL,
  pais            VARCHAR(80)     NULL,                  -- migración 009
  profesion       VARCHAR(120)    NULL,                  -- carrera o profesión
  sector          VARCHAR(120)    NULL,                  -- sector laboral (migración 009)
  interes         VARCHAR(20)     NULL,                  -- cierre | sagrilaft | sancionatorio
  estado          VARCHAR(12)     NOT NULL DEFAULT 'incompleta', -- incompleta | nueva | atendida
  token           VARCHAR(16)     NOT NULL,              -- /a/<token> y /l/<token> del aviso
  aviso_wamid     VARCHAR(128)    NULL,
  aviso_estado    VARCHAR(20)     NULL,                  -- enviado | entregado | leido | fallido
  aviso_error     VARCHAR(255)    NULL,
  aviso_en        DATETIME        NULL,
  asesor_clic_en  DATETIME        NULL,
  creada_en       DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completada_en   DATETIME        NULL,
  atendida_en     DATETIME        NULL,
  atendida_por    VARCHAR(60)     NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_solicitudes_token (token),
  KEY idx_solicitudes_estado (estado, creada_en),
  KEY idx_solicitudes_contacto (contacto_id, tipo),
  KEY idx_solicitudes_aviso (aviso_wamid),
  CONSTRAINT fk_solicitudes_contacto FOREIGN KEY (contacto_id) REFERENCES contactos (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------- Recordatorio Máster Class, botón "Estoy interesado" (migración 009) ----------
INSERT INTO campanas (codigo, tipo, origen_campana_id, nombre, plantilla, idioma, variables,
                      seminario, fechas, horario, url_inscripcion, detalle, activa)
VALUES ('recordatorio-master-class-2026', 'invitacion', NULL,
        'Recordatorio Máster Class Régimen Sancionatorio 2026', 'cetex_recordatorio_master_class', 'es_CO', 'nombre',
        'Máster Class Nuevo Régimen Sancionatorio (Ley 2586 de 2026)', 'Dic 3', '5:00 a 9:00 p. m.',
        'https://wa.me/573142511033?text=Hola%2C%20recib%C3%AD%20el%20recordatorio%20de%20la%20M%C3%A1ster%20Class%20del%20Nuevo%20R%C3%A9gimen%20Sancionatorio%20y%20tengo%20una%20consulta.',
        NULL, 0)
ON DUPLICATE KEY UPDATE codigo = VALUES(codigo);
