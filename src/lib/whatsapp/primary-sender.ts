import type { SupabaseClient } from '@supabase/supabase-js'

// Compatibility gate until all channel-aware routes are ready. An omitted
// sender preserves legacy behaviour; an explicit sender MUST match the
// current primary. Never translate a rejected selection into another send.
export const PRIMARY_SENDER_MISMATCH = 'The requested WhatsApp sender is not the current primary connection. Additional numbers are not enabled.'

export function matchesPrimarySender(requested: unknown, actual: unknown): boolean {
  return requested === undefined || (
    typeof requested === 'string' && requested.length > 0 &&
    typeof actual === 'string' && requested === actual
  )
}

export async function verifyRequestedPrimarySender(
  db: SupabaseClient,
  accountId: string,
  requested: unknown,
): Promise<boolean> {
  if (requested === undefined) return true
  if (typeof requested !== 'string' || !requested) return false
  const { data, error } = await db.from('whatsapp_config')
    .select('phone_number_id').eq('account_id', accountId).maybeSingle()
  return !error && !!data && matchesPrimarySender(requested, data.phone_number_id)
}
