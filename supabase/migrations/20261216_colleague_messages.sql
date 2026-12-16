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
