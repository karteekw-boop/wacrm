-- ABAX Connect: additive, non-routing multi-number foundation.
-- This does not enable secondary numbers or change legacy whatsapp_config.
-- No credentials are copied. Historical traffic remains unassigned until
-- the routing cutover can establish its channel safely.
CREATE TABLE IF NOT EXISTS public.whatsapp_channels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  phone_number_id text NOT NULL CHECK (length(btrim(phone_number_id)) > 0),
  waba_id text,
  display_name text NOT NULL DEFAULT 'Business WhatsApp',
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','legacy','retired')),
  is_primary boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, id),
  UNIQUE (account_id, phone_number_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_whatsapp_channels_primary
  ON public.whatsapp_channels(account_id) WHERE is_primary AND state <> 'retired';
CREATE UNIQUE INDEX IF NOT EXISTS uq_whatsapp_channels_nonretired_phone
  ON public.whatsapp_channels(phone_number_id) WHERE state <> 'retired';

INSERT INTO public.whatsapp_channels (account_id, phone_number_id, waba_id, state, is_primary)
SELECT account_id, phone_number_id, waba_id, 'legacy', true
FROM public.whatsapp_config
WHERE account_id IS NOT NULL AND length(btrim(phone_number_id)) > 0
ON CONFLICT (account_id, phone_number_id) DO NOTHING;

-- Composite keys prevent any future server-side link across workspaces.
CREATE UNIQUE INDEX IF NOT EXISTS uq_conversations_account_id_id
  ON public.conversations(account_id,id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_broadcasts_account_id_id
  ON public.broadcasts(account_id,id);

CREATE TABLE IF NOT EXISTS public.whatsapp_channel_conversations (
  conversation_id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  channel_id uuid NOT NULL,
  FOREIGN KEY (account_id, conversation_id)
    REFERENCES public.conversations(account_id,id) ON DELETE CASCADE,
  FOREIGN KEY (account_id, channel_id)
    REFERENCES public.whatsapp_channels(account_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX IF NOT EXISTS idx_whatsapp_channel_conversations_channel
  ON public.whatsapp_channel_conversations(account_id,channel_id);

CREATE TABLE IF NOT EXISTS public.whatsapp_channel_broadcasts (
  broadcast_id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  channel_id uuid NOT NULL,
  FOREIGN KEY (account_id,broadcast_id)
    REFERENCES public.broadcasts(account_id,id) ON DELETE CASCADE,
  FOREIGN KEY (account_id,channel_id)
    REFERENCES public.whatsapp_channels(account_id,id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX IF NOT EXISTS idx_whatsapp_channel_broadcasts_channel
  ON public.whatsapp_channel_broadcasts(account_id,channel_id);

-- Assignment records are not authorization by themselves: the future
-- server resolver MUST also check the user's current workspace membership.
CREATE TABLE IF NOT EXISTS public.whatsapp_channel_assignments (
  account_id uuid NOT NULL,
  channel_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (channel_id,user_id),
  FOREIGN KEY (account_id,channel_id)
    REFERENCES public.whatsapp_channels(account_id,id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_whatsapp_channel_assignments_user
  ON public.whatsapp_channel_assignments(account_id,user_id);

-- Fail closed: no client access until authorization and routing land.
ALTER TABLE public.whatsapp_channels ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_channel_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_channel_broadcasts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_channel_assignments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.whatsapp_channels, public.whatsapp_channel_conversations,
  public.whatsapp_channel_broadcasts, public.whatsapp_channel_assignments
  FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.whatsapp_channels,
  public.whatsapp_channel_conversations, public.whatsapp_channel_broadcasts,
  public.whatsapp_channel_assignments TO service_role;
