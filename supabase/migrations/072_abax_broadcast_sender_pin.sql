-- Persist the sender chosen at campaign creation; do NOT guess the
-- original sender of historical campaigns. NULL means review required.
ALTER TABLE public.broadcasts ADD COLUMN IF NOT EXISTS sender_phone_number_id text;

CREATE OR REPLACE FUNCTION public.pin_broadcast_sender()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE
  v_sender text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.sender_phone_number_id IS DISTINCT FROM OLD.sender_phone_number_id
       OR NEW.account_id IS DISTINCT FROM OLD.account_id THEN
      RAISE EXCEPTION 'Campaign sender and workspace are immutable' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  SELECT w.phone_number_id INTO v_sender
    FROM public.whatsapp_config w WHERE w.account_id = NEW.account_id;
  IF NEW.sender_phone_number_id IS NOT NULL
     AND NEW.sender_phone_number_id IS DISTINCT FROM v_sender THEN
    RAISE EXCEPTION 'Campaign sender no longer matches the primary' USING ERRCODE = '23514';
  END IF;
  NEW.sender_phone_number_id := v_sender;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.pin_broadcast_sender() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS abax_pin_broadcast_sender ON public.broadcasts;
CREATE TRIGGER abax_pin_broadcast_sender
  BEFORE INSERT OR UPDATE OF sender_phone_number_id, account_id ON public.broadcasts
  FOR EACH ROW EXECUTE FUNCTION public.pin_broadcast_sender();

-- Lock the configured sender during the atomic parent/recipient insert.
-- The legacy RPC remains available for compatibility; the API uses this
-- wrapper so a config edit between planning and creation rolls back.
CREATE OR REPLACE FUNCTION public.create_broadcast_with_sender(
  p_account_id uuid, p_user_id uuid, p_name text, p_template_name text,
  p_template_language text, p_total_recipients integer, p_contact_ids uuid[],
  p_template_params jsonb, p_sender_phone_number_id text
) RETURNS TABLE(broadcast_id uuid, recipient_id uuid, contact_id uuid)
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE
  v_sender text;
BEGIN
  SELECT w.phone_number_id INTO v_sender
    FROM public.whatsapp_config w WHERE w.account_id = p_account_id FOR SHARE;
  IF v_sender IS NULL OR p_sender_phone_number_id IS DISTINCT FROM v_sender THEN
    RAISE EXCEPTION 'Campaign sender no longer matches the primary' USING ERRCODE = '23514';
  END IF;
  RETURN QUERY SELECT * FROM public.create_broadcast_with_recipients(
    p_account_id, p_user_id, p_name, p_template_name, p_template_language,
    p_total_recipients, p_contact_ids, p_template_params
  );
END;
$$;
REVOKE ALL ON FUNCTION public.create_broadcast_with_sender(uuid,uuid,text,text,text,integer,uuid[],jsonb,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_broadcast_with_sender(uuid,uuid,text,text,text,integer,uuid[],jsonb,text) TO service_role;
