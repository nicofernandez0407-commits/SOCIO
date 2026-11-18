# Registro de Decisiones, Limitaciones y Puntos Pendientes (§25 y §29)

## Decisiones técnicas tomadas

1. **Persistencia híbrida SQLite (`better-sqlite3`) + Supabase write-through (`sync_queue`)**: SQLite garantiza arranque instantáneo y cola local duradera con backoff exponencial; cuando `SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY` están configuradas, sincroniza sobre las 18 tablas de `supabase/schema.sql` protegiendo claves locales pendientes durante la reconciliación de arranque.
2. **Puente WebSocket propio (`/ws/live`) en Express**: Permite que tanto la web como el ESP32-S3 usen la misma personalidad, memoria y bloqueo de audio sin exponer jamás `GEMINI_API_KEY`, exigiendo autenticación fail-closed `SOCIO_DEVICE_SHARED_SECRET` para `waveshare_esp32s3`.
3. **Sincronización labial por energía RMS local y deduplicación por `executionId`**: La boca responde al RMS real del audio y las acciones de personaje se deduplican mediante `executionId` entre herramientas de Gemini, parser de respaldo y cliente web/ESP32.

## Limitaciones conocidas y verificaciones pendientes (§25)

- **Hardware físico pendiente de inspección real**:
  - Confirmar revisión exacta de Flash en la Waveshare ESP32-S3-Touch-AMOLED-1.75C comprada (16 MB vs 32 MB).
  - Confirmar si la unidad recibida incluye batería Li-ion 3,7 V real antes de activar perfiles de carga/autonomía en `AXP2101`.
  - Calibrar en hardware real la inicialización completa de registros `CO5300` / `ES8311` / `ES7210` / `CST9217` junto al BSP oficial de Waveshare y medir FPS reales a 466×466.
- **Compilación ESP-IDF**: El entorno cloud de Google AI Studio no incluye `xtensa-esp32s3-elf-gcc` ni el SDK de ESP-IDF; el firmware en `/firmware/esp32s3` **no ha sido compilado en C ni flasheado** en este entorno y debe compilarse en una máquina local con ESP-IDF v5.x (`idf.py set-target esp32s3 && idf.py build`).
- **Voces personalizadas**: Sujeto a las voces predefinidas reales de Gemini (`Charon`, `Fenrir`, `Puck`, `Kore`, `Zephyr`); no existe Voice Design arbitrario en Gemini Live.
- **Identificación biométrica por voz**: No activada por defecto para evitar atribuciones erróneas; la identificación de usuario es explícita desde el selector de colegas y tokens de sesión HMAC-SHA256.
