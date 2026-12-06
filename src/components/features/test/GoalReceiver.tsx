'use client'

import { useEffect } from 'react'
import { isParentGoalMessage } from '@/lib/test/goal-transport'
import { TEST_COUNTER_ID } from '@/lib/test/goals'

type Ym = ((...args: unknown[]) => void) & { a?: unknown[][]; l?: number }
let initialized = false

/** The SDK runs at a fixed URL with no referrer, outside the question/result DOM. */
export function GoalReceiver() {
  useEffect(() => {
    if (window.location.hostname !== 'test.enneagramma.one' || window.parent === window) return
    const target = window as Window & { ym?: Ym }
    function onMessage(event: MessageEvent) {
      if (!isParentGoalMessage(event)) return
      try {
        if (!initialized) {
          const queue: Ym = (...args) => { (queue.a ??= []).push(args) }
          queue.l = Date.now()
          target.ym = queue
          const safeUrl = `${window.location.origin}/test`
          queue(TEST_COUNTER_ID, 'init', {
            defer: true, webvisor: false, clickmap: false, trackLinks: false,
            trackHash: false, accurateTrackBounce: false, sendTitle: false,
            disableYtm: true, ecommerce: false, url: safeUrl, referrer: '',
          })
          queue(TEST_COUNTER_ID, 'hit', safeUrl, { referer: safeUrl, title: 'Тест Эннеаграммы' })
          const script = document.createElement('script')
          script.async = true
          script.src = 'https://mc.yandex.ru/metrika/tag.js'
          document.head.append(script)
          initialized = true
        }
        target.ym?.(TEST_COUNTER_ID, 'reachGoal', event.data.goal, {}, () => {
          console.info('[enneagramma] goal sent:', event.data.goal)
        })
      } catch { /* A blocked counter must not affect test completion. */ }
    }
    window.addEventListener('message', onMessage)
    window.parent.postMessage({ type: 'enneagramma:test-goals-ready' }, window.location.origin)
    return () => window.removeEventListener('message', onMessage)
  }, [])
  return null
}
