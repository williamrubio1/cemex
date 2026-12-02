-- ============================================================
--  Migración 008 — chat con menú, solicitudes de contacto y avisos al asesor
--  Ejecutar UNA sola vez en phpMyAdmin (pestaña SQL) sobre la base de CETEX (u154452028_cetex),
--  ANTES de redesplegar la versión que la usa.
--  Solo crea 2 tablas nuevas (no cambia ni borra nada de las existentes).
--
--  chats        estado del chat de cada contacto (menú, datos que está dando, temporizador
--               de inactividad: a los 10 min se reenvía el último mensaje y luego se despide).
--  solicitudes  "Que me contacten" (nombre, correo, ciudad, profesión) y "Quiero inscribirme".
--               Se ven en /chat y se avisan al asesor con la plantilla cetex_aviso_asesor.
-- ============================================================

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
  tipo            VARCHAR(12)     NOT NULL,              -- contacto | inscripcion
  contacto_id     BIGINT UNSIGNED NOT NULL,
  campana_id      INT UNSIGNED    NULL,
  celular         VARCHAR(20)     NOT NULL,
  nombre          VARCHAR(160)    NULL,
  correo          VARCHAR(255)    NULL,
  ciudad          VARCHAR(80)     NULL,
  profesion       VARCHAR(120)    NULL,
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

-- Comprobación
SHOW TABLES LIKE 'chats';
SHOW TABLES LIKE 'solicitudes';
