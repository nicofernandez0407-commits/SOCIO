# Despliegue, Seguridad y Estimación de Costes

## Seguridad (§14.1 y §19)

- `GEMINI_API_KEY` y `SUPABASE_SERVICE_ROLE_KEY` residen **exclusivamente** en el servidor (`process.env`). Nunca se empaquetan en JavaScript del navegador ni en `firmware/esp32s3`.
- Los dispositivos físicos Waveshare se autentican en modo *fail-closed* mediante la cabecera HTTP `x-socio-device-secret` comparada en tiempo constante con `SOCIO_DEVICE_SHARED_SECRET` (se rechazan valores vacíos o el placeholder `CHANGE_ME_FOR_PRODUCTION`).
- Las sesiones web firmadas usan HMAC-SHA256 (`SOCIO_SESSION_SECRET`) para validar RBAC en endpoints privados y de administración.
- Los SVG de la biblioteca pasan por un tokenizador XML estricto con lista blanca de etiquetas y atributos (`src/engine/ObjectEngine.ts`) y las memorias recuperadas se encapsulan como `<recuerdos_solo_datos>`.

## Costes oficiales de referencia (Google Gemini & Cloud Run — Noviembre 2026)

Hipótesis basadas en tarifas públicas consultadas (sujetas a cambios de tarifa oficial de Google):
- **Gemini 4 Hydrogen / Flash**: texto rápido para chat y *function calling*.
- **Gemini 3.8 Live (Audio bidireccional)**: ~3,00 USD / 1M tokens entrada audio (~0,005 USD/min base) y ~12,00 USD / 1M tokens salida audio (~0,018 USD/min base; crece con longitud acumulada de sesión).
- **Gemini Embedding 2**: ~0,15–0,20 USD / 1M tokens de texto.
- **Google Cloud Run**: ~0,000024 USD/vCPU-seg + ~0,0000025 USD/GiB-seg + 0,40 USD / 1M peticiones (con cuota gratuita mensual generosa).

### Escenarios orientativos mensuales (uso real estimado)

1. **Uso individual ocasional** (~15 min voz/semana + 100 mensajes texto): **< 2–4 €/mes** en APIs (Cloud Run en capa gratuita).
2. **Uso diario moderado** (~15 min voz/día + 30 mensajes texto/día): **~10–18 €/mes** (controlable limitando duración de sesión Live y comprimiendo contexto).
3. **Uso intensivo de grupo** (~60 min voz/día + recuerdos frecuentes): **~35–65 €/mes**.
4. **Varias sesiones simultáneas**: Escala linealmente con los minutos activos de Live API; la base de datos SQLite en disco persistente o Cloud SQL añade **0 € (SQLite)** o **~10–30 €/mes (Cloud SQL)**.

## Despliegue en Google Cloud Run (con WebSocket Live `/ws/live`)

```bash
npm run build
# Contenedor Node.js ejecutando `npm start` (`node server.ts`) con GEMINI_API_KEY inyectada por Secret Manager.
```

## Despliegue en Vercel (Serverless HTTPS + Supabase + Push-to-Talk `/api/voice-turn`)

Vercel Serverless Functions no soportan servidores WebSocket persistentes (`/ws/live`) ni escritura en disco fuera de `/tmp`. El proyecto incluye soporte nativo para Vercel:

- `vercel.json`: compila el frontend (`vite build` -> `dist/`), enruta `/api/(.*)` hacia la función serverless `api/index.ts` (con `maxDuration: 30`) y aplica *fallback* SPA sin interceptar archivos estáticos.
- `api/index.ts` y `backend/src/memory/database.ts`: usan `/tmp/socio.db` automáticamente bajo `VERCEL=1`, hidratan el estado desde Supabase al arrancar y vacían la cola con `db.flush()` antes de responder.
- `POST /api/voice-turn` y botón permanente bajo la boca: capturan audio 16 kHz mono WAV en el navegador, lo envían por HTTPS a Gemini (`gemini-4-hydrogen` + herramientas/memorias + `gemini-3.8-flash-lite-tts`), devuelven voz y expresión facial y redirigen automáticamente cualquier toque en la cara si `/ws/live` no está disponible.

Variables de entorno requeridas en Vercel (*Project Settings → Environment Variables*):
- `GEMINI_API_KEY`
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- Opcionales: `SOCIO_SESSION_SECRET`, `SOCIO_DEVICE_SHARED_SECRET`

