# Esquema de Memoria Colectiva y Comparativa de Persistencia

## Modelo de datos (15 entidades locales / 18 tablas en Supabase)

Implementado en SQLite (`backend/src/memory/database.ts`), sincronizado vía `backend/src/memory/supabaseSync.ts` y replicado en `supabase/schema.sql` (`RLS` habilitado):
`groups`, `members`, `user_profiles`, `devices`, `device_sessions`, `conversations`, `messages`, `memory_categories`, `memories`, `memory_permissions`, `consent_records`, `pending_memories`, `voice_preferences`, `personality_config`, `system_events`, además de `object_assets`, `animation_library` y `animation_diagnostics`.

En SQLite local opera adicionalmente la tabla `sync_queue` con reintento idempotente por `upsert`, *backoff* exponencial (`400 ms` hasta `60 s`), reconciliación al arranque sin sobrescribir claves pendientes locales y endpoint `POST /api/sync/retry`. El historial se sirve paginado por cursor (`GET /api/messages?before=...&limit=...`).

## Comparativa de motores (§10.5)

| Criterio | SQLite + Cola + Supabase [Actual] | Solo Cloud SQL + `pgvector` | Firestore |
| --- | --- | --- | --- |
| **Complejidad** | Baja en desarrollo (SQLite) y persistente en nube (Supabase) | Media-alta (instancia administrada, VPC/IAM) | Baja-media (NoSQL documental) |
| **Resiliencia ante cortes** | Total gracias a `sync_queue` local con reintentos | Requiere caché local adicional | SDK offline propio |
| **Coste fijo mensual** | 0 € en capa gratuita / SQLite local | ~9–35+ €/mes mínimo | Pago por lectura/escritura |
| **Decisión** | **Implementado**: arranque local instantáneo + replicación duradera hacia Supabase. | Alternativa futura si se usa `pgvector` HNSW masivo. | Descartado por modelo relacional de permisos. |

## Privacidad y Seguridad

- Los recuerdos `scope = 'private'` solo son consultables, editables y eliminables por su `owner_member_id` (reforzado en HTTP con token HMAC-SHA256 `SOCIO_SESSION_SECRET`).
- Ningún recuerdo se mezcla con el prompt del sistema sin sanitización (`<recuerdos_solo_datos>`).
- No se graba audio ambiental continuo; la captura exige activación explícita del usuario.
