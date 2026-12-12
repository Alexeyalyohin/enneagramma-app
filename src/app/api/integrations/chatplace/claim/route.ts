import { z } from 'zod'
import { apiError, apiSuccess } from '@/lib/api-response'
import { chatplaceIdentityShape, handleChatplaceRequest } from '@/lib/leads/chatplace-request'
import { hashTelegramHandoffCode } from '@/lib/leads/telegram-handoff-code'
import { createServiceClient } from '@/lib/supabase/service'
import { logError } from '@/lib/logger'
import type { Database } from '@/types/database'
import type { SupabaseClient } from '@supabase/supabase-js'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Explicit local migration contract, not a claim about the deployed DB schema.
type HandoffDatabase = Database & { public: { Functions: {
  link_telegram_result_handoff: {
    Args: { p_code_hash: string; p_client_id: string; p_telegram_id: string }
    Returns: { session_id: string; selected_type: number }[]
  }
} } }

const bodySchema = z.strictObject({
  code: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  ...chatplaceIdentityShape,
})
const receiptSchema = z.array(z.strictObject({
  session_id: z.uuid(), selected_type: z.number().int().min(1).max(9),
})).length(1)

async function claim(body: z.infer<typeof bodySchema>) {
  const codeHash = hashTelegramHandoffCode(body.code)
  if (!codeHash) return apiError(400, 'VALIDATION_ERROR', 'Invalid request')

  // The pending RPC has a local type contract; validate its actual reply below.
  const supabase = createServiceClient() as SupabaseClient<HandoffDatabase>
  const { data, error } = await supabase
    .rpc('link_telegram_result_handoff', {
      p_code_hash: codeHash, p_client_id: body.client_id, p_telegram_id: body.telegram_id,
    }).abortSignal(AbortSignal.timeout(10_000))
  if (error) {
    if (error.code === 'P0001' && error.message === 'handoff_unavailable') {
      return apiError(409, 'HANDOFF_UNAVAILABLE', 'Handoff unavailable')
    }
    // Error details may contain SQL parameters. Log only a bounded SQLSTATE.
    logError('integrations.chatplace.claim_failed', { db_code: /^[A-Z0-9]{5}$/.test(error.code) ? error.code : 'unknown' })
    return apiError(500, 'INTERNAL_ERROR', 'Request failed')
  }
  const receipt = receiptSchema.safeParse(data)
  if (!receipt.success) {
    logError('integrations.chatplace.invalid_claim_receipt')
    return apiError(500, 'INTERNAL_ERROR', 'Request failed')
  }
  return apiSuccess(receipt.data[0])
}

/** Trusted ChatPlace callback: atomic lead/session link, no messages or subscription. */
export async function POST(request: Request) {
  return handleChatplaceRequest(request, 'claim', bodySchema, claim)
}
