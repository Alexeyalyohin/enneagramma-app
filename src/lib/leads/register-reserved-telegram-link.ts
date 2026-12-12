import { randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'
import type { ServiceClient } from '@/lib/supabase/types'
import { getChatplaceHandoffSecret } from '@/lib/leads/chatplace-config'
import { hashTelegramHandoffCode } from '@/lib/leads/telegram-handoff-code'
import { registerChatplaceLink } from '@/lib/leads/register-chatplace-link'

type RegistrationDatabase = Database & { public: { Functions: {
  begin_telegram_link_registration: {
    Args: { p_code_hash: string; p_attempt_id: string; p_max_live_links: number }; Returns: boolean
  }
  record_telegram_link_registration: {
    Args: { p_attempt_id: string; p_state: string; p_provider_link_id: string | null }; Returns: undefined
  }
} } }

/** Internal only, after owner-bound code issuance. No public input or identity lookup.
 * One committed intent authorizes one POST. Null preserves the ordinary type link,
 * without claiming capture; uncertain/pending slots require reconciliation, not retry.
 */
export async function registerReservedTelegramLink(
  client: ServiceClient, code: unknown, config: unknown, maxLiveLinks: number
): Promise<{ id: string; url: string } | null> {
  if (!getChatplaceHandoffSecret() || !Number.isInteger(maxLiveLinks) || maxLiveLinks < 1 || maxLiveLinks > 10000) return null
  const hash = hashTelegramHandoffCode(code)
  if (!hash) return null
  const attempt = randomUUID(), db = client as SupabaseClient<RegistrationDatabase>
  try {
    const acquisition = await db.rpc('begin_telegram_link_registration', {
      p_code_hash: hash, p_attempt_id: attempt, p_max_live_links: maxLiveLinks,
    }).abortSignal(AbortSignal.timeout(10_000))
    // Error/lost response may follow a committed intent; never start POST on it.
    if (acquisition.error || acquisition.data !== true) return null
    const result = await registerChatplaceLink(config, code)
    const stored = await db.rpc('record_telegram_link_registration', {
      p_attempt_id: attempt,
      p_state: result.ok ? 'registered' : result.mayHaveCreated ? 'uncertain' : 'rejected',
      p_provider_link_id: result.ok ? result.id : null,
    }).abortSignal(AbortSignal.timeout(10_000))
    if (stored.error || (stored.data !== null && stored.data !== undefined) || !result.ok) return null
    return { id: result.id, url: result.url }
  } catch {
    // A provider or storage failure may have happened after a commit. Keep the
    // durable slot occupied. Do not log error bodies, proof hashes or bearer URLs.
    return null
  }
}
