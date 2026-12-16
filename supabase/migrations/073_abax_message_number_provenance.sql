-- Record the number used by new message writers. Do not infer historical number identity.
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS business_phone_number_id text;
CREATE INDEX IF NOT EXISTS idx_messages_business_number_wamid
  ON public.messages(business_phone_number_id,message_id) WHERE business_phone_number_id IS NOT NULL;
