import type { Metadata } from 'next'
import { isAdminSession } from '@/lib/auth/admin'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { RecoverySession } from '@/components/features/auth/RecoverySession'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = {
  title: 'Восстановление пароля — Эннеаграмма.one',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
}

export default async function ResetPasswordPage() {
  const allowed = await isAdminSession()
  return <main className="flex flex-1 items-center justify-center bg-background px-4 py-12">
    <Card className="w-full max-w-sm p-6">
      <CardHeader className="px-0 pt-0"><CardTitle className="text-xl">Восстановление пароля</CardTitle></CardHeader>
      <CardContent className="px-0 pb-0">
        <RecoverySession initialAllowed={allowed} />
      </CardContent>
    </Card>
  </main>
}
