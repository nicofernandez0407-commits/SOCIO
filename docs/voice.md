# Identidad Vocal y Comparativa Gemini — SOCIO

## Especificación vocal

- Perfil: voz masculina adulta (30–40 años), grave, cálida, ligeramente rasgada, acento castellano peninsular con deje norteño natural (sin caricaturizar ni imitar a nadie real).
- Tecnología exclusiva: **Google Gemini Live** (`gemini-3.8-live`) y **Google Gemini TTS** (`gemini-3.8-flash-lite-tts` / `gemini-3.8-flash-tts`). Sin proveedores externos.

## Limitación verificada de la API (§8.3 y §25)

- La API de `@google/genai` expone voces predefinidas (`Puck`, `Charon`, `Kore`, `Fenrir`, `Zephyr`).
- **No existe** clonación ni creación de una voz completamente personalizada desde cero en Live API; en `gemini-3.8-flash-tts` / `flash-lite-tts` se modula el estilo e interpretación mediante `speechMetadata.style` y la instrucción vocal maestra, pero siempre sobre las voces base disponibles.
- Por defecto se configura **`Charon`** (timbre masculino grave y equilibrado) como punto de partida frente a **`Fenrir`** (más rasgado/intenso) y **`Puck`** (más ágil).

## Protocolo de evaluación en el Laboratorio de Voz

Desde el cajón **Ajustes > Laboratorio de Voz** de la aplicación web se prueban en audio real las 5 frases de referencia (§8.4):
1. «Qué pasa, socio, ¿cómo va eso?»
2. «No me jodas… ¿pero qué has hecho?»
3. «Menudo personaje estás hecho, macho».
4. «JAJAJA, no puede ser. ¡Qué barbaridad!»
5. «Ahora en serio, socio. ¿Estás bien?»

Criterios ponderados: Naturalidad (30%), Personalidad (25%), Acento (20%), Timbre grave (15%), Expresividad (10%).
