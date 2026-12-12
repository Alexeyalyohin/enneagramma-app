import { z } from 'zod'
import type { NextResponse } from 'next/server'
import { apiError } from '@/lib/api-response'
import { safeEqual } from '@/lib/signing'
import { enforceRateLimit } from '@/lib/rate-limit'
import { logError } from '@/lib/logger'
import { getChatplaceCallbackSecret } from '@/lib/leads/chatplace-config'

export const chatplaceIdentityShape = {
  client_id: z.uuid(),
  telegram_id: z.string().regex(/^[1-9][0-9]{0,15}$/)
    .refine(value => value.length < 16 || (value.length === 16 && value <= '9007199254740991')),
}
const MAX_BODY_BYTES = 2048

async function readBoundedJson(request: Request): Promise<
  { ok: true; body: unknown } | { ok: false; status: 400 | 413 }
> {
  if (Number(request.headers.get('content-length')) > MAX_BODY_BYTES) return { ok: false, status: 413 }
  const reader = request.body?.getReader()
  if (!reader) return { ok: false, status: 400 }
  try {
    let size = 0, text = ''
    const decoder = new TextDecoder('utf-8', { fatal: true })
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => undefined)
        return { ok: false, status: 413 }
      }
      text += decoder.decode(value, { stream: true })
    }
    return { ok: true, body: JSON.parse(text + decoder.decode()) as unknown }
  } catch { return { ok: false, status: 400 } }
  finally { reader.releaseLock() }
}

/** Shared boundary for the two private ChatPlace endpoints, no browser auth/CORS. */
export async function handleChatplaceRequest<T>(
  request: Request, scope: 'claim' | 'mytype', schema: z.ZodType<T>, run: (body: T) => Promise<NextResponse>
): Promise<NextResponse> {
  async function handle() {
    const secret = getChatplaceCallbackSecret()
    if (!secret) {
      return apiError(503, 'PROVIDER_UNAVAILABLE', 'Integration unavailable')
    }
    if (!safeEqual(request.headers.get('authorization') ?? '', `Bearer ${secret}`)) {
      return apiError(401, 'UNAUTHORIZED', 'Unauthorized')
    }
    const limited = enforceRateLimit(request, `chatplace-handoff-${scope}`, 60)
    if (limited) return limited
    if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      return apiError(415, 'VALIDATION_ERROR', 'JSON required')
    }
    const body = await readBoundedJson(request)
    if (!body.ok) return apiError(body.status, 'VALIDATION_ERROR', 'Invalid request')
    const parsed = schema.safeParse(body.body)
    if (!parsed.success) return apiError(400, 'VALIDATION_ERROR', 'Invalid request')
    return run(parsed.data)
  }
  let response
  try { response = await handle() }
  catch {
    logError(`integrations.chatplace.${scope}_unexpected_failure`)
    response = apiError(500, 'INTERNAL_ERROR', 'Request failed')
  }
  response.headers.set('Cache-Control', 'private, no-store')
  response.headers.set('X-Robots-Tag', 'noindex, nofollow')
  return response
}
