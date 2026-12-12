/** All writers use the same locked SQL policy; callers never supply a type to persist. */
import { z } from 'zod'
import { ConflictError } from '@/lib/errors'
import type { ServiceClient } from '@/lib/supabase/types'
import type { Database } from '@/types/database'
import type { SupabaseClient } from '@supabase/supabase-js'

export interface TypeAssignmentOutcome { applied: boolean }
type Receipt = { session_id: string | null; selected_type: number | null; applied: boolean }
// Contracts from unapplied local migrations, not generated production types.
type ResultDatabase = Database & { public: { Functions: {
  refresh_lead_test_result: { Args: { p_lead_id: string }; Returns: Receipt[] }
  attach_test_session_to_lead: {
    Args: { p_session_id: string; p_lead_id: string; p_allow_new_binding: boolean; p_owner_hash: string | null }; Returns: Receipt[]
  }
} } }
const receiptSchema = z.array(z.strictObject({
  session_id: z.uuid().nullable(), selected_type: z.number().int().min(1).max(9).nullable(), applied: z.boolean(),
}).refine(row => (row.session_id === null) === (row.selected_type === null)
  && (row.session_id !== null || !row.applied))).length(1)

function outcome(data: unknown, error: { code?: string; message?: string } | null): TypeAssignmentOutcome {
  if (error?.code === 'P0001' && error.message === 'session_link_unavailable') {
    // Reuse existing validation copy; do not reveal another session's owner.
    throw new ConflictError('Проверьте введённые данные', 'SESSION_LINK_UNAVAILABLE')
  }
  if (error) throw new Error('Lead result request failed')
  const parsed = receiptSchema.safeParse(data)
  if (!parsed.success) throw new Error('Invalid lead result receipt')
  return { applied: parsed.data[0].applied }
}

export async function applyTypeToLead(client: ServiceClient, leadId: string): Promise<TypeAssignmentOutcome> {
  const { data, error } = await (client as SupabaseClient<ResultDatabase>)
    .rpc('refresh_lead_test_result', { p_lead_id: leadId }).abortSignal(AbortSignal.timeout(10_000))
  return outcome(data, error)
}

/** New binding authority comes only from resolveLead.created, never a request field. */
export async function attachTestSessionToLead(
  client: ServiceClient, leadId: string, sessionId: string, created: boolean, ownerHash: string | null = null
): Promise<TypeAssignmentOutcome> {
  const { data, error } = await (client as SupabaseClient<ResultDatabase>)
    .rpc('attach_test_session_to_lead', { p_session_id: sessionId, p_lead_id: leadId, p_allow_new_binding: created, p_owner_hash: ownerHash })
    .abortSignal(AbortSignal.timeout(10_000))
  return outcome(data, error)
}
