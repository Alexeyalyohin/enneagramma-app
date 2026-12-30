'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { RETEST_URL } from '@/lib/test/start-reason'

type CopyState = { kind: 'idle' | 'copied' } | { kind: 'manual'; url: string }

interface ResultActionsProps {
  sessionId: string
  onRetest: () => void
}

export function ResultActions({ sessionId, onRetest }: ResultActionsProps) {
  const [copyState, setCopyState] = useState<CopyState>({ kind: 'idle' })

  async function copyResultLink() {
    const url = new URL(`/test/result/${sessionId}`, window.location.origin).href
    setCopyState({ kind: 'idle' })
    try {
      await navigator.clipboard.writeText(url)
      setCopyState({ kind: 'copied' })
    } catch {
      setCopyState({ kind: 'manual', url })
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-3 [&>*]:h-auto [&>*]:min-h-11 [&>*]:max-w-full [&>*]:py-2 [&>*]:whitespace-normal">
        <Button type="button" variant="outline" size="lg" onClick={copyResultLink}>
          Скопировать ссылку
        </Button>
        <Button render={<Link href={RETEST_URL} onNavigate={onRetest} />} nativeButton={false} variant="outline" size="lg">
          Пройти заново
        </Button>
      </div>
      <p role="status" aria-atomic="true" className={copyState.kind === 'copied' ? 'text-sm text-muted-foreground' : 'sr-only'}>
        {copyState.kind === 'copied' ? 'Ссылка скопирована' : ''}
      </p>
      {copyState.kind === 'manual' && (
        <label className="flex flex-col gap-2 text-sm text-muted-foreground">
          Скопируй ссылку вручную
          <input
            type="text"
            readOnly
            value={copyState.url}
            onFocus={(event) => event.currentTarget.select()}
            className="rounded-lg border border-muted-foreground bg-background px-3 py-2 text-foreground"
          />
        </label>
      )}
    </div>
  )
}
