import { z } from 'zod'
import { apiError, apiSuccess } from '@/lib/api-response'
import { chatplaceIdentityShape, handleChatplaceRequest } from '@/lib/leads/chatplace-request'
import { createServiceClient } from '@/lib/supabase/service'
import { logError } from '@/lib/logger'
import type { Database } from '@/types/database'
import type { SupabaseClient } from '@supabase/supabase-js'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type CurrentResultDatabase = Database & { public: { Functions: {
  get_telegram_current_result: {
    Args: { p_client_id: string; p_telegram_id: string }
    Returns: { session_id: string; selected_type: number; completed_at: string }[]
  }
} } }
const bodySchema = z.strictObject(chatplaceIdentityShape)
const resultSchema = z.array(z.strictObject({
  session_id: z.uuid(), selected_type: z.number().int().min(1).max(9),
  completed_at: z.iso.datetime({ offset: true }),
})).max(1)

async function currentResult(body: z.infer<typeof bodySchema>) {
  const supabase = createServiceClient() as SupabaseClient<CurrentResultDatabase>
  const { data, error } = await supabase.rpc('get_telegram_current_result', {
    p_client_id: body.client_id, p_telegram_id: body.telegram_id,
  }).abortSignal(AbortSignal.timeout(10_000))
  if (error) {
    logError('integrations.chatplace.mytype_failed', { db_code: /^[A-Z0-9]{5}$/.test(error.code) ? error.code : 'unknown' })
    return apiError(500, 'INTERNAL_ERROR', 'Request failed')
  }
  const parsed = resultSchema.safeParse(data)
  if (!parsed.success) {
    logError('integrations.chatplace.invalid_mytype_result')
    return apiError(500, 'INTERNAL_ERROR', 'Request failed')
  }
  // Do not distinguish absent history, revoked consent and a mismatched identity pair.
  if (parsed.data.length === 0) return apiError(404, 'RESULT_NOT_FOUND', 'Result not found')
  return apiSuccess(parsed.data[0])
}

/** Private current-result lookup only; no messages, writes or subscription changes. */
export async function POST(request: Request) {
  return handleChatplaceRequest(request, 'mytype', bodySchema, currentResult)
}
