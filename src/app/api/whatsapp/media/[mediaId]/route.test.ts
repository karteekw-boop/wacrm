import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => ({
  user: { id: 'user-1' } as { id: string } | null,
  accountId: 'acc-1' as string | null,
  downloadContentType: 'image/jpeg',
  metaMimeType: 'image/jpeg',
  rateLimitOk: true,
  contentLength: 3 as number | null,
  openError: null as Error | null,
  owned: [{ id: 'msg-1', business_phone_number_id: 'pn-1' }] as { id: string; business_phone_number_id: string | null }[],
  mediaCalls: 0,
  lookupFilters: [] as [string, unknown][],
}))

vi.mock('next/server', () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) =>
      new Response(JSON.stringify(body), {
        status: init?.status ?? 200,
        headers: { 'Content-Type': 'application/json' },
      }),
  },
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: h.user }, error: null }),
    },
    from(table: string) {
      const chain = {
        select: () => chain,
        eq: (column: string, value: unknown) => { if (table === 'messages') h.lookupFilters.push([column, value]); return chain },
        limit: async () => ({ data: h.owned, error: null }),
        maybeSingle: async () => ({
          data: table === 'profiles' && h.accountId ? { account_id: h.accountId } : null,
        }),
        single: async () => ({
          data: table === 'whatsapp_config' ? { access_token: 'enc-token', phone_number_id: 'pn-1' } : null,
          error: null,
        }),
      }
      return chain
    },
  }),
}))

vi.mock('@/lib/whatsapp/encryption', () => ({
  decrypt: (value: string) => `plain-${value}`,
}))

vi.mock('@/lib/rate-limit', () => ({
  RATE_LIMITS: { whatsappMedia: { limit: 240, windowMs: 60_000 } },
  checkRateLimit: () => ({ success: h.rateLimitOk }),
  rateLimitResponse: () => new Response(null, { status: 429 }),
}))

vi.mock('@/lib/whatsapp/meta-api', () => ({
  getMediaUrl: async () => {
    h.mediaCalls++
    return { url: 'https://lookaside.example/media', mimeType: h.metaMimeType, fileSize: 3 }
  },
  openMediaStream: async () => {
    if (h.openError) throw h.openError
    return {
      stream: new Response('abc').body,
      contentType: h.downloadContentType,
      contentLength: h.contentLength,
    }
  },
}))

import { GET } from './route'

function call(mediaId = '1234567890') {
  return GET(new Request(`http://localhost/api/whatsapp/media/${mediaId}`), {
    params: Promise.resolve({ mediaId }),
  })
}

beforeEach(() => {
  h.user = { id: 'user-1' }
  h.accountId = 'acc-1'
  h.downloadContentType = 'image/jpeg'
  h.metaMimeType = 'image/jpeg'
  h.rateLimitOk = true
  h.contentLength = 3
  h.openError = null
  h.owned = [{ id: 'msg-1', business_phone_number_id: 'pn-1' }]
  h.mediaCalls = 0
  h.lookupFilters = []
})

describe('GET /api/whatsapp/media/[mediaId]', () => {
  it('checks the workspace, customer origin and exact proxy path before calling Meta', async () => {
    const res = await call()
    expect(res.status).toBe(200)
    expect(h.lookupFilters).toEqual([
      ['conversations.account_id', 'acc-1'],
      ['sender_type', 'customer'],
      ['media_url', '/api/whatsapp/media/1234567890'],
    ])
  })

  it('does not download an arbitrary unreferenced media ID', async () => {
    h.owned = []
    expect((await call()).status).toBe(404)
    expect(h.mediaCalls).toBe(0)
  })

  it('rejects a known different sender before contacting Meta', async () => {
    h.owned = [{ id: 'msg-1', business_phone_number_id: 'other' }]
    expect((await call()).status).toBe(404)
    expect(h.mediaCalls).toBe(0)
  })

  it('preserves the account-scoped legacy proxy for older messages', async () => {
    h.owned = [{ id: 'old', business_phone_number_id: null }]
    expect((await call()).status).toBe(200)
  })

  it('serves an image inline with the hardening headers', async () => {
    const res = await call()
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/jpeg')
    expect(res.headers.get('content-disposition')).toBe('inline')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(res.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox")
    expect(await res.text()).toBe('abc')
  })

  it.each(['me', '123%2F..%2Fme', 'abc'])('rejects the non-numeric media id %s', async (id) => {
    const res = await call(id)
    expect(res.status).toBe(400)
  })

  it('forces a customer-sent HTML document to download', async () => {
    h.downloadContentType = 'text/html; charset=utf-8'
    h.metaMimeType = 'text/html'
    const res = await call()
    expect(res.status).toBe(200)
    expect(res.headers.get('content-disposition')).toBe('attachment')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(res.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox")
  })

  it('forces an SVG image to download', async () => {
    h.downloadContentType = 'image/svg+xml'
    const res = await call()
    expect(res.headers.get('content-disposition')).toBe('attachment')
  })

  it('names a PDF download after the media id', async () => {
    h.downloadContentType = 'application/pdf'
    const res = await call('42')
    expect(res.headers.get('content-type')).toBe('application/pdf')
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="42.pdf"')
  })

  it('never lets a shared cache store the response', async () => {
    const res = await call()
    const cacheControl = res.headers.get('cache-control') ?? ''
    expect(cacheControl).toBe('private, max-age=86400')
    expect(cacheControl).not.toContain('public')
  })

  it('rejects an unauthenticated caller before touching Meta', async () => {
    h.user = null
    const res = await call()
    expect(res.status).toBe(401)
  })

  it('rejects a caller with no linked account', async () => {
    h.accountId = null
    const res = await call()
    expect(res.status).toBe(403)
  })

  it('streams the body and forwards the declared length', async () => {
    const res = await call()
    expect(res.body).toBeInstanceOf(ReadableStream)
    expect(res.headers.get('content-length')).toBe('3')
    expect(await res.text()).toBe('abc')
  })

  it('omits Content-Length when Meta did not declare one', async () => {
    h.contentLength = null
    const res = await call()
    expect(res.headers.get('content-length')).toBeNull()
    expect(await res.text()).toBe('abc')
  })

  it('returns a generic 500 without the upstream error text', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    h.openError = new Error('Media exceeds 104857600 bytes')
    const res = await call()
    expect(res.status).toBe(500)
    expect(await res.text()).not.toContain('104857600')
  })
})
