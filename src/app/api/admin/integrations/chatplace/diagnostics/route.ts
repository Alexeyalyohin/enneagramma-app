import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'
import { apiError, apiSuccess, ERROR_CODES } from '@/lib/api-response'
import { requireAdmin } from '@/lib/auth/admin'
import { AuthError, ForbiddenError } from '@/lib/errors'
import { logError } from '@/lib/logger'
import { enforceRateLimit, RATE_LIMITS } from '@/lib/rate-limit'
import { createServiceClient } from '@/lib/supabase/service'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type ProbeDatabase = Database & { public: { Functions: {
  get_telegram_current_result: { Args: { p_client_id: string; p_telegram_id: string }; Returns: unknown[] }
  select_lead_test_result: { Args: { p_lead_id: string }; Returns: unknown[] }
  read_telegram_link_registration_work: { Args: { p_attempt_id: string }; Returns: unknown[] }
} } }

const CONTROL_ID = '00000000-0000-0000-0000-000000000000'

function privateResponse(response: Response): Response {
  response.headers.set('Cache-Control', 'private, no-store')
  response.headers.set('X-Robots-Tag', 'noindex, nofollow')
  return response
}

// Fixed read-only probes: never accept client identities or return database rows.
export async function GET(request: Request) {
  try {
    await requireAdmin()
    const limited = enforceRateLimit(request, 'admin', RATE_LIMITS.admin)
    if (limited) return privateResponse(limited)
    const client = createServiceClient() as SupabaseClient<ProbeDatabase>
    const probes = [
      { rpc: 'get_telegram_current_result', read: () => client.rpc('get_telegram_current_result', { p_client_id: CONTROL_ID, p_telegram_id: '0' }) },
      { rpc: 'select_lead_test_result', read: () => client.rpc('select_lead_test_result', { p_lead_id: CONTROL_ID }) },
      { rpc: 'read_telegram_link_registration_work', read: () => client.rpc('read_telegram_link_registration_work', { p_attempt_id: CONTROL_ID }) },
    ] as const
    const checks = await Promise.all(probes.map(async ({ rpc, read }) => {
      try {
        const { data, error } = await read().abortSignal(AbortSignal.timeout(5_000))
        return { rpc, ok: !error && Array.isArray(data) && data.length === 0 }
      } catch {
        return { rpc, ok: false }
      }
    }))
    const ok = checks.every(check => check.ok)
    return privateResponse(apiSuccess({ ok, checks }, ok ? 200 : 503))
  } catch (error) {
    if (error instanceof AuthError || error instanceof ForbiddenError) {
      return privateResponse(apiError(error.status, error.code, error.message))
    }
    logError('admin.chatplace_diagnostics.failed')
    return privateResponse(apiError(500, ERROR_CODES.INTERNAL_ERROR, 'Внутренняя ошибка сервера'))
  }
}
