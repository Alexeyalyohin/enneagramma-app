/** Private integration configuration; reject missing values and platform stubs. */
function readHandoffSecret(): string | null {
  const secret = process.env['CHATPLACE_HANDOFF_SECRET']
  return secret && /^[a-f0-9]{64}$/.test(secret) ? secret : null
}

export function getChatplaceHandoffSecret(): string | null {
  return process.env['TELEGRAM_RESULT_HANDOFF_ENABLED'] === '1' ? readHandoffSecret() : null
}

/** Private callback acceptance can precede public browser ownership/issuance. */
export function getChatplaceCallbackSecret(): string | null {
  return process.env['CHATPLACE_CALLBACKS_ONLY_ENABLED'] === '1'
    ? readHandoffSecret() : getChatplaceHandoffSecret()
}
