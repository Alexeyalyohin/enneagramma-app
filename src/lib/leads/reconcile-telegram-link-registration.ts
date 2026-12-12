import { z } from 'zod'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'
import type { ServiceClient } from '@/lib/supabase/types'
import { chatplaceLinkConfigSchema } from '@/lib/leads/chatplace-referral-api'
import { findChatplaceHandoffLink, readChatplaceHandoffLink, deactivateChatplaceHandoffLink } from '@/lib/leads/chatplace-link-lifecycle'

const workSchema = z.object({
  attempt_id: z.uuid(), code_hash: z.string().regex(/^[a-f0-9]{64}$/),
  state: z.enum(['pending','uncertain','registered','rejected','inactive']),
  provider_link_id: z.uuid().nullable(), expired: z.boolean(),
}).refine(row => ['registered','inactive'].includes(row.state) === (row.provider_link_id !== null))
type Work = z.infer<typeof workSchema>
type ReconciliationDatabase = Database & { public: { Functions: {
  read_telegram_link_registration_work: { Args: { p_attempt_id: string }; Returns: Work[] }
  record_telegram_link_registration: {
    Args: { p_attempt_id: string; p_state: string; p_provider_link_id: string }; Returns: undefined
  }
} } }

/** One explicitly selected server-side attempt; no public endpoint or scheduling.
 * May reconcile while creation is disabled. Credentials remain explicit and private.
 * Null is unconfirmed work, never permission to re-create a link or release capacity.
 */
export async function reconcileTelegramLinkRegistration(
  client: ServiceClient, attemptId: unknown, config: unknown
): Promise<{ state: 'registered' | 'inactive' | 'rejected' } | null> {
  const attempt = z.uuid().safeParse(attemptId), settings = chatplaceLinkConfigSchema.safeParse(config)
  if (!attempt.success || !settings.success) return null
  const db = client as SupabaseClient<ReconciliationDatabase>
  try {
    const snapshot = await db.rpc('read_telegram_link_registration_work', {
      p_attempt_id: attempt.data,
    }).abortSignal(AbortSignal.timeout(10_000))
    if (snapshot.error || !Array.isArray(snapshot.data) || snapshot.data.length !== 1) return null
    const parsed = workSchema.safeParse(snapshot.data[0])
    if (!parsed.success || parsed.data.attempt_id !== attempt.data) return null
    const work = parsed.data
    if (work.state === 'inactive' || work.state === 'rejected') return { state: work.state }
    const receipt = work.provider_link_id
      ? await readChatplaceHandoffLink(settings.data, work.provider_link_id, work.code_hash)
      : await findChatplaceHandoffLink(settings.data, work.code_hash)
    if (!receipt) return null
    const record = async (state: 'registered' | 'inactive') => {
      const result = await db.rpc('record_telegram_link_registration', {
        p_attempt_id: work.attempt_id, p_state: state, p_provider_link_id: receipt.id,
      }).abortSignal(AbortSignal.timeout(10_000))
      return !result.error && (result.data === null || result.data === undefined)
    }
    // Persist the discovered ID before any mutation; stale/conflicting SQL state
    // aborts here. Unknown/absent remote results are never marked rejected.
    if (work.state !== 'registered' && !await record('registered')) return null
    if (receipt.status === 'active') {
      // Expiry comes from the DB clock, never a request flag or local JS clock.
      if (!work.expired) return { state: 'registered' }
      const disabled = await deactivateChatplaceHandoffLink(settings.data, receipt.id, work.code_hash)
      if (!disabled || disabled.id !== receipt.id || disabled.status !== 'inactive') return null
    }
    if (!await record('inactive')) return null
    return { state: 'inactive' }
  } catch {
    // In particular, remote deactivation plus failed SQL write retains capacity
    // until the next verified read. Do not log raw API/SQL errors or bearer data.
    return null
  }
}
