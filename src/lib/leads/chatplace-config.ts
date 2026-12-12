/** Private integration configuration; reject missing values and platform stubs. */
export function getChatplaceHandoffSecret(): string | null {
  const secret = process.env['CHATPLACE_HANDOFF_SECRET']
  return process.env['TELEGRAM_RESULT_HANDOFF_ENABLED'] === '1' && secret && /^[a-f0-9]{64}$/.test(secret)
    ? secret : null
}
