-- Recorrido histórico de cada viaje (RF-20, docs/modelo.md §4.4 y §11.1).
--
-- Tabla aparte de ubicaciones_vigentes: esa tiene una fila por chofer y un
-- índice GiST que se usa para buscar choferes cercanos; el historial crece con
-- cada viaje y no debe agrandar ese índice.
--
-- Agregación: solo se guarda un punto si está a cierta distancia del anterior
-- (RECORRIDO_DISTANCIA_MINIMA_M). Retención: un barrido borra los puntos de los
-- viajes cerrados hace más de RECORRIDO_RETENCION_DIAS (ADR-0009).

CREATE TABLE IF NOT EXISTS puntos_recorrido (
  viaje_id UUID NOT NULL REFERENCES viajes (id) ON DELETE CASCADE,
  secuencia INTEGER NOT NULL CHECK (secuencia > 0),
  fase VARCHAR(12) NOT NULL,
  posicion geography(Point, 4326) NOT NULL,
  registrada_en TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (viaje_id, secuencia),
  CONSTRAINT puntos_recorrido_fase_check CHECK (fase IN ('ACERCAMIENTO', 'EN_CURSO'))
);

-- Para el barrido de retención, que busca viajes cerrados hace tiempo.
CREATE INDEX IF NOT EXISTS viajes_cerrado_en_idx
  ON viajes (cerrado_en)
  WHERE cerrado_en IS NOT NULL;
