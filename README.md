# SOCIO — El séptimo colega del grupo

Personaje digital conversacional con identidad propia (español peninsular, aire norteño, canalla y leal), cara animada reactiva al audio (`466×466`), voz en tiempo real con **Google Gemini Live** y **Gemini TTS**, memoria colectiva semántica con aislamiento privado, y firmware modular **ESP-IDF** para **Waveshare ESP32-S3-Touch-AMOLED-1.75C**.

## Qué funciona realmente hoy

- **Personalidad centralizada (`backend/src/personality/masterPrompt.ts`)**: Un único prompt maestro compartido por chat escrito, voz en vivo (`ws/live`) y conexiones del hardware Waveshare.
- **Voz en tiempo real bidireccional (`backend/src/live/liveBridge.ts` + `src/engine/AudioSyncController.ts`)**: Captura real de micrófono a **16 kHz PCM**, VAD adaptativo anti-eco, streaming por WebSocket a `gemini-3.8-live`, reproducción **24 kHz PCM** sin cortes, interrupción instantánea (*barge-in*) con vaciado de buffer y reconexión automática.
- **Chat escrito + Gemini TTS (`POST /api/chat` + `POST /api/tts`)**: Conversación mediante `gemini-4-hydrogen` con *function calling* para guardar, confirmar, corregir u olvidar recuerdos, cambiar expresiones y disparar acciones deduplicadas (`executionId`), más síntesis vocal con `gemini-3.8-flash-lite-tts` y `gemini-3.8-flash-tts`.
- **Laboratorio de Voz comparativo (`VoiceLabAndSettingsDrawer`)**: Prueba real de audio sobre las 5 frases de referencia (§8.4) comparando `Charon`, `Fenrir` y `Puck` entre motores TTS/Live, además de catálogo interno de iconografía vectorial propia (`SocioIcons`).
- **Cara minimalista y motor expresivo (`src/components/avatar/FaceAnimationEngine.tsx`)**: Resolución nativa `466×466`, fondo negro puro `#000000`, exclusivamente dos ojos ovalados blancos sin pupilas ni cejas y boca blanca curva Bézier sincronizada por **RMS real**, más cigarro digital autónomo con brasa y humo, acciones por comando (`CommandToActionEngine`), validador XML estricto para SVG (`ObjectEngine`) y simulación de 10 etapas (`AssetLibraryManager`).
- **Memoria híbrida SQLite + Supabase (`backend/src/memory/database.ts` + `supabaseSync.ts`)**: 15 tablas locales (18 en `supabase/schema.sql`), cola duradera `sync_queue` con reintento exponencial y reconciliación al arranque, embeddings reales con `gemini-embedding-2`, aislamiento estricto de recuerdos privados, paginación por cursor (`/api/messages`) y tokens de sesión HMAC-SHA256.
- **PWA instalable y responsive (`vite.config.ts`)**: Manifiesto completo, iconos PNG minimalistas (`192×192`, `512×512`, maskable y Apple `180×180`), botón de instalación in-app y manejo explícito de modo sin conexión.
- **Firmware Waveshare ESP32-S3 (`firmware/esp32s3/`)**: Proyecto ESP-IDF modular con drivers para `CO5300` (QSPI + brillo DCS `0x51` + render por franjas DMA), `CST9217` (I2C táctil), `ES8311` / `ES7210` (I2C/I2S con decimación `24k→16k`), Wi-Fi STA y cliente WebSocket autenticado (`x-socio-device-secret`, JSON con `cJSON` y Base64 `mbedtls`).

## Estructura del proyecto

- `server.ts` — Servidor unificado Express + WebSocket (`/ws/live`) + Vite middleware (puerto `3000`).
- `shared/types.ts` — Contratos TypeScript compartidos entre cliente y servidor.
- `backend/src/` — `personality/`, `gemini/`, `live/`, `memory/`, `api/`.
- `src/` — Aplicación web React + Tailwind + Web Audio + PWA (`components/avatar`, `components/memory`, `components/conversation`, `components/settings`, `audio/`, `hooks/`).
- `firmware/esp32s3/` — Proyecto ESP-IDF independiente para Waveshare ESP32-S3-Touch-AMOLED-1.75C.
- `docs/` — Documentación técnica, hardware, voz, memoria, seguridad, costes y decisiones pendientes.
- `tests/` — Suite de pruebas automatizadas (`npm test`).

## Arranque rápido

1. Configura `GEMINI_API_KEY` en el entorno del servidor (en Google AI Studio se inyecta automáticamente en **Settings > Secrets**; consulta `.env.example`).
2. Ejecuta `npm install` y `npm run dev`.
3. Ejecuta las pruebas con `npm test`.
