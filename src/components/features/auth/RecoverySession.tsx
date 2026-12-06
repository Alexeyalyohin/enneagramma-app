'use client'

import { useEffect, useRef, useState } from 'react'
import { createBrowserClient } from '@supabase/ssr'
import type { Database } from '@/types/database'
import { readRecoveryTokens, establishRecoverySession } from '@/lib/auth/recovery-link'
import { ResetPasswordForm } from '@/components/features/auth/ResetPasswordForm'

export function RecoverySession({ initialAllowed }: { initialAllowed: boolean }) {
  const started = useRef(false)
  const [status, setStatus] = useState<'loading' | 'ready' | 'invalid'>('loading')
  useEffect(() => {
    if (started.current) return
    started.current = true
    async function initialize(): Promise<'ready' | 'invalid'> {
      const hash = window.location.hash
      const tokens = readRecoveryTokens(hash)
      // Remove credentials/errors before any asynchronous work. Never persist or log them.
      window.history.replaceState(null, '', window.location.pathname)
      if (!tokens) return !hash && initialAllowed ? 'ready' : 'invalid'
      const client = createBrowserClient<Database>(
        process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
        { isSingleton: false, auth: { detectSessionInUrl: false } },
      )
      return await establishRecoverySession(client, tokens) ? 'ready' : 'invalid'
    }
    initialize().then(setStatus).catch(() => setStatus('invalid'))
  }, [initialAllowed])
  if (status === 'loading') return <p role="status">Проверяем ссылку...</p>
  if (status === 'invalid') return <p role="alert">Ссылка недействительна или срок её действия истёк. Запросите новое письмо восстановления.</p>
  return <ResetPasswordForm />
}
