-- ====================================================================
-- MIGRACIÓN: DURACIÓN DE CARGA DE FICHA DE TRIAJE
-- Ejecutar en Supabase -> SQL Editor (no borra ni afecta registros previos)
-- ====================================================================

ALTER TABLE episodios_triaje_pediatrico
  ADD COLUMN IF NOT EXISTS inicio_carga TIMESTAMP WITH TIME ZONE,
  ADD COLUMN IF NOT EXISTS duracion_triaje_segundos INTEGER
    CHECK (duracion_triaje_segundos IS NULL OR duracion_triaje_segundos >= 0);

COMMENT ON COLUMN episodios_triaje_pediatrico.inicio_carga IS
  'Fecha/hora en que se comenzó a escribir el nombre y apellido del paciente.';
COMMENT ON COLUMN episodios_triaje_pediatrico.duracion_triaje_segundos IS
  'Tiempo total en segundos desde el ingreso de nombre y apellido hasta finalizar el registro de triaje.';
