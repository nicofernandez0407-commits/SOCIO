# Arquitectura Técnica — SOCIO

SOCIO sigue una arquitectura estrictamente desacoplada en 7 capas:

1. **Capa 1 — Dispositivo físico (`/firmware/esp32s3`)**: ESP32-S3R8 con firmware ESP-IDF modular (`socio_face`, `socio_audio`, `socio_ws`). Renderiza por franjas DMA RGB565 la cara minimalista 466×466 (fondo `#000000`, dos ojos ovalados blancos sin pupilas ni cejas, boca curva Bézier), controla brillo AMOLED CO5300 por DCS `0x51`, sondea I2C `CST9217`, decima `24k→16k` sobre `ES8311`/`ES7210`, autentica WebSocket con `x-socio-device-secret` (`cJSON` + `mbedtls_base64`) y gestiona estados (`IDLE`, `LISTENING`, `SPEAKING`, `SLEEPING` 90 s, `REST_MODE` 300 s, etc.).
2. **Capa 2 — Aplicación Web PWA (`/src`)**: React + Vite + `vite-plugin-pwa`. Comparte la misma anatomía facial 466×466 en `FaceAnimationEngine.tsx`, sistema propio de iconos `SocioIcons.tsx`, Web Audio API (`16 kHz` captura PCM -> `24 kHz` reproducción PCM) con VAD adaptativo y sincronización labial por RMS, además de paginación por cursor y deduplicación por `executionId`.
3. **Capa 3 — Backend (`/server.ts`, `/backend/src/api`)**: Node.js + Express + `ws`. Único punto donde reside `GEMINI_API_KEY`. Gestiona tokens de sesión HMAC-SHA256 (`/api/session`), RBAC sobre ámbito privado, autenticación fail-closed para `waveshare_esp32s3`, bloqueo de audio activo y biblioteca segura de objetos/animaciones.
4. **Capa 4 — Inteligencia (`/backend/src/gemini`, `/backend/src/personality`, `/shared/commandToAction.ts`)**:
   - Conversación por texto y *function calling*: `gemini-4-hydrogen` (`ThinkingLevel.LOW`).
   - Pipeline modular de comandos (`CommandPriorityManager`, `SemanticCommandParser`, `IntentRecognizer`, `CommandContextAnalyzer`, `ActionResolver`, `ActionExecutor` con deduplicación TTL 30 s por `executionId`).
   - Conversación bidireccional por voz en tiempo real: `gemini-3.8-live` vía puente WebSocket `/ws/live`.
5. **Capa 5 — Voz**: `gemini-3.8-live` (tiempo real) y `gemini-3.8-flash-lite-tts` / `gemini-3.8-flash-tts` (síntesis WAV con `speechMetadata.style` y registro emocional).
6. **Capa 6 — Memoria (`/backend/src/memory`)**: Persistencia local SQLite (`15` tablas operativas + `sync_queue`) con sincronización write-through hacia Supabase (`18` tablas en `supabase/schema.sql`), reintentos con backoff exponencial, reconciliación protectora al arranque, embeddings `gemini-embedding-2` y paginación por cursor (`/api/messages`).
7. **Capa 7 — Sincronización y Seguridad (`/ws/live` + REST)**: Arbitraje de altavoz activo (`is_active_audio_output`), validador estructural XML (`ObjectEngine.ts`) y simulación obligatoria de 10 etapas (`AssetLibraryManager.ts`) para animaciones declarativas.

## Sincronización labial (§16)

Ni Gemini Live ni Gemini TTS devuelven actualmente marcas fonéticas/visemas por frame en la API estándar. Por ello se implementa sincronización labial local determinista basada en **energía RMS en tiempo real** de las muestras PCM que se están reproduciendo, garantizando funcionamiento instantáneo y sin peticiones de red adicionales una vez recibido el audio.
