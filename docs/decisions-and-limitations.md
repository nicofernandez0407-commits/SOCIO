# Registro de Decisiones, Limitaciones y Puntos Pendientes (§25 y §29)

## Decisiones técnicas tomadas

1. **Persistencia V1.0 en SQLite (`better-sqlite3`) + Embeddings `gemini-embedding-2`**: Elegido frente a bloquear el arranque exigiendo provisión externa de Cloud SQL, manteniendo esquema 100% compatible con `postgres-schema.sql` (`pgvector`).
2. **Puente WebSocket propio (`/ws/live`) en Express**: Permite que tanto la web como el ESP32-S3 usen la misma personalidad, memoria y bloqueo de audio sin exponer jamás `GEMINI_API_KEY`.
3. **Sincronización labial por energía RMS local**: Elegida porque ni Gemini Live ni Gemini TTS emiten visemas fonéticos en tiempo real.

## Limitaciones conocidas y verificaciones pendientes (§25)

- **Hardware físico pendiente de inspección real**:
  - Confirmar revisión exacta de Flash en la Waveshare ESP32-S3-Touch-AMOLED-1.75C comprada (16 MB vs 32 MB).
  - Confirmar si la unidad recibida incluye batería Li-ion 3,7 V real antes de activar perfiles de carga/autonomía.
  - Medir en hardware real los FPS alcanzados por LVGL a 466×466 (objetivo 24–30 FPS) y el volumen máximo sin distorsión del altavoz integrado.
- **Compilación ESP-IDF**: El entorno web de Google AI Studio no incluye la cadena de compilación `xtensa-esp32s3-elf-gcc` / `ESP-IDF`; el firmware en `/firmware/esp32s3` debe compilarse en una máquina local con ESP-IDF instalado.
- **Voces personalizadas**: Sujeto a las voces predefinidas reales de Gemini (`Charon`, `Fenrir`, `Puck`, `Kore`, `Zephyr`); no existe Voice Design arbitrario en Gemini Live.
- **Identificación biométrica por voz**: No activada por defecto para evitar atribuciones erróneas; la identificación de usuario es explícita desde el selector de colegas.
