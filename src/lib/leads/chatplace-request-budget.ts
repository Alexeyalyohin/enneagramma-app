import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'
import { createServiceClient } from '@/lib/supabase/service'

type BudgetDatabase = Database & { public: { Functions: {
  acquire_chatplace_request_slot: { Args: { p_limit: number }; Returns: boolean }
  defer_chatplace_requests: { Args: { p_seconds: number; p_retry_at: string | null }; Returns: undefined }
} } }

/** Required explicit server cap; no platform stub/default can enable requests. */
export async function acquireChatplaceRequestSlot(): Promise<'granted' | 'blocked' | 'unavailable'> {
  const raw = process.env['CHATPLACE_REQUESTS_PER_MINUTE']
  if (!raw || !/^[1-9][0-9]?$/.test(raw) || Number(raw) > 60) return 'unavailable'
  try {
    const client = createServiceClient() as SupabaseClient<BudgetDatabase>
    const result = await client.rpc('acquire_chatplace_request_slot', { p_limit: Number(raw) })
      .abortSignal(AbortSignal.timeout(5_000))
    if (result.error || typeof result.data !== 'boolean') return 'unavailable'
    return result.data ? 'granted' : 'blocked'
  } catch { return 'unavailable' }
}

/** Persist a shared pause. Seconds or IMF-fixdate are interpreted by the DB clock.
 * A DB failure cannot broadcast a pause; the current request still never retries.
 */
export async function deferChatplaceRequests(retryAfter: string | null = null): Promise<boolean> {
  const seconds = retryAfter && /^\d{1,8}$/.test(retryAfter)
    ? Math.max(60, Math.min(86400, Number(retryAfter))) : 60
  const date = retryAfter && /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(retryAfter)
    ? Date.parse(retryAfter) : NaN
  const retryAt = Number.isFinite(date) ? new Date(date).toISOString() : null
  try {
    const client = createServiceClient() as SupabaseClient<BudgetDatabase>
    const result = await client.rpc('defer_chatplace_requests', { p_seconds: seconds, p_retry_at: retryAt })
      .abortSignal(AbortSignal.timeout(5_000))
    return !result.error && (result.data === null || result.data === undefined)
  } catch { return false }
}
