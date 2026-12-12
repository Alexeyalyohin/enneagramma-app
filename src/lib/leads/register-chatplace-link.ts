import { chatplaceLinkConfigSchema, callChatplaceReferralTool, verifyChatplaceHandoffReceipt } from '@/lib/leads/chatplace-referral-api'
import type { ReferralFailure, ReferralFailureClass } from '@/lib/leads/chatplace-referral-api'
import { hashTelegramHandoffCode } from '@/lib/leads/telegram-handoff-code'

export type { ChatplaceLinkConfig } from '@/lib/leads/chatplace-referral-api'
export type LinkRegistration = { ok: true; id: string; url: string }
  | { ok: false; reason: ReferralFailure; mayHaveCreated: boolean; failureClass?: ReferralFailureClass }

/** Internal only: callers gate issuance and reconcile uncertain creation before retrying. */
export async function registerChatplaceLink(config: unknown, code: unknown): Promise<LinkRegistration> {
  const parsed = chatplaceLinkConfigSchema.safeParse(config)
  if (!parsed.success) return { ok: false, reason: 'configuration', mayHaveCreated: false }
  const hash = hashTelegramHandoffCode(code)
  if (!hash) return { ok: false, reason: 'input', mayHaveCreated: false }
  const { apiKey, automationId, variableId } = parsed.data, slug = 'eh_' + code
  const result = await callChatplaceReferralTool(apiKey, 'ref_links_create', {
    automationId, variableId, name: 'Enneagramma result handoff', slug, utm: code,
    keepPriority: true, status: 'active', tagIds: [],
  })
  if (!result.ok) return { ok: false, reason: result.reason, mayHaveCreated: result.mayHaveExecuted,
    ...(result.failureClass ? { failureClass: result.failureClass } : {}) }
  const receipt = verifyChatplaceHandoffReceipt(result.value, parsed.data, hash)
  if (!receipt || receipt.status !== 'active') return { ok: false, reason: 'invalid_response', mayHaveCreated: true }
  return { ok: true, id: receipt.id, url: 'https://t.me/Enneagramma_one_bot?start=' + slug }
}
