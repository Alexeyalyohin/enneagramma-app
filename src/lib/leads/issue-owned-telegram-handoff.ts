import { z } from 'zod'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'
import type { ServiceClient } from '@/lib/supabase/types'
import { readBrowserOwnerForRequest } from '@/lib/test/browser-owner'
import { getChatplaceHandoffSecret } from '@/lib/leads/chatplace-config'
import { createTelegramHandoffCode } from '@/lib/leads/telegram-handoff-code'

type OwnedHandoffDatabase = Database & { public: { Functions: {
  issue_owned_telegram_result_handoff: {
    Args: { p_owner_hash: string; p_code_hash: string; p_session_id: string; p_selected_type: number; p_consent_version: string }
    Returns: undefined
  }
} } }
const inputSchema = z.strictObject({
  sessionId: z.uuid(), selectedType: z.number().int().min(1).max(9),
  consent152fz: z.literal(true), consentVersion: z.string().min(1).max(80).refine(value => value.trim().length > 0),
})

/** Internal issuer only. Caller supplies an approved server-side consent version.
 * Null means no automatic binding; retain the ordinary type link, without claiming capture.
 * Raw code stays on the server until a registered Telegram link is prepared.
 */
export async function issueOwnedTelegramHandoff(
  client: ServiceClient, request: Request, input: unknown
): Promise<{ code: string } | null> {
  if (!getChatplaceHandoffSecret()) return null
  const proof = readBrowserOwnerForRequest(request), parsed = inputSchema.safeParse(input)
  if (!proof || !parsed.success) return null
  const { code, hash } = createTelegramHandoffCode()
  const { data, error } = await (client as SupabaseClient<OwnedHandoffDatabase>)
    .rpc('issue_owned_telegram_result_handoff', {
      p_owner_hash: proof.hash, p_code_hash: hash, p_session_id: parsed.data.sessionId,
      p_selected_type: parsed.data.selectedType, p_consent_version: parsed.data.consentVersion,
    }).abortSignal(AbortSignal.timeout(10_000))
  if (error?.code === 'P0001' && error.message === 'handoff_unavailable') return null
  if (error) throw new Error('Owned handoff issuance failed')
  if (data !== null && data !== undefined) throw new Error('Invalid owned handoff receipt')
  return { code }
}
