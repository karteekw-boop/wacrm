import { describe, expect, it } from 'vitest'
import type { Message } from '@/types'
import { ALL_NUMBERS, UNKNOWN_NUMBER, numberFilterKey, recordedNumberOptions, filterMessagesByRecordedNumber } from './recorded-number-filter'
const message = (id: string, business_phone_number_id?: string | null): Message => ({ id, business_phone_number_id, conversation_id: 'c', sender_type: 'customer', content_type: 'text', status: 'delivered', created_at: '2026-12-16T00:00:00Z' } as Message)
const history = [message('a','one'),message('b','two'),message('c',null),message('d','one'),message('temp-1'),message('e')]
describe('recorded number history filter', () => {
  it('offers each recorded number once, never guessing older number identity', () => {
    expect(recordedNumberOptions(history)).toEqual(['one','two'])
  })
  it('retains all messages including optimistic entries in the unfiltered view', () => {
    expect(filterMessagesByRecordedNumber(history, ALL_NUMBERS)).toBe(history)
  })
  it('selects the exact recorded number without losing chronological order', () => {
    expect(filterMessagesByRecordedNumber(history,numberFilterKey('one')).map(m => m.id)).toEqual(['a','d'])
  })
  it('groups unknown history without including in-flight messages', () => {
    expect(filterMessagesByRecordedNumber(history,UNKNOWN_NUMBER).map(m => m.id)).toEqual(['c','e'])
  })
  it('does not silently fall back to all messages for an invalid selection', () => {
    expect(filterMessagesByRecordedNumber(history,'bad')).toEqual([])
  })
})
