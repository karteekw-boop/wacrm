import type { SupabaseClient } from '@supabase/supabase-js';

import { allowedPredecessors, isRecipientStatus } from '@/lib/broadcast-status';

export const BROADCAST_REPLY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

export interface RecipientStatusFailure {
  code: number;
  title: string;
  details: string | null;
}

export interface RecipientStatusEvent {
  whatsappMessageId: string;
  phoneNumberId?: string;
  status: string;
  occurredAt: string;
  failure: RecipientStatusFailure | null;
}

export type RecipientStatusOutcome = 'updated' | 'skipped' | 'error';

function failureMessage(failure: RecipientStatusFailure): string {
  return (
    `[${failure.code}] ${failure.title}` +
    (failure.details ? `: ${failure.details}` : '')
  );
}

export async function applyBroadcastRecipientStatus(
  db: SupabaseClient,
  accountId: string,
  event: RecipientStatusEvent
): Promise<RecipientStatusOutcome> {
  if (!isRecipientStatus(event.status)) return 'skipped';
  const predecessors = allowedPredecessors(event.status);
  if (predecessors.length === 0) return 'skipped';

  const update: Record<string, unknown> = { status: event.status };
  if (event.status === 'sent') update.sent_at = event.occurredAt;
  if (event.status === 'delivered') update.delivered_at = event.occurredAt;
  if (event.status === 'read') update.read_at = event.occurredAt;
  if (event.failure) update.error_message = failureMessage(event.failure);

  const { data: owned, error: lookupError } = await db
    .from('broadcast_recipients')
    .select('id, broadcasts!inner(account_id,sender_phone_number_id)')
    .eq('whatsapp_message_id', event.whatsappMessageId)
    .eq('broadcasts.account_id', accountId);

  if (lookupError) {
    console.error('Error finding broadcast recipient for status:', lookupError);
    return 'error';
  }
  const matching = (owned ?? []).filter(row => {
    const parent = Array.isArray(row.broadcasts) ? row.broadcasts[0] : row.broadcasts;
    return !event.phoneNumberId || !parent?.sender_phone_number_id || parent.sender_phone_number_id === event.phoneNumberId;
  });
  if (matching.length === 0) return 'skipped';

  const { data, error } = await db
    .from('broadcast_recipients')
    .update(update)
    .in(
      'id',
      matching.map((recipient) => recipient.id)
    )
    .in('status', predecessors)
    .select('id');

  if (error) {
    console.error('Error updating broadcast recipient status:', error);
    return 'error';
  }
  return data && data.length > 0 ? 'updated' : 'skipped';
}

interface LatestBroadcastRecipient {
  id: string;
  status: string;
  sent_at: string | null;
}

export function isReplyAttributable(
  recipient: LatestBroadcastRecipient,
  now: Date
): boolean {
  if (!isRecipientStatus(recipient.status)) return false;
  if (!allowedPredecessors('replied').includes(recipient.status)) return false;
  if (!recipient.sent_at) return false;
  const sentAt = Date.parse(recipient.sent_at);
  if (Number.isNaN(sentAt)) return false;
  return now.getTime() - sentAt <= BROADCAST_REPLY_WINDOW_MS;
}

export async function flagBroadcastReply(
  db: SupabaseClient,
  accountId: string,
  contactId: string,
  now: Date = new Date(),
  phoneNumberId?: string
): Promise<RecipientStatusOutcome> {
  let query = db
    .from('broadcast_recipients')
    .select('id, status, sent_at, broadcasts!inner(account_id,sender_phone_number_id)')
    .eq('contact_id', contactId)
    .eq('broadcasts.account_id', accountId);
  // A reply has no exact outbound wamid. Never guess a historical sender.
  if (phoneNumberId) query = query.eq('broadcasts.sender_phone_number_id', phoneNumberId);
  const { data: rows, error } = await query
    .order('created_at', { ascending: false })
    .limit(1);

  if (error) {
    console.error('Error fetching latest broadcast recipient:', error);
    return 'error';
  }
  const latest = (rows?.[0] ?? null) as LatestBroadcastRecipient | null;
  if (!latest || !isReplyAttributable(latest, now)) return 'skipped';

  const { data: updated, error: updateError } = await db
    .from('broadcast_recipients')
    .update({ status: 'replied', replied_at: now.toISOString() })
    .eq('id', latest.id)
    .in('status', allowedPredecessors('replied'))
    .select('id');

  if (updateError) {
    console.error('Error marking broadcast recipient replied:', updateError);
    return 'error';
  }
  return updated && updated.length > 0 ? 'updated' : 'skipped';
}
