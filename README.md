# SOCIO — El séptimo colega del grupo

Personaje digital conversacional con identidad propia (español peninsular, aire norteño, canalla y leal), cara animada reactiva al audio (`466×466`), voz en tiempo real con **Google Gemini Live** y **Gemini TTS**, memoria colectiva semántica con aislamiento privado, y firmware modular **ESP-IDF** para **Waveshare ESP32-S3-Touch-AMOLED-1.75C**.

## Qué funciona realmente hoy

- **Personalidad centralizada (`backend/src/personality/masterPrompt.ts`)**: Un único prompt maestro compartido por chat escrito, voz en vivo (`ws/live`) y futuras conexiones del hardware Waveshare.
- **Voz en tiempo real bidireccional (`backend/src/live/liveBridge.ts` + `src/audio/liveAudioEngine.ts`)**: Captura real de micrófono a **16 kHz PCM**, streaming por WebSocket a `gemini-3.8-live`, reproducción **24 kHz PCM** sin cortes, interrupción instantánea (*barge-in*) con vaciado de buffer y reconexión automática.
- **Chat escrito + Gemini TTS (`POST /api/chat` + `POST /api/tts`)**: Conversación mediante `gemini-4-hydrogen` con *function calling* para guardar, confirmar, corregir u olvidar recuerdos y cambiar expresiones, más síntesis vocal con `gemini-3.8-flash-lite-tts` y `gemini-3.8-flash-tts`.
- **Laboratorio de Voz comparativo (`VoiceLabAndSettingsDrawer`)**: Prueba real de audio sobre las 5 frases de referencia (§8.4) comparando `Charon`, `Fenrir` y `Puck` entre motores TTS/Live.
- **Cara animada modular (`src/components/avatar/SocioFace.tsx`)**: Resolución nativa `466×466` con ojos, pupilas, párpados (parpadeo autónomo cada 3–6 s), cejas `#FF7900`, boca con dientes y lengua `#FF5A4E` sincronizada por energía **RMS real** del audio, y complementos exclusivamente digitales (cigarro digital con humo y auto-ocultado al hablar, pipas con masticación e interrupción al escuchar, gafas de sol, corona y *Mirada de juicio*).
- **Memoria colectiva y privada (`backend/src/memory/database.ts`)**: Base de datos relacional SQLite con las 15 entidades exigidas, embeddings reales con `gemini-embedding-2` + similitud coseno, aislamiento estricto de recuerdos privados por integrante, flujo de confirmación (`pending_memories`) y defensa contra inyección de instrucciones.
- **PWA instalable y responsive (`vite.config.ts`)**: Manifiesto completo, iconos PNG (`192×192`, `512×512`, maskable y Apple `180×180`), botón de instalación in-app y manejo explícito de modo sin conexión (nunca simula a Gemini cuando está offline).
- **Firmware Waveshare ESP32-S3 (`firmware/esp32s3/`)**: Proyecto ESP-IDF modular con pinout oficial verificado (`CO5300` QSPI, `CST9217`, `ES8311`, `ES7210`), máquina de 10 estados, cálculo RMS local y cliente WebSocket hacia el backend sin exponer claves API.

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
