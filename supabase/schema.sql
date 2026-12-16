-- =============================================================================
-- SOCIO - Esquema completo para Supabase (PostgreSQL)
-- Ejecuta este script una vez en el SQL Editor de tu proyecto Supabase.
-- Incluye las 18 tablas (grupo, miembros, memoria colectiva/privada,
-- dispositivos, conversaciones, configuración y biblioteca SVG/animaciones).
-- =============================================================================

-- 1. groups
CREATE TABLE IF NOT EXISTS public.groups (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. members
CREATE TABLE IF NOT EXISTS public.members (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL,
  nickname TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('member', 'admin')) DEFAULT 'member',
  status TEXT NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. user_profiles
CREATE TABLE IF NOT EXISTS public.user_profiles (
  member_id TEXT PRIMARY KEY REFERENCES public.members(id) ON DELETE CASCADE,
  bio TEXT NOT NULL DEFAULT '',
  preferences_json TEXT NOT NULL DEFAULT '{}',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. devices
CREATE TABLE IF NOT EXISTS public.devices (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('web_mobile', 'web_desktop', 'waveshare_esp32s3')),
  firmware_version TEXT,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  is_active_audio_output INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. device_sessions
CREATE TABLE IF NOT EXISTS public.device_sessions (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL REFERENCES public.devices(id) ON DELETE CASCADE,
  member_id TEXT REFERENCES public.members(id) ON DELETE SET NULL,
  connection_type TEXT NOT NULL CHECK (connection_type IN ('http', 'ws_live', 'esp32_ws')),
  state TEXT NOT NULL DEFAULT 'active',
  gemini_session_handle TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ended_at TIMESTAMPTZ
);

-- 6. conversations
CREATE TABLE IF NOT EXISTS public.conversations (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
  member_id TEXT REFERENCES public.members(id) ON DELETE SET NULL,
  scope TEXT NOT NULL CHECK (scope IN ('collective', 'private')) DEFAULT 'collective',
  title TEXT NOT NULL DEFAULT 'Charla con SOCIO',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. messages
CREATE TABLE IF NOT EXISTS public.messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  member_id TEXT REFERENCES public.members(id) ON DELETE SET NULL,
  device_id TEXT REFERENCES public.devices(id) ON DELETE SET NULL,
  sender TEXT NOT NULL CHECK (sender IN ('user', 'socio', 'system')),
  text TEXT NOT NULL,
  expression TEXT,
  register TEXT,
  audio_played INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. memory_categories
CREATE TABLE IF NOT EXISTS public.memory_categories (
  slug TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  description TEXT NOT NULL,
  default_scope TEXT NOT NULL CHECK (default_scope IN ('collective', 'private'))
);

-- 9. memories
CREATE TABLE IF NOT EXISTS public.memories (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
  owner_member_id TEXT REFERENCES public.members(id) ON DELETE SET NULL,
  attributed_member_id TEXT REFERENCES public.members(id) ON DELETE SET NULL,
  category_slug TEXT NOT NULL REFERENCES public.memory_categories(slug),
  scope TEXT NOT NULL CHECK (scope IN ('collective', 'private')),
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  embedding_json TEXT NOT NULL DEFAULT '[]',
  origin TEXT NOT NULL CHECK (origin IN ('voice', 'text', 'manual')) DEFAULT 'text',
  confidence DOUBLE PRECISION NOT NULL DEFAULT 0.9,
  status TEXT NOT NULL CHECK (status IN ('confirmed', 'forgotten', 'superseded')) DEFAULT 'confirmed',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 10. memory_permissions
CREATE TABLE IF NOT EXISTS public.memory_permissions (
  id TEXT PRIMARY KEY,
  memory_id TEXT NOT NULL REFERENCES public.memories(id) ON DELETE CASCADE,
  member_id TEXT REFERENCES public.members(id) ON DELETE CASCADE,
  can_read INTEGER NOT NULL DEFAULT 1,
  can_edit INTEGER NOT NULL DEFAULT 1,
  can_delete INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 11. consent_records
CREATE TABLE IF NOT EXISTS public.consent_records (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
  member_id TEXT REFERENCES public.members(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  granted INTEGER NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 12. pending_memories
CREATE TABLE IF NOT EXISTS public.pending_memories (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
  requested_by_member_id TEXT NOT NULL REFERENCES public.members(id) ON DELETE CASCADE,
  attributed_member_id TEXT REFERENCES public.members(id) ON DELETE SET NULL,
  proposed_scope TEXT NOT NULL CHECK (proposed_scope IN ('collective', 'private')),
  category_slug TEXT NOT NULL REFERENCES public.memory_categories(slug),
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  origin TEXT NOT NULL CHECK (origin IN ('voice', 'text')) DEFAULT 'text',
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')) DEFAULT 'pending',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ
);

-- 13. voice_preferences
CREATE TABLE IF NOT EXISTS public.voice_preferences (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
  preferred_engine TEXT NOT NULL CHECK (preferred_engine IN ('live', 'tts')) DEFAULT 'live',
  live_model TEXT NOT NULL DEFAULT 'gemini-3.8-live',
  tts_model TEXT NOT NULL DEFAULT 'gemini-3.8-flash-lite-tts',
  voice_name TEXT NOT NULL DEFAULT 'Charon',
  register TEXT NOT NULL DEFAULT 'normal',
  vocal_style_instruction TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 14. personality_config
CREATE TABLE IF NOT EXISTS public.personality_config (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
  version TEXT NOT NULL DEFAULT '1.0',
  humor_level INTEGER NOT NULL DEFAULT 8,
  sarcasm_level INTEGER NOT NULL DEFAULT 7,
  initiative_level INTEGER NOT NULL DEFAULT 5,
  region_tone TEXT NOT NULL DEFAULT 'Castellano peninsular norteño natural',
  allow_digital_props INTEGER NOT NULL DEFAULT 1,
  custom_notes TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 15. system_events
CREATE TABLE IF NOT EXISTS public.system_events (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
  device_id TEXT,
  member_id TEXT,
  event_type TEXT NOT NULL,
  payload_json TEXT NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 16. object_assets
CREATE TABLE IF NOT EXISTS public.object_assets (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  svg_markup TEXT NOT NULL,
  anchor_x DOUBLE PRECISION NOT NULL DEFAULT 50,
  anchor_y DOUBLE PRECISION NOT NULL DEFAULT 50,
  default_scale DOUBLE PRECISION NOT NULL DEFAULT 1,
  grip_style TEXT NOT NULL DEFAULT 'none',
  origin TEXT NOT NULL CHECK (origin IN ('builtin', 'ai_generated')) DEFAULT 'ai_generated',
  version INTEGER NOT NULL DEFAULT 1,
  validated INTEGER NOT NULL DEFAULT 1,
  usage_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 17. animation_library
CREATE TABLE IF NOT EXISTS public.animation_library (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  object_slug TEXT,
  hand_grip TEXT NOT NULL DEFAULT 'none',
  entry_edge TEXT NOT NULL DEFAULT 'right',
  duration_ms INTEGER NOT NULL DEFAULT 3200,
  interruptible INTEGER NOT NULL DEFAULT 1,
  keyframes_json TEXT NOT NULL,
  sound_cues_json TEXT NOT NULL DEFAULT '[]',
  trigger_intents_json TEXT NOT NULL DEFAULT '[]',
  responses_json TEXT NOT NULL DEFAULT '[]',
  version INTEGER NOT NULL DEFAULT 1,
  origin TEXT NOT NULL CHECK (origin IN ('builtin', 'ai_generated')) DEFAULT 'ai_generated',
  validated INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL CHECK (status IN ('active', 'retired')) DEFAULT 'active',
  usage_count INTEGER NOT NULL DEFAULT 0,
  failure_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 18. animation_diagnostics
CREATE TABLE IF NOT EXISTS public.animation_diagnostics (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
  animation_slug TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('validated', 'executed', 'failed', 'retired')),
  details TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_memories_group_status ON public.memories(group_id, status);
CREATE INDEX IF NOT EXISTS idx_messages_conv_created ON public.messages(conversation_id, created_at);

-- Activar RLS en todas las tablas (el backend usa SUPABASE_SERVICE_ROLE_KEY, que omite RLS de forma segura)
ALTER TABLE public.groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.device_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.memory_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.memories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.memory_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.consent_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pending_memories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.voice_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.personality_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.system_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.object_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.animation_library ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.animation_diagnostics ENABLE ROW LEVEL SECURITY;

-- 19. member_credentials (usuario + contraseña para el login de cada colega; hash scrypt)
CREATE TABLE IF NOT EXISTS public.member_credentials (
  member_id TEXT PRIMARY KEY REFERENCES public.members(id) ON DELETE CASCADE,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE public.member_credentials ENABLE ROW LEVEL SECURITY;

-- 20. colleague_messages (chat entre colegas: sala 'global' y privados 'dm:<idA>:<idB>')
CREATE TABLE IF NOT EXISTS public.colleague_messages (
  id TEXT PRIMARY KEY,
  channel TEXT NOT NULL,
  sender_member_id TEXT REFERENCES public.members(id) ON DELETE SET NULL,
  sender_kind TEXT NOT NULL CHECK (sender_kind IN ('member', 'group', 'socio')) DEFAULT 'member',
  text TEXT NOT NULL CHECK (char_length(text) <= 1000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_colleague_messages_channel ON public.colleague_messages(channel, created_at DESC);
ALTER TABLE public.colleague_messages ENABLE ROW LEVEL SECURITY;
