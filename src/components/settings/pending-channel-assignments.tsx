'use client'

import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'

type Member = { user_id: string; full_name: string | null; account_role: 'agent' | 'viewer'; assigned: boolean }

export function PendingChannelAssignments({ channelId }: { channelId: string }) {
  const [open, setOpen] = useState(false)
  const [members, setMembers] = useState<Member[] | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const refresh = useCallback(async (signal?: AbortSignal) => {
    try {
      const res = await fetch('/api/whatsapp/channels/assignments?channel_id=' + encodeURIComponent(channelId), { cache: 'no-store', signal })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Unable to load employees.')
      if (!signal?.aborted) { setMembers(data.members); setError('') }
    } catch (err) {
      if (!signal?.aborted) setError(err instanceof Error ? err.message : 'Unable to load employees.')
    }
  }, [channelId])
  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    void refresh(controller.signal)
    return () => controller.abort()
  }, [open, refresh])

  async function assign(member: Member) {
    setBusy(true)
    setError('')
    try {
      const res = await fetch('/api/whatsapp/channels/assignments', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channel_id: channelId, member_user_id: member.user_id, assigned: !member.assigned }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Unable to update assignment.')
      await refresh()
    } catch (err) { setError(err instanceof Error ? err.message : 'Unable to update assignment.') }
    finally { setBusy(false) }
  }

  return <div className="w-full border-t border-border pt-3">
    <Button variant="outline" size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide planned assignments' : 'Plan employee assignments'}</Button>
    {open && <div className="mt-3 space-y-2">
      <p className="text-xs text-muted-foreground">Planned access only. These assignments do not enable messaging or change existing employee permissions.</p>
      {error && <p role="alert" className="text-sm text-destructive">{error} <Button variant="outline" size="sm" onClick={() => void refresh()}>Retry</Button></p>}
      {!members && !error && <p className="text-sm text-muted-foreground">Loading employees…</p>}
      {members?.length === 0 && <p className="text-sm text-muted-foreground">No agents or viewers in this workspace.</p>}
      {members?.map(member => <label key={member.user_id} className="flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2 text-sm">
        <span>{member.full_name || 'Employee ' + member.user_id.slice(0, 8)} <span className="text-muted-foreground">· {member.account_role}</span></span>
        <input type="checkbox" checked={member.assigned} disabled={busy} onChange={() => void assign(member)} />
      </label>)}
    </div>}
  </div>
}
