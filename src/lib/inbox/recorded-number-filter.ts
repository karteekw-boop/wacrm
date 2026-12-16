import type { Message } from '@/types'
import { isTempMessage } from './optimistic-messages'

export const ALL_NUMBERS = 'all'
export const UNKNOWN_NUMBER = 'unknown'
export const numberFilterKey = (id: string) => 'number:' + id

export function recordedNumberOptions(messages: readonly Message[]): string[] {
  return [...new Set(messages.filter(m => !isTempMessage(m) && !!m.business_phone_number_id).map(m => m.business_phone_number_id!))].sort()
}

/** Display-only filter. Never use this to authorize or select a sender. */
export function filterMessagesByRecordedNumber(messages: Message[], filter: string): Message[] {
  if (filter === ALL_NUMBERS) return messages
  if (filter === UNKNOWN_NUMBER) return messages.filter(m => !isTempMessage(m) && !m.business_phone_number_id)
  if (!filter.startsWith('number:')) return []
  const number = filter.slice('number:'.length)
  return number ? messages.filter(m => !isTempMessage(m) && m.business_phone_number_id === number) : []
}
