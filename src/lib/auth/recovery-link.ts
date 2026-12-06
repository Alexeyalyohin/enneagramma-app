import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'

/** Standard Supabase dashboard recovery emails use the implicit URL fragment. */
export function readRecoveryTokens(hash: string) {
  const params = new URLSearchParams(hash.replace(/^#/, ''))
  const accessToken = params.get('access_token')
  const refreshToken = params.get('refresh_token')
  if (params.get('error') || params.get('error_code') || params.get('type') !== 'recovery' || !accessToken || !refreshToken) return null
  return { access_token: accessToken, refresh_token: refreshToken }
}

export async function establishRecoverySession(
  client: Pick<SupabaseClient<Database>, 'auth' | 'rpc'>,
  tokens: NonNullable<ReturnType<typeof readRecoveryTokens>>,
): Promise<boolean> {
  const { error } = await client.auth.setSession(tokens)
  if (error) return false
  // Verify with Supabase; decoding a JWT or trusting browser state is insufficient.
  const { data: { user }, error: userError } = await client.auth.getUser()
  const { data: isAdmin, error: roleError } = user && !userError
    ? await client.rpc('is_admin') : { data: false, error: null }
  if (roleError || isAdmin !== true) {
    await client.auth.signOut({ scope: 'local' })
    return false
  }
  return true
}
