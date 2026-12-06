export const RETEST_START_REASON = 'result_retest'
export const RETEST_URL = '/test?retest=1'

/** A route marker expresses intent; the event is written only on session creation. */
export function readTestStartReason(search: string): typeof RETEST_START_REASON | undefined {
  return new URLSearchParams(search).get('retest') === '1' ? RETEST_START_REASON : undefined
}
