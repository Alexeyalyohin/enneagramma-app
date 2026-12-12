import { createHash, randomBytes } from 'node:crypto'

/** Server-only bearer code. Never log the code or store it in the database. */
export function createTelegramHandoffCode(): { code: string; hash: string } {
  const code = randomBytes(32).toString('base64url')
  return { code, hash: hashTelegramHandoffCode(code)! }
}

/** Reject malformed external input before hashing or looking up a code. */
export function hashTelegramHandoffCode(code: unknown): string | null {
  if (typeof code !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(code)) return null
  return createHash('sha256').update(code, 'ascii').digest('hex')
}
