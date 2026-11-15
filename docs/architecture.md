# Arquitectura Técnica — SOCIO

SOCIO sigue una arquitectura estrictamente desacoplada en 7 capas:

1. **Capa 1 — Dispositivo físico (`/firmware/esp32s3`)**: ESP32-S3R8 con firmware ESP-IDF. Renderiza localmente la cara 466×466, calcula energía RMS del audio para mover la boca, gestiona micrófonos ES7210 / altavoz ES8311, pantalla táctil CST9217 y máquina de 10 estados (`IDLE`, `LISTENING`, `THINKING`, `SPEAKING`, `LAUGHING`, `TEASING`, `SURPRISED`, `SLEEPING`, `ERROR`, `OFFLINE`).
2. **Capa 2 — Aplicación Web PWA (`/src`)**: React + Vite + `vite-plugin-pwa`. Comparte la misma anatomía facial 466×466 y usa Web Audio API (`16 kHz` captura PCM -> `24 kHz` reproducción PCM) con *AnalyserNode* para sincronización labial local por RMS.
3. **Capa 3 — Backend (`/server.ts`, `/backend/src/api`)**: Node.js + Express + `ws`. Único punto donde reside `GEMINI_API_KEY`. Gestiona sesiones, usuarios, bloqueo de salida de audio entre dispositivos simultáneos, memoria y herramientas.
4. **Capa 4 — Inteligencia (`/backend/src/gemini`, `/backend/src/personality`)**:
   - Conversación por texto y *function calling*: `gemini-4-hydrogen` (`ThinkingLevel.LOW`).
   - Conversación bidireccional por voz en tiempo real: `gemini-3.8-live` vía puente WebSocket `/ws/live`.
5. **Capa 5 — Voz**: `gemini-3.8-live` (tiempo real) y `gemini-3.8-flash-lite-tts` / `gemini-3.8-flash-tts` (síntesis WAV con `speechMetadata.style` y registro emocional).
6. **Capa 6 — Memoria (`/backend/src/memory`)**: Persistencia relacional de las 15 entidades + embeddings `gemini-embedding-2` con búsqueda por similitud coseno.
7. **Capa 7 — Sincronización (`/ws/live` + REST)**: El backend arbitra qué dispositivo tiene el turno de altavoz (`is_active_audio_output`) para evitar que móvil y Waveshare reproduzcan la misma respuesta a la vez.

## Sincronización labial (§16)

Ni Gemini Live ni Gemini TTS devuelven actualmente marcas fonéticas/visemas por frame en la API estándar. Por ello se implementa sincronización labial local determinista basada en **energía RMS en tiempo real** de las muestras PCM que se están reproduciendo, garantizando funcionamiento instantáneo y sin peticiones de red adicionales una vez recibido el audio.
