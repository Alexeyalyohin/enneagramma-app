import { createHash, randomBytes } from 'node:crypto'
import type { NextResponse } from 'next/server'
import { getChatplaceHandoffSecret } from '@/lib/leads/chatplace-config'

export const BROWSER_OWNER_COOKIE = '__Host-ennea-test-owner'
const MAX_AGE_SECONDS = 30 * 24 * 60 * 60
export interface BrowserOwnerProof { value: string; hash: string }

/** No URL, JSON or localStorage value can assert browser ownership. */
export function readBrowserOwner(request: Request): BrowserOwnerProof | null {
  const values = (request.headers.get('cookie') ?? '').split(';')
    .map(part => part.trim()).filter(part => part.startsWith(BROWSER_OWNER_COOKIE + '='))
  if (values.length !== 1) return null
  const value = values[0].slice(BROWSER_OWNER_COOKIE.length + 1)
  if (!/^[A-Za-z0-9_-]{43}$/.test(value)) return null
  return { value, hash: createHash('sha256').update(value, 'ascii').digest('hex') }
}

function isSameOriginOwnerRequest(request: Request): boolean {
  const url = new URL(request.url), site = request.headers.get('sec-fetch-site')
  return request.method === 'POST' && url.protocol === 'https:' && request.headers.get('origin') === url.origin
    && (site === null || site === 'same-origin')
}

/** Reject cross-origin/ambiguous browser requests before using an owner cookie. */
export function readBrowserOwnerForRequest(request: Request): BrowserOwnerProof | null {
  return isSameOriginOwnerRequest(request) ? readBrowserOwner(request) : null
}

/** Only newly created sessions receive proof, and only in the gated integration. */
export function browserOwnerForNewSession(request: Request): BrowserOwnerProof | null {
  if (!getChatplaceHandoffSecret() || !isSameOriginOwnerRequest(request)) return null
  const existing = readBrowserOwner(request)
  if (existing) return existing
  const value = randomBytes(32).toString('base64url')
  return { value, hash: createHash('sha256').update(value, 'ascii').digest('hex') }
}

export function setBrowserOwnerCookie(response: NextResponse, proof: BrowserOwnerProof): void {
  response.cookies.set(BROWSER_OWNER_COOKIE, proof.value, {
    httpOnly: true, secure: true, sameSite: 'none', partitioned: true,
    path: '/', maxAge: MAX_AGE_SECONDS,
  })
}
