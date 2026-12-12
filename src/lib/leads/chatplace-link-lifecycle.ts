import { z } from 'zod'
import { hashTelegramHandoffCode } from '@/lib/leads/telegram-handoff-code'
import { callChatplaceReferralTool, chatplaceLinkConfigSchema, verifyChatplaceHandoffReceipt } from '@/lib/leads/chatplace-referral-api'
import type { VerifiedHandoffLink } from '@/lib/leads/chatplace-referral-api'

const hashSchema = z.string().regex(/^[a-f0-9]{64}$/)

/** Bounded discovery of exactly one matching receipt. Absence is never rejection.
 * No raw code/URL is returned, and no create operation is used for reconciliation.
 */
export async function findChatplaceHandoffLink(config: unknown, codeHash: unknown): Promise<VerifiedHandoffLink | null> {
  const parsed = chatplaceLinkConfigSchema.safeParse(config), hash = hashSchema.safeParse(codeHash)
  if (!parsed.success || !hash.success) return null
  const result = await callChatplaceReferralTool(parsed.data.apiKey, 'ref_links_list', {})
  if (!result.ok || !Array.isArray(result.value) || result.value.length > 200) return null
  // Count matching codes before receipt validation: a duplicate or malformed
  // matching entry must not silently disappear and make discovery look unique.
  const candidates = result.value.filter(value => value && typeof value === 'object'
    && hashTelegramHandoffCode(value.utm) === hash.data)
  if (candidates.length !== 1) return null
  return verifyChatplaceHandoffReceipt(candidates[0], parsed.data, hash.data)
}

/** Read the expected ID and verify full ownership metadata, not just status. */
export async function readChatplaceHandoffLink(config: unknown, linkId: unknown, codeHash: unknown): Promise<VerifiedHandoffLink | null> {
  const parsed = chatplaceLinkConfigSchema.safeParse(config), id = z.uuid().safeParse(linkId), hash = hashSchema.safeParse(codeHash)
  if (!parsed.success || !id.success || !hash.success) return null
  const result = await callChatplaceReferralTool(parsed.data.apiKey, 'ref_links_get', { refLinkId: id.data })
  if (!result.ok) return null
  const receipt = verifyChatplaceHandoffReceipt(result.value, parsed.data, hash.data)
  return receipt?.id === id.data ? receipt : null
}

/** Internal, on one explicitly selected ledger link. No scheduler or bulk action.
 * Caller enforces expiry/revocation and updates SQL only after this positive read.
 */
export async function deactivateChatplaceHandoffLink(config: unknown, linkId: unknown, codeHash: unknown): Promise<VerifiedHandoffLink | null> {
  const parsed = chatplaceLinkConfigSchema.safeParse(config)
  if (!parsed.success) return null
  const before = await readChatplaceHandoffLink(parsed.data, linkId, codeHash)
  if (!before) return null
  if (before.status === 'inactive') return before
  await callChatplaceReferralTool(parsed.data.apiKey, 'ref_links_change_status', { refLinkId: before.id, status: 'inactive' })
  // A lost write response may follow success. Only a fresh verified inactive
  // receipt acknowledges deactivation; no second mutation is sent here.
  const after = await readChatplaceHandoffLink(parsed.data, before.id, codeHash)
  return after?.status === 'inactive' ? after : null
}
