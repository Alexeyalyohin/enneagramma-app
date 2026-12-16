'use client'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import type { QuestionOption } from '@/lib/test-engine'

interface TriadCardProps {
  prompt: string
  options: QuestionOption[]
  onSelect: (value: string) => void
  disabled?: boolean
}

/** Карточка форсированного выбора: триада или tiebreak-пара (2–3 варианта). */
export function TriadCard({ prompt, options, onSelect, disabled = false }: TriadCardProps) {
  return (
    <Card className="p-5 sm:p-6">
      <CardHeader className="px-0 pt-0">
        <h2 data-step-heading tabIndex={-1} className="text-balance text-lg leading-snug font-medium focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring sm:text-xl">
          {prompt}
        </h2>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 px-0 pb-0">
        {options.map((option) => (
          <Button
            key={option.value}
            type="button"
            variant="outline"
            size="lg"
            disabled={disabled}
            onClick={() => onSelect(option.value)}
            className="h-auto min-h-11 w-full justify-start whitespace-normal px-4 py-3 text-left text-sm leading-snug"
          >
            {option.label}
          </Button>
        ))}
      </CardContent>
    </Card>
  )
}
