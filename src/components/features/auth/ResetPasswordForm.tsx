'use client'

import { useActionState } from 'react'
import { resetPasswordAction } from '@/app/auth/reset-password/actions'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

export function ResetPasswordForm() {
  const [state, action, pending] = useActionState(resetPasswordAction, {})
  if (state.success) {
    return <div role="status" className="space-y-4">
      <p>Пароль сохранён. Войдите с новым паролем.</p>
      <a href="/auth/login" className="underline">Войти</a>
    </div>
  }
  return <form action={action} className="flex flex-col gap-4">
    <div className="flex flex-col gap-1.5">
      <Label htmlFor="password">Новый пароль</Label>
      <Input id="password" name="password" type="password" autoComplete="new-password" minLength={8} maxLength={72} required disabled={pending} aria-describedby="password-help" />
      <p id="password-help" className="text-xs text-muted-foreground">От 8 до 72 символов.</p>
    </div>
    <div className="flex flex-col gap-1.5">
      <Label htmlFor="confirmation">Повторите пароль</Label>
      <Input id="confirmation" name="confirmation" type="password" autoComplete="new-password" minLength={8} maxLength={72} required disabled={pending} />
    </div>
    {state.error && <Alert variant="destructive" role="alert"><AlertDescription>{state.error}</AlertDescription></Alert>}
    <Button type="submit" disabled={pending}>{pending ? 'Сохраняем...' : 'Сохранить пароль'}</Button>
  </form>
}
