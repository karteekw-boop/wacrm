import { beforeEach, describe, expect, it, vi } from 'vitest'
const mock = vi.hoisted(() => ({ role: vi.fn(), from: vi.fn(), userFrom: vi.fn(), filters: [] as [string, unknown][], insert: vi.fn(), remove: vi.fn() }))
vi.mock('@/lib/auth/account', () => ({
  requireRole: mock.role,
  toErrorResponse: () => Response.json({ error: 'Denied' }, { status: 403 }),
}))
vi.mock('@/lib/flows/admin-client', () => ({ supabaseAdmin: () => ({ from: mock.from }) }))
import { GET, POST, DELETE } from './route'

const id = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
const draft = { display_name: 'Sales', phone_number_id: '123456789', waba_id: '987654321' }
function chain(table: string) {
  const b = {
    select: vi.fn(() => b),
    eq: vi.fn((key: string, value: unknown) => { mock.filters.push([key, value]); return b }),
    order: vi.fn(async () => ({ data: [{ id, ...draft, state: 'pending' }], error: null })),
    maybeSingle: vi.fn(async () => ({ data: table === 'whatsapp_channels' ? { id } : null, error: null })),
    single: vi.fn(async () => ({ data: { id, ...draft, state: 'pending' }, error: null })),
    insert: vi.fn((row: unknown) => { mock.insert(row); return b }),
    delete: vi.fn(() => { mock.remove(); return b }),
  }
  return b
}
const post = (body: unknown) => POST(new Request('http://localhost/api/whatsapp/channels', { method: 'POST', body: JSON.stringify(body) }))
beforeEach(() => {
  vi.clearAllMocks()
  mock.filters.length = 0
  mock.role.mockResolvedValue({ accountId: 'acct-1', supabase: { from: mock.userFrom } })
  mock.from.mockImplementation(chain)
  mock.userFrom.mockImplementation(chain)
})
describe('channel inventory route', () => {
  it('refuses non-admins before touching the service-role client', async () => {
    mock.role.mockRejectedValue(new Error('denied'))
    expect((await GET()).status).toBe(403)
    expect((await post(draft)).status).toBe(403)
    expect((await DELETE(new Request('http://localhost/api/whatsapp/channels?id=' + id))).status).toBe(403)
    expect(mock.from).not.toHaveBeenCalled()
  })
  it('returns scoped metadata with activation disabled', async () => {
    const res = await GET()
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ activationEnabled: false, pending: [{ id }] })
    expect(mock.filters).toContainEqual(['account_id', 'acct-1'])
    expect(mock.filters).toContainEqual(['state', 'pending'])
  })
  it('rejects caller-controlled account or activation state', async () => {
    expect((await post({ ...draft, state: 'legacy' })).status).toBe(400)
    expect((await post({ ...draft, account_id: 'other' })).status).toBe(400)
    expect(mock.insert).not.toHaveBeenCalled()
  })
  it('creates only pending metadata in the authenticated workspace', async () => {
    expect((await post(draft)).status).toBe(201)
    expect(mock.insert).toHaveBeenCalledWith({ ...draft, account_id: 'acct-1', state: 'pending', is_primary: false })
  })
  it('can remove only non-primary pending records in the current workspace', async () => {
    expect((await DELETE(new Request('http://localhost/api/whatsapp/channels?id=' + id))).status).toBe(200)
    expect(mock.filters).toEqual([['account_id', 'acct-1'], ['id', id], ['state', 'pending'], ['is_primary', false]])
    expect(mock.remove).toHaveBeenCalledOnce()
  })
})
