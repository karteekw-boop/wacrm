import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { matchesPrimarySender, verifyRequestedPrimarySender } from './primary-sender'

describe('primary sender compatibility gate', () => {
  it.each([undefined, '123'])('allows legacy or exact sender: %s', requested => {
    expect(matchesPrimarySender(requested, '123')).toBe(true)
  })
  it.each([null, '', 123, '456', ' 123', {}])('rejects invalid or different sender: %o', requested => {
    expect(matchesPrimarySender(requested, '123')).toBe(false)
  })
  it('scopes explicit sender lookup to the authenticated workspace', async () => {
    const query = { select: vi.fn(), eq: vi.fn(), maybeSingle: vi.fn(async () => ({ data: { phone_number_id: '123' }, error: null })) }
    query.select.mockReturnValue(query)
    query.eq.mockReturnValue(query)
    const db = { from: vi.fn(() => query) } as unknown as SupabaseClient
    expect(await verifyRequestedPrimarySender(db, 'workspace-a', '123')).toBe(true)
    expect(query.eq).toHaveBeenCalledWith('account_id', 'workspace-a')
    expect(await verifyRequestedPrimarySender(db, 'workspace-a', '456')).toBe(false)
  })
  it('does not look up credentials for legacy or malformed selections', async () => {
    const from = vi.fn()
    const db = { from } as unknown as SupabaseClient
    expect(await verifyRequestedPrimarySender(db, 'a', undefined)).toBe(true)
    expect(await verifyRequestedPrimarySender(db, 'a', null)).toBe(false)
    expect(from).not.toHaveBeenCalled()
  })
})
