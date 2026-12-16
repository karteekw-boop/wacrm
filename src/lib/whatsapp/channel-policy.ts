// Staged channel validation. Do not accept credentials or client-controlled state.
export interface ChannelDraft {
  display_name: string
  phone_number_id: string
  waba_id: string
}
export function parseChannelDraft(value: unknown): ChannelDraft | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const row = value as Record<string, unknown>
  if (Object.keys(row).some(key => !['display_name', 'phone_number_id', 'waba_id'].includes(key))) return null
  if (typeof row.display_name !== 'string' || typeof row.phone_number_id !== 'string' || typeof row.waba_id !== 'string') return null
  const name = row.display_name.trim()
  const phone = row.phone_number_id.trim()
  const waba = row.waba_id.trim()
  if (!name || name.length > 80 || !/^\d{1,32}$/.test(phone) || !/^\d{1,32}$/.test(waba)) return null
  return { display_name: name, phone_number_id: phone, waba_id: waba }
}
