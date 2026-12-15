import { describe, expect, it } from 'vitest'
import { parseChannelDraft } from './channel-policy'

const draft = { display_name: ' Sales ', phone_number_id: '123456789', waba_id: '987654321' }
describe('staged WhatsApp channels', () => {
  it('normalizes metadata without accepting credentials', () => {
    expect(parseChannelDraft(draft)).toEqual({ ...draft, display_name: 'Sales' })
  })
  it.each([{ state: 'legacy' }, { is_primary: true }, { account_id: 'other' }, { access_token: 'secret' }])('rejects privileged fields: %o', (patch) => {
    expect(parseChannelDraft({ ...draft, ...patch })).toBeNull()
  })
  it.each([null, [], {}, { ...draft, phone_number_id: '+971555123456' }, { ...draft, waba_id: '' }, { ...draft, display_name: ' ' }])('rejects invalid metadata: %o', (input) => {
    expect(parseChannelDraft(input)).toBeNull()
  })
})
