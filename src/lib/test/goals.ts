export const TEST_COUNTER_ID = 94609713
export const TEST_GOALS = {
  start: 'ennea_test_start',
  q5: 'ennea_test_q5',
  q15: 'ennea_test_q15',
  completed: 'ennea_test_completed',
  telegram: 'ennea_test_tg_click',
  retest: 'ennea_test_retest',
} as const
export type TestGoal = (typeof TEST_GOALS)[keyof typeof TEST_GOALS]
export function isTestGoal(value: unknown): value is TestGoal {
  return typeof value === 'string' && Object.values(TEST_GOALS).some(goal => goal === value)
}
export function answerMilestoneGoals(before: number, after: number): TestGoal[] {
  const goals: TestGoal[] = []
  if (before < 5 && after >= 5) goals.push(TEST_GOALS.q5)
  if (before < 15 && after >= 15) goals.push(TEST_GOALS.q15)
  return goals
}
