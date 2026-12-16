-- Preserve legacy queued receipts without guessing the original number.
ALTER TABLE public.pending_message_statuses ADD COLUMN IF NOT EXISTS business_phone_number_id text NOT NULL DEFAULT '';
ALTER TABLE public.pending_message_statuses DROP CONSTRAINT IF EXISTS pending_message_statuses_account_wamid_status_key;
ALTER TABLE public.pending_message_statuses ADD CONSTRAINT pending_message_statuses_number_wamid_status_key
  UNIQUE(account_id,business_phone_number_id,wamid,status);
