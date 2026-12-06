'use server'

import { headers } from 'next/headers'
import { createClient } from '@/lib/supabase/server'
import { updateRecoveredPassword, type PasswordRecoveryState } from '@/lib/auth/password-recovery'
import { getClientIpFromHeaderLookup, rateLimit, RATE_LIMITS } from '@/lib/rate-limit'

export async function resetPasswordAction(_state: PasswordRecoveryState, form: FormData): Promise<PasswordRecoveryState> {
  const headerList = await headers()
  const ip = getClientIpFromHeaderLookup(name => headerList.get(name))
  if (!rateLimit(`password-reset:${ip}`, RATE_LIMITS.login).ok) {
    return { error: 'Слишком много попыток. Подождите минуту и попробуйте снова.' }
  }
  try {
    return await updateRecoveredPassword(await createClient(), form.get('password'), form.get('confirmation'))
  } catch {
    return { error: 'Не удалось сохранить пароль. Попробуйте ещё раз.' }
  }
}
