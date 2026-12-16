import { beforeEach, describe, expect, it, vi } from 'vitest'
const mock = vi.hoisted(() => ({ role: vi.fn(), rpc: vi.fn(), from: vi.fn() }))
vi.mock('@/lib/auth/account', () => ({
  requireRole: mock.role,
  toErrorResponse: () => Response.json({ error: 'Denied' }, { status: 403 }),
}))
vi.mock('@/lib/flows/admin-client', () => ({ supabaseAdmin: () => ({ rpc: mock.rpc, from: mock.from }) }))
import { GET, PUT } from './route'
const channel = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
const member = 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff'
const body = { channel_id: channel, member_user_id: member, assigned: true }
const put = (value: unknown) => PUT(new Request('http://localhost/api/whatsapp/channels/assignments', { method: 'PUT', body: JSON.stringify(value) }))
beforeEach(() => {
  vi.resetAllMocks()
  mock.role.mockResolvedValue({ accountId: 'account-a', userId: 'admin-a' })
  mock.rpc.mockResolvedValue({ error: null })
})
describe('pending channel assignments', () => {
  it('denies non-admin callers before using the privileged database', async () => {
    mock.role.mockRejectedValue(new Error('denied'))
    expect((await put(body)).status).toBe(403)
    expect((await GET(new Request('http://localhost/?channel_id=' + channel))).status).toBe(403)
    expect(mock.rpc).not.toHaveBeenCalled()
    expect(mock.from).not.toHaveBeenCalled()
  })
  it('rejects forged workspace, actor, state, or malformed IDs', async () => {
    for (const value of [{ ...body, account_id: 'other' }, { ...body, user_id: 'other' }, { ...body, assigned: 'yes' }, { ...body, channel_id: 'invalid' }]) {
      expect((await put(value)).status).toBe(400)
    }
    expect(mock.rpc).not.toHaveBeenCalled()
  })
  it('uses server-derived administrator and workspace and keeps activation disabled', async () => {
    const result = await put(body)
    expect(result.status).toBe(200)
    expect(await result.json()).toEqual({ assigned: true, activationEnabled: false })
    expect(mock.rpc).toHaveBeenCalledWith('set_pending_channel_assignment', {
      p_account_id: 'account-a', p_actor_user_id: 'admin-a', p_channel_id: channel, p_member_user_id: member, p_assigned: true,
    })
  })
  it('rejects expired membership or foreign member', async () => {
    mock.rpc.mockResolvedValue({ error: { code: '42501' } })
    expect((await put(body)).status).toBe(403)
  })
  it('rejects foreign or no-longer-pending channels', async () => {
    mock.rpc.mockResolvedValue({ error: { code: 'P0002' } })
    expect((await put(body)).status).toBe(404)
  })
})
