'use client'

/**
 * Основное действие на экране результата — «Получить полный разбор в
 * Telegram» (Чертёж.md, US-002; БЛОК 4 «Экран: Результат»). Заменяет форму
 * с телефоном: телефоном разбор не доставить, а Telegram закрывает основную
 * аудиторию.
 *
 * Ссылку на бота отдаёт `/api/leads/telegram-start`: статическая ссылка
 * своего типа из src/config/telegram-links.ts (заодно роут пишет клик в
 * воронку).
 *
 * `selectedType` — тип, показанный на экране ИМЕННО СЕЙЧАС (primary или
 * альтернатива после переключателя AlternativeTypeSwitch). Передаётся в
 * `/api/leads/telegram-start` при каждом клике, чтобы ссылка вела на тот тип,
 * на который человек реально смотрел, а не всегда исходный алгоритмический.
 */

import { useState } from 'react'
import { LoaderCircle, Send } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { toast } from '@/components/ui/toast'
import { apiPost } from '@/lib/fetch-api'
import { TEST_GOALS } from '@/lib/test/goals'
import { reportTestGoal } from '@/lib/test/goal-transport'

interface TelegramStartResponse {
  bot_deep_link: string
}

interface TelegramCTAProps {
  sessionId: string
  /** Тип, показанный на экране прямо сейчас — см. пояснение в шапке файла. */
  selectedType: number
}

export function TelegramCTA({ sessionId, selectedType }: TelegramCTAProps) {
  const [consent, setConsent] = useState(false)
  const [loading, setLoading] = useState(false)
  const [fallbackLink, setFallbackLink] = useState<{ sessionId: string; selectedType: number; href: string } | null>(null)
  const readyHref = consent && fallbackLink?.sessionId === sessionId && fallbackLink.selectedType === selectedType
    ? fallbackLink.href
    : null

  async function handleClick() {
    if (!consent || loading) return
    // Окно создаётся до сетевого запроса, пока браузер учитывает клик пользователя.
    let popup: Window | null = null
    try {
      popup = window.open('about:blank', '_blank')
      if (popup) popup.opener = null
    } catch {
      popup?.close()
      popup = null
    }

    setLoading(true)
    try {
      const result = await apiPost<TelegramStartResponse>('/api/leads/telegram-start', {
        session_id: sessionId,
        consent_152fz: true,
        selected_type: selectedType,
      })
      if (!result.ok) {
        popup?.close()
        toast.add({ title: 'Не удалось перейти в Telegram', description: result.error.message, type: 'error' })
        return
      }

      const href = result.data.bot_deep_link
      reportTestGoal(sessionId, TEST_GOALS.telegram)
      if (popup && !popup.closed) {
        try {
          const link = popup.document.createElement('a')
          link.href = href
          link.rel = 'noreferrer'
          popup.document.body.append(link)
          link.click()
          return
        } catch {
          // Например, пользователь успел перейти с пустой вкладки на другой сайт.
        }
      }
      // Повторный клик по обычной ссылке работает и при запрете всплывающих окон.
      setFallbackLink({ sessionId, selectedType, href })
    } catch {
      popup?.close()
      toast.add({ title: 'Не удалось перейти в Telegram', type: 'error' })
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="flex flex-col gap-4 rounded-xl border border-primary/30 bg-primary/5 p-[min(1.25rem,5vw)] sm:p-6">
      <div>
        <p className="text-lg font-semibold text-foreground">Получи полный разбор в Telegram</p>
        <p className="text-sm text-muted-foreground">
          Пришлём подробный портрет твоего типа и разборы — прямо в Telegram.
        </p>
      </div>

      <div className="flex items-start gap-2">
        <Checkbox
          id="telegram-consent"
          checked={consent}
          onCheckedChange={(checked) => {
            setConsent(checked === true)
            if (checked !== true) setFallbackLink(null)
          }}
          disabled={loading}
        />
        <div className="flex flex-col items-start gap-1">
          <Label htmlFor="telegram-consent" className="text-xs leading-snug font-normal text-muted-foreground">
            Согласен(на) на обработку персональных данных в соответствии с 152-ФЗ
          </Label>
          <a
            href="https://enneagramma.one/policy"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-6 items-center text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground"
          >
            Политика конфиденциальности
          </a>
        </div>
      </div>

      <Button
        render={readyHref ? <a href={readyHref} target="_top" rel="noreferrer" /> : undefined}
        nativeButton={!readyHref}
        onClick={readyHref ? undefined : handleClick}
        disabled={!consent || loading}
        size="lg"
        className="h-auto min-h-12 w-full justify-center py-3 text-base font-semibold whitespace-normal text-center sm:w-auto sm:px-8"
      >
        {loading ? (
          <>
            <LoaderCircle className="animate-spin" aria-hidden="true" />
            Открываем...
          </>
        ) : (
          <>
            <Send aria-hidden="true" />
            Получить полный разбор в Telegram
          </>
        )}
      </Button>
    </div>
  )
}
