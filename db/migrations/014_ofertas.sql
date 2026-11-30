-- RF-07 / RF-22: ofertas con vencimiento y cierre por falta de candidatos.
-- La migración es idempotente: se puede aplicar varias veces sobre la misma base.

CREATE TABLE IF NOT EXISTS ofertas (
  id UUID PRIMARY KEY,
  viaje_id UUID NOT NULL REFERENCES viajes (id) ON DELETE CASCADE,
  chofer_id UUID NOT NULL REFERENCES usuarios (id) ON DELETE CASCADE,
  orden INTEGER NOT NULL CHECK (orden > 0),
  estado VARCHAR(20) NOT NULL,
  creada_en TIMESTAMPTZ NOT NULL,
  vence_en TIMESTAMPTZ NOT NULL,
  respondida_en TIMESTAMPTZ,
  CONSTRAINT ofertas_estado_check CHECK (
    estado IN ('PENDIENTE', 'ACEPTADA', 'RECHAZADA', 'VENCIDA', 'ANULADA')
  ),
  CONSTRAINT ofertas_vigencia_check CHECK (vence_en > creada_en),
  CONSTRAINT ofertas_respuesta_check CHECK (
    (estado = 'PENDIENTE' AND respondida_en IS NULL)
    OR (estado <> 'PENDIENTE' AND respondida_en IS NOT NULL)
  )
);

-- Un chofer recibe como máximo una oferta por viaje y el orden es correlativo.
CREATE UNIQUE INDEX IF NOT EXISTS ofertas_viaje_chofer_uq
  ON ofertas (viaje_id, chofer_id);

CREATE UNIQUE INDEX IF NOT EXISTS ofertas_viaje_orden_uq
  ON ofertas (viaje_id, orden);

-- RF-07: como máximo una oferta PENDIENTE por viaje. La búsqueda es secuencial.
CREATE UNIQUE INDEX IF NOT EXISTS ofertas_pendiente_por_viaje_uq
  ON ofertas (viaje_id)
  WHERE estado = 'PENDIENTE';

CREATE INDEX IF NOT EXISTS ofertas_chofer_estado_idx
  ON ofertas (chofer_id, estado);

-- Barrido de vencimientos: solo las pendientes con plazo cumplido.
CREATE INDEX IF NOT EXISTS ofertas_pendientes_vence_idx
  ON ofertas (estado, vence_en)
  WHERE estado = 'PENDIENTE';

-- RF-22: un viaje sin choferes disponibles también queda cerrado. Se backfillean
-- filas históricas antes de endurecer el check de cierre de la migración 013.
UPDATE viajes
   SET cerrado_en = COALESCE(cerrado_en, solicitado_en)
 WHERE estado = 'SIN_CHOFERES_DISPONIBLES'
   AND cerrado_en IS NULL;

ALTER TABLE viajes DROP CONSTRAINT IF EXISTS viajes_cierre_check;
ALTER TABLE viajes ADD CONSTRAINT viajes_cierre_check CHECK (
  estado NOT IN (
    'FINALIZADO',
    'CANCELADO_POR_PASAJERO',
    'CANCELADO_POR_CHOFER',
    'CANCELADO_POR_SOPORTE',
    'SIN_CHOFERES_DISPONIBLES'
  )
  OR cerrado_en IS NOT NULL
);
