import { isTestGoal, type TestGoal } from './goals'

const READY = 'enneagramma:test-goals-ready'
export const GOAL_MESSAGE = 'enneagramma:test-goal'
const seen = new Set<string>()
const pending: TestGoal[] = []
let frame: HTMLIFrameElement | null = null
let ready = false

function flush() {
  if (!ready || !frame?.contentWindow) return
  while (pending.length) {
    frame.contentWindow.postMessage({ type: GOAL_MESSAGE, goal: pending[0] }, window.location.origin)
    pending.shift()
  }
}

/** Only static goal names leave the visible quiz. Session IDs stay in this document's storage. */
export function reportTestGoal(sessionId: string, goal: TestGoal): boolean {
  if (typeof window === 'undefined' || window.location.hostname !== 'test.enneagramma.one' || !isTestGoal(goal) || !sessionId) return false
  const key = `enneagramma:goal:${sessionId}:${goal}`
  if (seen.has(key)) return false
  try { if (window.sessionStorage.getItem(key)) return false } catch { /* Memory dedup still works. */ }
  try {
    if (!frame) {
      frame = document.createElement('iframe')
      frame.src = new URL('/test/analytics', window.location.origin).href
      frame.hidden = true
      frame.title = 'Статистика теста'
      frame.referrerPolicy = 'no-referrer'
      frame.setAttribute('aria-hidden', 'true')
      frame.tabIndex = -1
      window.addEventListener('message', event => {
        if (event.origin !== window.location.origin || event.source !== frame?.contentWindow || event.data?.type !== READY) return
        ready = true
        try { flush() } catch { /* Analytics must not interrupt the quiz. */ }
      })
      document.body.append(frame)
    }
    if (pending.length >= 50) return false
    pending.push(goal)
    seen.add(key)
    try { window.sessionStorage.setItem(key, '1') } catch { /* Storage can be disabled. */ }
    flush()
    return true
  } catch {
    return false
  }
}

export function isParentGoalMessage(event: MessageEvent): event is MessageEvent<{ type: string; goal: TestGoal }> {
  return window.parent !== window && event.origin === window.location.origin && event.source === window.parent &&
    event.data?.type === GOAL_MESSAGE && isTestGoal(event.data.goal)
}
