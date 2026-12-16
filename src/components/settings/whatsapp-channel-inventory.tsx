'use client'

import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { useAuth } from '@/hooks/use-auth'
import { PendingChannelAssignments } from './pending-channel-assignments'

type Inventory = {
  primary: { phone_number_id: string; waba_id: string | null; status: string } | null
  pending: { id: string; display_name: string; phone_number_id: string; waba_id: string }[]
  activationEnabled: false
}
const empty = { display_name: '', phone_number_id: '', waba_id: '' }

export function WhatsAppChannelInventory() {
  const { accountId, canEditSettings } = useAuth()
  const [inventory, setInventory] = useState<Inventory | null>(null)
  const [draft, setDraft] = useState(empty)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const refresh = useCallback(async (signal?: AbortSignal) => {
    try {
      const res = await fetch('/api/whatsapp/channels', { cache: 'no-store', signal })
      if (!res.ok) throw new Error('Unable to load number inventory.')
      const data = await res.json() as Inventory
      if (!signal?.aborted) setInventory(data)
    } catch (err) {
      if (!signal?.aborted) setError(err instanceof Error ? err.message : 'Unable to load numbers.')
    }
  }, [])
  useEffect(() => {
    if (!accountId || !canEditSettings) return
    const controller = new AbortController()
    void refresh(controller.signal)
    return () => controller.abort()
  }, [accountId, canEditSettings, refresh])

  async function change(method: 'POST' | 'DELETE', id?: string) {
    setBusy(true)
    setError('')
    try {
      const res = await fetch('/api/whatsapp/channels' + (id ? '?id=' + encodeURIComponent(id) : ''), {
        method, ...(method === 'POST' ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(draft) } : {}),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Unable to update number inventory.')
      if (method === 'POST') setDraft(empty)
      await refresh()
    } catch (err) { setError(err instanceof Error ? err.message : 'Unable to update numbers.') }
    finally { setBusy(false) }
  }

  if (!canEditSettings || !accountId) return null
  return (
    <Card className="mb-5">
      <CardHeader>
        <CardTitle>WhatsApp number inventory</CardTitle>
        <CardDescription>Prepare additional Meta numbers. Only your existing connection is enabled for messaging.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {!inventory ? <Button variant="outline" size="sm" onClick={() => void refresh()}>Refresh inventory</Button> : (
          <>
            <div className="rounded-lg border border-border p-3">
              <p className="font-medium">Primary connection</p>
              <p className="text-sm text-muted-foreground">{inventory.primary ? 'Meta ID: ' + inventory.primary.phone_number_id + ' · ' + inventory.primary.status : 'Not configured'}</p>
            </div>
            {inventory.pending.map(channel => (
              <div key={channel.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3">
                <div className="min-w-0"><p className="font-medium">{channel.display_name}</p><p className="break-all text-sm text-muted-foreground">Meta ID: {channel.phone_number_id} · Pending verification</p></div>
                <Button variant="outline" size="sm" disabled={busy} onClick={() => void change('DELETE', channel.id)}>Remove draft</Button>
                <PendingChannelAssignments channelId={channel.id} />
              </div>
            ))}
            <form className="space-y-3" onSubmit={event => { event.preventDefault(); void change('POST') }}>
              <p className="text-sm font-medium">Prepare another number</p>
              <div className="grid gap-2 sm:grid-cols-3">
                <Input aria-label="Number label" placeholder="Number label" required maxLength={80} value={draft.display_name} onChange={event => setDraft({ ...draft, display_name: event.target.value })} />
                <Input aria-label="Meta Phone Number ID" placeholder="Meta Phone Number ID" required inputMode="numeric" value={draft.phone_number_id} onChange={event => setDraft({ ...draft, phone_number_id: event.target.value })} />
                <Input aria-label="WABA ID" placeholder="WABA ID" required inputMode="numeric" value={draft.waba_id} onChange={event => setDraft({ ...draft, waba_id: event.target.value })} />
              </div>
              <Button type="submit" disabled={busy}>Save pending number</Button>
              <p className="text-xs text-muted-foreground">Saving does not connect to Meta, change your existing number, or enable sending. Activation is disabled until routing and permissions are verified.</p>
            </form>
          </>
        )}
      </CardContent>
    </Card>
  )
}
