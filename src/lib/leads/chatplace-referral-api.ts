import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { hashTelegramHandoffCode } from '@/lib/leads/telegram-handoff-code'
import { acquireChatplaceRequestSlot, deferChatplaceRequests } from '@/lib/leads/chatplace-request-budget'

export const chatplaceLinkConfigSchema = z.strictObject({
  apiKey: z.string().min(1).max(4096).regex(/^[!-~]+$/)
    .refine(value => !/stub|placeholder|your[_-]?(api|key)|replace[_-]?me/i.test(value)),
  automationId: z.uuid(), variableId: z.uuid(),
})
export type ChatplaceLinkConfig = z.infer<typeof chatplaceLinkConfigSchema>
export type ReferralFailure = 'configuration' | 'input' | 'authorization' | 'rate_limited' | 'budget_unavailable' | 'provider_error' | 'invalid_response' | 'transport'
export type ReferralFailureClass = 'deadline' | 'network' | 'response'
export type VerifiedHandoffLink = { id: string; status: 'active' | 'inactive' }
const receiptSchema = z.object({
  id: z.uuid(), automationId: z.uuid(), variableId: z.uuid(), utm: z.string(), slug: z.string(),
  link: z.string(), status: z.enum(['active', 'inactive']), keepPriority: z.literal(true),
  clientId: z.null(), tags: z.array(z.unknown()).length(0),
})
const envelopeSchema = z.object({
  jsonrpc: z.literal('2.0'), id: z.string(),
  result: z.object({ isError: z.boolean().optional(),
    content: z.array(z.object({ type: z.literal('text'), text: z.string() })).length(1),
  }).optional(), error: z.unknown().optional(),
})

/** No raw bearer code/URL leaves this receipt validator. */
export function verifyChatplaceHandoffReceipt(
  value: unknown, config: ChatplaceLinkConfig, codeHash: string
): VerifiedHandoffLink | null {
  const parsed = receiptSchema.safeParse(value)
  if (!parsed.success) return null
  const r = parsed.data
  if (hashTelegramHandoffCode(r.utm) !== codeHash || r.slug !== 'eh_' + r.utm
    || r.link !== 'https://t.me/Enneagramma_one_bot?start=' + r.slug
    || r.automationId !== config.automationId || r.variableId !== config.variableId) return null
  return { id: r.id, status: r.status }
}

type ReferralTool = 'ref_links_create' | 'ref_links_get' | 'ref_links_list' | 'ref_links_change_status'
type ReferralReply = { ok: true; value: unknown }
  | { ok: false; reason: ReferralFailure; mayHaveExecuted: boolean; failureClass?: ReferralFailureClass }

/** Vendor's documented direct JSON subset, not a general MCP client.
 * Fixed endpoint, bounded streamed body, no redirects/logging/retries.
 */
export async function callChatplaceReferralTool(
  apiKey: string, tool: ReferralTool, args: Record<string, unknown>
): Promise<ReferralReply> {
  const slot = await acquireChatplaceRequestSlot()
  if (slot !== 'granted') return { ok: false, reason: slot === 'blocked' ? 'rate_limited' : 'budget_unavailable', mayHaveExecuted: false }
  const id = randomUUID(), limit = tool === 'ref_links_list' ? 131072 : 16384
  const signal = AbortSignal.timeout(10_000)
  let reason: ReferralFailure = 'transport'
  try {
    const response = await fetch('https://mcp.chatplace.io/mcp', {
      method: 'POST', redirect: 'error', cache: 'no-store', signal,
      headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: tool, arguments: args } }),
    })
    if (!response.ok) {
      if (response.status === 429) await deferChatplaceRequests(response.headers.get('retry-after'))
      await response.body?.cancel()
      return { ok: false,
        reason: response.status === 429 ? 'rate_limited' : [401, 403].includes(response.status) ? 'authorization' : 'provider_error',
        mayHaveExecuted: ![401, 403, 429].includes(response.status),
      }
    }
    reason = 'invalid_response'
    if (response.headers.get('content-type')?.split(';')[0].trim() !== 'application/json' || !response.body) {
      await response.body?.cancel()
      return { ok: false, reason, mayHaveExecuted: true }
    }
    const reader = response.body.getReader(), chunks: Uint8Array[] = []
    let bytes = 0
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        bytes += value.byteLength
        if (bytes > limit) return { ok: false, reason, mayHaveExecuted: true }
        chunks.push(value)
      }
    } finally { await reader.cancel(); reader.releaseLock() }
    const payload = envelopeSchema.safeParse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))))
    if (!payload.success || payload.data.id !== id) return { ok: false, reason, mayHaveExecuted: true }
    if (payload.data.error !== undefined || payload.data.result?.isError) {
      const error = payload.data.error
      const limited = (error && typeof error === 'object' && 'message' in error && error.message === 'Rate limit exceeded')
        || (payload.data.result?.isError && payload.data.result.content[0].text.trim() === 'Rate limit exceeded')
      if (limited) await deferChatplaceRequests()
      return { ok: false, reason: limited ? 'rate_limited' : 'provider_error', mayHaveExecuted: true }
    }
    if (!payload.data.result) return { ok: false, reason, mayHaveExecuted: true }
    return { ok: true, value: JSON.parse(payload.data.result.content[0].text) }
  } catch {
    // Keep exception text/cause private. The signal, not an exception's mutable
    // name, identifies this request's deadline. No category authorizes a retry.
    return { ok: false, reason, mayHaveExecuted: true,
      failureClass: signal.aborted ? 'deadline' : reason === 'transport' ? 'network' : 'response' }
  }
}
