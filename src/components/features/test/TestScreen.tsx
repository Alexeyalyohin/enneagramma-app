'use client'

import { useEffect, useRef } from 'react'
import { LoaderCircle, TriangleAlert } from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { useTestSession } from '@/lib/test/useTestSession'
import { BackButton } from './BackButton'
import { PortraitPickCard } from './PortraitPickCard'
import { TestIntro } from './TestIntro'
import { TestProgress } from './TestProgress'
import { TestSkeleton } from './TestSkeleton'
import { TriadCard } from './TriadCard'

/** Оркестратор экрана `/test` (Чертёж.md, БЛОК 4 «Экран: Тест»). */
export function TestScreen() {
  const {
    phase,
    lastResult,
    step,
    progress,
    canGoBack,
    answerError,
    isSavingAnswer,
    submitError,
    fatalMessage,
    selectOption,
    retryAnswer,
    goBack,
    submitTest,
    restart,
    beginTest,
  } = useTestSession()

  const stepContainer = useRef<HTMLDivElement>(null)
  const focusStep = phase === 'active' && step
    ? step.kind === 'ready' ? 'ready' : step.question_id
    : null

  useEffect(() => {
    if (focusStep) stepContainer.current?.querySelector<HTMLElement>('[data-step-heading]')?.focus()
  }, [focusStep])

  if (phase === 'loading') {
    return (
      <div className="mx-auto w-full max-w-[640px] px-4 py-8 sm:py-12 lg:max-w-[900px]">
        <TestSkeleton />
      </div>
    )
  }

  if (phase === 'intro') {
    return (
      <div className="mx-auto w-full max-w-[640px] px-4 py-8 sm:py-12 lg:max-w-[900px]">
        <TestIntro onStart={beginTest} lastResult={lastResult} />
      </div>
    )
  }

  if (phase === 'fatal') {
    return (
      <div className="mx-auto flex w-full max-w-[640px] flex-col items-center gap-4 px-4 py-20 text-center">
        <TriangleAlert className="size-8 text-destructive" aria-hidden="true" />
        <p className="text-base text-foreground">{fatalMessage ?? 'Не удалось начать тест'}</p>
        <Button onClick={restart}>Начать заново</Button>
      </div>
    )
  }

  if (!step || !progress) return null

  return (
    <div ref={stepContainer} className="mx-auto flex w-full max-w-[640px] flex-col gap-5 px-4 py-8 sm:py-12">
      <TestProgress kind={step.kind} progress={progress} />

      {step.kind === 'ready' && (
        <div className="flex flex-col items-center gap-4 rounded-xl border border-border bg-card p-6 text-center">
          <h2 data-step-heading tabIndex={-1} className="text-lg font-medium focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring">Готово.</h2>
          <p className="text-sm text-muted-foreground">Посмотрим, что получилось.</p>
          {submitError && (
            <Alert variant="destructive" className="text-left">
              <TriangleAlert aria-hidden="true" />
              <AlertTitle>Не удалось получить результат</AlertTitle>
              <AlertDescription>{submitError}</AlertDescription>
            </Alert>
          )}
          <Button onClick={submitTest} disabled={phase === 'submitting'}>
            {phase === 'submitting' ? (
              <>
                <LoaderCircle className="animate-spin" aria-hidden="true" />
                Считаем...
              </>
            ) : (
              'Посмотреть результат'
            )}
          </Button>
        </div>
      )}

      {step.kind === 'portrait_pick' && (
        <>
          <PortraitPickCard candidates={step.candidates} onPick={(type) => selectOption(String(type))} disabled={isSavingAnswer} />
          {answerError && (
            <Alert variant="destructive">
              <TriangleAlert aria-hidden="true" />
              <AlertTitle>Не удалось сохранить выбор</AlertTitle>
              <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
                <span>{answerError}</span>
                <Button type="button" size="sm" variant="outline" onClick={retryAnswer}>
                  Повторить
                </Button>
              </AlertDescription>
            </Alert>
          )}
        </>
      )}

      {(step.kind === 'triad' || step.kind === 'tiebreak') && (
        <>
          <TriadCard
            prompt={step.prompt}
            options={step.options}
            onSelect={selectOption}
            disabled={isSavingAnswer}
          />
          {answerError && (
            <Alert variant="destructive">
              <TriangleAlert aria-hidden="true" />
              <AlertTitle>Не удалось сохранить ответ</AlertTitle>
              <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
                <span>{answerError}</span>
                <Button type="button" size="sm" variant="outline" onClick={retryAnswer}>
                  Повторить
                </Button>
              </AlertDescription>
            </Alert>
          )}
        </>
      )}

      <div>
        <BackButton onClick={goBack} disabled={!canGoBack || isSavingAnswer} />
      </div>
    </div>
  )
}
