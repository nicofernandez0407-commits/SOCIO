-- Esquema equivalente para Cloud SQL PostgreSQL + pgvector (producción escalable)
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS groups (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS members (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL,
  nickname TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('member', 'admin')) DEFAULT 'member',
  status TEXT NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS user_profiles (
  member_id TEXT PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
  bio TEXT NOT NULL DEFAULT '',
  preferences_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('web_mobile', 'web_desktop', 'waveshare_esp32s3')),
  firmware_version TEXT,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  is_active_audio_output BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS device_sessions (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
  connection_type TEXT NOT NULL CHECK (connection_type IN ('http', 'ws_live', 'esp32_ws')),
  state TEXT NOT NULL DEFAULT 'active',
  gemini_session_handle TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ended_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
  scope TEXT NOT NULL CHECK (scope IN ('collective', 'private')) DEFAULT 'collective',
  title TEXT NOT NULL DEFAULT 'Charla con SOCIO',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
  device_id TEXT REFERENCES devices(id) ON DELETE SET NULL,
  sender TEXT NOT NULL CHECK (sender IN ('user', 'socio', 'system')),
  text TEXT NOT NULL,
  expression TEXT,
  register TEXT,
  audio_played BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS memory_categories (
  slug TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  description TEXT NOT NULL,
  default_scope TEXT NOT NULL CHECK (default_scope IN ('collective', 'private'))
);

CREATE TABLE IF NOT EXISTS memories (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  owner_member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
  attributed_member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
  category_slug TEXT NOT NULL REFERENCES memory_categories(slug),
  scope TEXT NOT NULL CHECK (scope IN ('collective', 'private')),
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  embedding vector(3072),
  origin TEXT NOT NULL CHECK (origin IN ('voice', 'text', 'manual')) DEFAULT 'text',
  confidence REAL NOT NULL DEFAULT 0.9,
  status TEXT NOT NULL CHECK (status IN ('confirmed', 'forgotten', 'superseded')) DEFAULT 'confirmed',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS memory_permissions (
  id TEXT PRIMARY KEY,
  memory_id TEXT NOT NULL REFERENCES memories(id) ON DELETE CASCADE,
  member_id TEXT REFERENCES members(id) ON DELETE CASCADE,
  can_read BOOLEAN NOT NULL DEFAULT TRUE,
  can_edit BOOLEAN NOT NULL DEFAULT TRUE,
  can_delete BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS consent_records (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  granted BOOLEAN NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS pending_memories (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  requested_by_member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  attributed_member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
  proposed_scope TEXT NOT NULL CHECK (proposed_scope IN ('collective', 'private')),
  category_slug TEXT NOT NULL REFERENCES memory_categories(slug),
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  origin TEXT NOT NULL CHECK (origin IN ('voice', 'text')) DEFAULT 'text',
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')) DEFAULT 'pending',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS voice_preferences (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  preferred_engine TEXT NOT NULL CHECK (preferred_engine IN ('live', 'tts')) DEFAULT 'live',
  live_model TEXT NOT NULL DEFAULT 'gemini-3.8-live',
  tts_model TEXT NOT NULL DEFAULT 'gemini-3.8-flash-lite-tts',
  voice_name TEXT NOT NULL DEFAULT 'Charon',
  register TEXT NOT NULL DEFAULT 'normal',
  vocal_style_instruction TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS personality_config (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  version TEXT NOT NULL DEFAULT '1.0',
  humor_level INTEGER NOT NULL DEFAULT 8,
  sarcasm_level INTEGER NOT NULL DEFAULT 7,
  initiative_level INTEGER NOT NULL DEFAULT 5,
  region_tone TEXT NOT NULL DEFAULT 'Castellano peninsular norteño natural',
  allow_digital_props BOOLEAN NOT NULL DEFAULT TRUE,
  custom_notes TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS system_events (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  device_id TEXT,
  member_id TEXT,
  event_type TEXT NOT NULL,
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
