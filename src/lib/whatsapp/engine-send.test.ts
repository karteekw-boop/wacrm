import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { resolveEngineRecipient } from './engine-send'

function fixture(actualContact: string) {
  const predicates: Record<string, unknown> = {}
  const db = { from(table: string) {
    const builder = {
      select: vi.fn(() => builder),
      eq: vi.fn((key: string, value: unknown) => { if (table === 'conversations') predicates[key] = value; return builder }),
      maybeSingle: vi.fn(async () => ({
        data: table === 'contacts' ? { id: 'contact-a', phone: '15551234567', wa_user_id: null } :
          predicates.id === 'conversation-a' && predicates.account_id === 'workspace-a' &&
          (!predicates.contact_id || predicates.contact_id === actualContact) ? { id: 'conversation-a' } : null,
        error: null,
      })),
    }
    return builder
  }} as unknown as SupabaseClient
  return { db, predicates }
}
const args = { accountId: 'workspace-a', conversationId: 'conversation-a', contactId: 'contact-a' }
describe('engine recipient binding', () => {
  it('requires the conversation to match the exact contact, not merely the workspace', async () => {
    const { db, predicates } = fixture('contact-b')
    await expect(resolveEngineRecipient(db, args)).rejects.toThrow()
    expect(predicates).toMatchObject({ id: args.conversationId, account_id: args.accountId, contact_id: args.contactId })
  })
  it('accepts the correct contact and conversation pair', async () => {
    const { db } = fixture('contact-a')
    expect((await resolveEngineRecipient(db, args)).contact.id).toBe('contact-a')
  })
})
