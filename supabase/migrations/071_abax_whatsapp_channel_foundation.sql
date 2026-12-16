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
CREATE UNIQUE INDEX IF NOT EXISTS uq_whatsapp_channels_legacy_phone
  ON public.whatsapp_channels(phone_number_id) WHERE state = 'legacy';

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

-- Retain account lifecycle protection when a workspace contains channel data.
CREATE OR REPLACE FUNCTION public.redeem_invitation(
  p_token_hash TEXT
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_inv account_invitations%ROWTYPE;
  v_old_account_id UUID;
  v_old_account_owner UUID;
  v_has_other_members BOOLEAN;
  v_has_data BOOLEAN;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_inv
  FROM account_invitations
  WHERE token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invitation not found' USING ERRCODE = '22023';
  END IF;
  IF v_inv.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Invitation has already been redeemed'
      USING ERRCODE = '22023';
  END IF;
  IF v_inv.expires_at <= NOW() THEN
    RAISE EXCEPTION 'Invitation has expired' USING ERRCODE = '22023';
  END IF;

  SELECT p.account_id, a.owner_user_id
  INTO v_old_account_id, v_old_account_owner
  FROM profiles p
  JOIN accounts a ON a.id = p.account_id
  WHERE p.user_id = v_caller_id
  FOR UPDATE OF p, a;

  IF v_old_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no profile' USING ERRCODE = '42501';
  END IF;

  IF v_old_account_id = v_inv.account_id THEN
    RAISE EXCEPTION 'You are already a member of this account'
      USING ERRCODE = '23505';
  END IF;

  IF v_old_account_owner <> v_caller_id THEN
    RAISE EXCEPTION 'You are already in a shared account; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM profiles
    WHERE account_id = v_old_account_id
      AND user_id <> v_caller_id
  ) INTO v_has_other_members;

  IF v_has_other_members THEN
    RAISE EXCEPTION 'Your account has other members; remove them or transfer ownership before joining another account'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM contacts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM conversations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM broadcasts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_logs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_pending_executions WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flows WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flow_runs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM pipelines WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM deals WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM message_templates WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM tags WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM custom_fields WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM contact_notes WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM whatsapp_config WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM whatsapp_channels WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM whatsapp_channel_conversations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM whatsapp_channel_broadcasts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM whatsapp_channel_assignments WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM api_keys WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM webhook_endpoints WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM quick_replies WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM notifications WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_configs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_documents WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_chunks WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_usage_log WHERE account_id = v_old_account_id
    LIMIT 1
  ) INTO v_has_data;

  IF v_has_data THEN
    RAISE EXCEPTION 'Your account already contains data; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  UPDATE profiles
  SET account_id = v_inv.account_id,
      account_role = v_inv.role
  WHERE user_id = v_caller_id;

  UPDATE account_invitations
  SET accepted_at = NOW(),
      accepted_by_user_id = v_caller_id
  WHERE id = v_inv.id;

  DELETE FROM accounts WHERE id = v_old_account_id;

  RETURN v_inv.account_id;
END;
$$;

ALTER FUNCTION public.redeem_invitation(TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.redeem_invitation(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.redeem_invitation(TEXT) TO authenticated;

-- Pending assignments must always belong to a current workspace member.
CREATE UNIQUE INDEX IF NOT EXISTS uq_profiles_account_user
  ON public.profiles(account_id,user_id);
ALTER TABLE public.whatsapp_channel_assignments
  ADD CONSTRAINT whatsapp_channel_assignment_current_member
  FOREIGN KEY (account_id,user_id) REFERENCES public.profiles(account_id,user_id)
  ON DELETE CASCADE;

-- Account membership operations already run through privileged RPCs.
-- Revoke stale assignments before a member moves or changes role, so
-- a later return to the workspace cannot silently restore old access.
CREATE OR REPLACE FUNCTION public.abax_clear_channel_assignments_on_membership_change()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.account_id IS DISTINCT FROM OLD.account_id
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.account_role IS DISTINCT FROM OLD.account_role THEN
    DELETE FROM public.whatsapp_channel_assignments
    WHERE account_id = OLD.account_id AND user_id = OLD.user_id;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.abax_clear_channel_assignments_on_membership_change() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS abax_clear_channel_assignments ON public.profiles;
CREATE TRIGGER abax_clear_channel_assignments
  BEFORE UPDATE OF account_id,user_id,account_role ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.abax_clear_channel_assignments_on_membership_change();

-- Server-only. Check the administrator and target again under row locks
-- rather than trusting stale request context. Pending assignment is not
-- authorization to send or read messages.
CREATE OR REPLACE FUNCTION public.set_pending_channel_assignment(
  p_account_id uuid, p_actor_user_id uuid, p_channel_id uuid,
  p_member_user_id uuid, p_assigned boolean
) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
BEGIN
  IF p_assigned IS NULL THEN
    RAISE EXCEPTION 'Assignment state required' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.profiles
    WHERE user_id IN (p_actor_user_id,p_member_user_id)
    ORDER BY user_id FOR UPDATE;
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles WHERE user_id=p_actor_user_id
    AND account_id=p_account_id AND account_role IN ('admin','owner')
  ) OR NOT EXISTS (
    SELECT 1 FROM public.profiles WHERE user_id=p_member_user_id
    AND account_id=p_account_id AND account_role IN ('agent','viewer')
  ) THEN
    RAISE EXCEPTION 'Assignment not permitted' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.whatsapp_channels WHERE id=p_channel_id
    AND account_id=p_account_id AND state='pending' AND NOT is_primary FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pending number not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_assigned THEN
    INSERT INTO public.whatsapp_channel_assignments(account_id,channel_id,user_id)
    VALUES(p_account_id,p_channel_id,p_member_user_id) ON CONFLICT DO NOTHING;
  ELSE
    DELETE FROM public.whatsapp_channel_assignments
    WHERE account_id=p_account_id AND channel_id=p_channel_id AND user_id=p_member_user_id;
  END IF;
  RETURN p_assigned;
END;
$$;
REVOKE ALL ON FUNCTION public.set_pending_channel_assignment(uuid,uuid,uuid,uuid,boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_pending_channel_assignment(uuid,uuid,uuid,uuid,boolean) TO service_role;
