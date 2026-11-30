-- RF-12: tarifa final calculada sobre el recorrido y el tiempo reales.
--
-- La migración es idempotente: se puede aplicar varias veces sobre la misma
-- base. Las tres columnas son opcionales mientras el viaje no terminó; un
-- viaje FINALIZADO siempre las tiene.

ALTER TABLE viajes ADD COLUMN IF NOT EXISTS distancia_real_m INTEGER;
ALTER TABLE viajes ADD COLUMN IF NOT EXISTS tiempo_real_s INTEGER;
ALTER TABLE viajes ADD COLUMN IF NOT EXISTS tarifa_final_centavos INTEGER;

-- Backfill de finalizados históricos: antes de RF-12 se cobraba el precio
-- fijado y no se guardaban los valores reales. Se completan con la estimación
-- y el precio fijado para no romper el check ni cambiar los importes viejos.
UPDATE viajes
   SET distancia_real_m = COALESCE(distancia_real_m, distancia_estimada_m),
       tiempo_real_s = COALESCE(
         tiempo_real_s,
         GREATEST(0, ROUND(EXTRACT(EPOCH FROM (cerrado_en - iniciado_en)))::integer)
       ),
       tarifa_final_centavos = COALESCE(tarifa_final_centavos, precio_fijado_centavos)
 WHERE estado = 'FINALIZADO';

-- Coherencia: un viaje finalizado siempre tiene los tres valores.
ALTER TABLE viajes DROP CONSTRAINT IF EXISTS viajes_tarifa_final_check;
ALTER TABLE viajes ADD CONSTRAINT viajes_tarifa_final_check CHECK (
  estado <> 'FINALIZADO'
  OR (distancia_real_m IS NOT NULL
      AND tiempo_real_s IS NOT NULL
      AND tarifa_final_centavos IS NOT NULL)
);

-- Los valores, si existen, no pueden ser negativos.
ALTER TABLE viajes DROP CONSTRAINT IF EXISTS viajes_tarifa_final_valores_check;
ALTER TABLE viajes ADD CONSTRAINT viajes_tarifa_final_valores_check CHECK (
  (distancia_real_m IS NULL OR distancia_real_m >= 0)
  AND (tiempo_real_s IS NULL OR tiempo_real_s >= 0)
  AND (tarifa_final_centavos IS NULL OR tarifa_final_centavos >= 0)
);
