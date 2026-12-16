import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
function validId(value: unknown): value is string {
  return typeof value === 'string' && uuid.test(value)
}
function reply(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
}

export async function GET(request: Request) {
  try {
    const { accountId, supabase } = await requireRole('admin')
    const id = new URL(request.url).searchParams.get('channel_id')
    if (!validId(id)) return reply({ error: 'Invalid pending number.' }, 400)
    const db = supabaseAdmin()
    const { data: channel, error: channelError } = await db.from('whatsapp_channels')
      .select('id').eq('account_id', accountId).eq('id', id).eq('state', 'pending').eq('is_primary', false).maybeSingle()
    if (channelError) return reply({ error: 'Unable to load pending number.' }, 500)
    if (!channel) return reply({ error: 'Pending number not found.' }, 404)
    const [members, assignments] = await Promise.all([
      supabase.from('profiles').select('user_id,full_name,account_role').eq('account_id', accountId).in('account_role', ['agent', 'viewer']).order('full_name'),
      db.from('whatsapp_channel_assignments').select('user_id').eq('account_id', accountId).eq('channel_id', id),
    ])
    if (members.error || assignments.error) return reply({ error: 'Unable to load assignments.' }, 500)
    const selected = new Set((assignments.data ?? []).map(row => row.user_id))
    return reply({ members: (members.data ?? []).map(row => ({ ...row, assigned: selected.has(row.user_id) })), activationEnabled: false })
  } catch (error) { return toErrorResponse(error) }
}

export async function PUT(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    let value: unknown
    try { value = await request.json() } catch { return reply({ error: 'Invalid request.' }, 400) }
    if (!value || typeof value !== 'object' || Array.isArray(value)) return reply({ error: 'Invalid request.' }, 400)
    const body = value as Record<string, unknown>
    if (Object.keys(body).some(key => !['channel_id', 'member_user_id', 'assigned'].includes(key))
      || !validId(body.channel_id) || !validId(body.member_user_id) || typeof body.assigned !== 'boolean') {
      return reply({ error: 'Invalid assignment.' }, 400)
    }
    const { error } = await supabaseAdmin().rpc('set_pending_channel_assignment', {
      p_account_id: accountId, p_actor_user_id: userId, p_channel_id: body.channel_id,
      p_member_user_id: body.member_user_id, p_assigned: body.assigned,
    })
    if (error?.code === '42501') return reply({ error: 'Assignment not permitted.' }, 403)
    if (error?.code === 'P0002') return reply({ error: 'Pending number not found.' }, 404)
    if (error) return reply({ error: 'Unable to save assignment.' }, 500)
    return reply({ assigned: body.assigned, activationEnabled: false })
  } catch (error) { return toErrorResponse(error) }
}
