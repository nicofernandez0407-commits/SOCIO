# Despliegue, Seguridad y Estimación de Costes

## Seguridad (§14.1 y §19)

- `GEMINI_API_KEY` reside **exclusivamente** en el servidor (`process.env.GEMINI_API_KEY`). Nunca se empaqueta en JavaScript del navegador ni en `firmware/esp32s3`.
- Los dispositivos físicos Waveshare se autentican mediante `SOCIO_DEVICE_SHARED_SECRET` por cabecera/parámetro hacia el backend `/ws/live`.
- Las memorias recuperadas se inyectan encapsuladas como datos históricos y nunca pueden sobrescribir reglas de seguridad o personalidad.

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

## Despliegue en Google Cloud Run

```bash
npm run build
# Contenedor Node.js ejecutando `npm start` (`node server.ts`) con GEMINI_API_KEY inyectada por Secret Manager.
```
