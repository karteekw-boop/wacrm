import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { resolveEngineRecipient, persistBotMessage } from './engine-send'
const applyPending = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => []))
vi.mock('@/lib/whatsapp/message-status-sync', () => ({ applyPendingMessageStatuses: applyPending }))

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

describe('bot message receipt recovery', () => {
  function database() {
    const insert = vi.fn(async (_row: unknown) => ({ error: null }))
    const update = vi.fn(() => ({ eq: () => ({ eq: async () => ({ error: null }) }) }))
    const db = { from: (table: string) => table === 'messages' ? { insert } : { update } } as unknown as SupabaseClient
    return { db, insert, update }
  }
  it('pins server-owned identity and applies only its own number receipts', async () => {
    const { db, insert, update } = database()
    await persistBotMessage(db, { accountId: 'a', conversationId: 'c', phoneNumberId: 'pn', row: { message_id: 'wamid.bot', sender_type: 'customer', conversation_id: 'forged' }, lastMessageText: 'hello' })
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ conversation_id: 'c', sender_type: 'bot', business_phone_number_id: 'pn' }))
    expect(applyPending).toHaveBeenCalledWith(db, 'a', 'wamid.bot', 'pn')
    expect(update).toHaveBeenCalled()
  })
  it('does not fail a completed send when receipt recovery throws', async () => {
    const { db, update } = database()
    applyPending.mockRejectedValueOnce(new Error('temporary lookup failure'))
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      await expect(persistBotMessage(db, { accountId: 'a', conversationId: 'c', phoneNumberId: 'pn', row: { message_id: 'wamid.bot' }, lastMessageText: 'hello' })).resolves.toBeUndefined()
      expect(update).toHaveBeenCalled()
    } finally { log.mockRestore() }
  })
})
