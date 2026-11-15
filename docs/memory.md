# Esquema de Memoria Colectiva y Comparativa de Persistencia

## Modelo de datos (15 entidades obligatorias)

Implementado en SQLite (`backend/src/memory/database.ts`) y reflejado en esquema equivalente PostgreSQL + `pgvector` (`backend/src/memory/postgres-schema.sql`):
`groups`, `members`, `user_profiles`, `devices`, `device_sessions`, `conversations`, `messages`, `memories`, `memory_categories`, `memory_permissions`, `consent_records`, `pending_memories`, `voice_preferences`, `personality_config`, `system_events`.

## Comparativa de motores (§10.5)

| Criterio | SQLite + Embeddings (`gemini-embedding-2`) [Actual] | Cloud SQL PostgreSQL + `pgvector` | Firestore |
| --- | --- | --- | --- |
| **Complejidad** | Muy baja (archivo local, cero latencia de red) | Media-alta (instancia administrada, VPC/IAM) | Baja-media (NoSQL documental) |
| **Búsqueda semántica** | Similitud coseno en servidor (rápida hasta decenas de miles de recuerdos) | Nativa con índice HNSW/IVFFlat en SQL | Extensión Vector Search limitada respecto a SQL relacional |
| **Coste fijo mensual** | 0 € adicionales (incluido en el volumen/contenedor) | ~9–35+ €/mes mínimo (instancia `db-f1-micro` / Developer) | Pago por lectura/escritura (free tier diario) |
| **Decisión** | **Elegido para V1.0**: arranca al instante, soporta las 15 tablas relacionales y migración directa a Cloud SQL `pgvector` cuando escale. | Camino natural de producción multi-instancia. | Descartado por peor encaje con permisos relacionales complejos. |

## Privacidad y Seguridad

- Los recuerdos `scope = 'private'` solo son consultables, editables y eliminables por su `owner_member_id`.
- Ningún recuerdo se mezcla con el prompt del sistema sin sanitización (`<recuerdos_solo_datos>`).
- No se graba audio ambiental continuo; la captura exige activación explícita del usuario.
