import type { Metadata } from 'next'
import { GoalReceiver } from '@/components/features/test/GoalReceiver'

export const metadata: Metadata = {
  title: 'Эннеаграмма',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
}
export default function TestAnalyticsPage() { return <GoalReceiver /> }
