import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'

type AuthClient = Pick<SupabaseClient<Database>, 'auth' | 'rpc'>
export interface PasswordRecoveryState { error?: string; success?: boolean }

/** Authorize again at the mutation boundary; a rendered form grants no access. */
export async function updateRecoveredPassword(client: AuthClient, password: unknown, confirmation: unknown): Promise<PasswordRecoveryState> {
  if (typeof password !== 'string' || password.length < 8 || password.length > 72) {
    return { error: 'Пароль должен содержать от 8 до 72 символов.' }
  }
  if (password !== confirmation) return { error: 'Пароли не совпадают.' }
  const { data: { user }, error: userError } = await client.auth.getUser()
  if (userError || !user) return { error: 'Ссылка недействительна или срок её действия истёк. Запросите новое письмо восстановления.' }
  const { data: isAdmin, error: roleError } = await client.rpc('is_admin')
  if (roleError || isAdmin !== true) return { error: 'Доступ только для владельца.' }
  const { error } = await client.auth.updateUser({ password })
  if (error) return { error: 'Не удалось сохранить пароль. Попробуйте другой пароль или запросите новое письмо восстановления.' }
  // Invalidate existing refresh sessions after changing an owner's credential.
  await client.auth.signOut({ scope: 'global' })
  return { success: true }
}
