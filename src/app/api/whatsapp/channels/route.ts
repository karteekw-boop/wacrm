import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { parseChannelDraft } from '@/lib/whatsapp/channel-policy'

const headers = { 'Cache-Control': 'no-store' }
const columns = 'id, phone_number_id, waba_id, display_name, state, is_primary'
function response(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers })
}

// Admin-only metadata registry. Deliberately no credential collection,
// Meta calls or activation. The legacy configuration remains authoritative.
export async function GET() {
  try {
    const { accountId, supabase } = await requireRole('admin')
    const db = supabaseAdmin()
    const [legacy, staged] = await Promise.all([
      supabase.from('whatsapp_config').select('phone_number_id,waba_id,status').eq('account_id', accountId).maybeSingle(),
      db.from('whatsapp_channels').select(columns).eq('account_id', accountId).eq('state', 'pending').order('created_at'),
    ])
    if (legacy.error || staged.error) return response({ error: 'Unable to load WhatsApp numbers.' }, 500)
    return response({ primary: legacy.data ?? null, pending: staged.data ?? [], activationEnabled: false })
  } catch (err) { return toErrorResponse(err) }
}

export async function POST(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    let body: unknown
    try { body = await request.json() } catch { return response({ error: 'Invalid request.' }, 400) }
    const draft = parseChannelDraft(body)
    if (!draft) return response({ error: 'Enter a valid name, Meta Phone Number ID and WABA ID.' }, 400)
    const db = supabaseAdmin()
    const { data: existing, error: lookupError } = await db.from('whatsapp_config').select('id').eq('account_id', accountId).eq('phone_number_id', draft.phone_number_id).maybeSingle()
    if (lookupError) return response({ error: 'Unable to check number availability.' }, 500)
    if (existing) return response({ error: 'This number is already configured.' }, 409)
    const { data, error } = await db.from('whatsapp_channels').insert({ ...draft, account_id: accountId, state: 'pending', is_primary: false }).select(columns).single()
    if (error?.code === '23505') return response({ error: 'This number is already registered in the channel inventory.' }, 409)
    if (error || !data) return response({ error: 'Unable to save number.' }, 500)
    return response({ channel: data, activationEnabled: false }, 201)
  } catch (err) { return toErrorResponse(err) }
}

export async function DELETE(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const id = new URL(request.url).searchParams.get('id')
    if (!id || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return response({ error: 'Invalid number reference.' }, 400)
    const { data, error } = await supabaseAdmin().from('whatsapp_channels').delete().eq('account_id', accountId).eq('id', id).eq('state', 'pending').eq('is_primary', false).select('id').maybeSingle()
    if (error) return response({ error: 'Unable to remove number.' }, 500)
    if (!data) return response({ error: 'Pending number not found.' }, 404)
    return response({ success: true })
  } catch (err) { return toErrorResponse(err) }
}
