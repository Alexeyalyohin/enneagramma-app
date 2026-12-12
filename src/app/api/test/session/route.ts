/**
 * POST /api/test/session — создать сессию теста.
 * Чертёж.md, БЛОК 3, GROUP «Тест». Публичный роут, rate-limit 10/мин на IP.
 */

import { z } from 'zod'
import type { NextRequest } from 'next/server'
import { ERROR_CODES, apiError, apiSuccess, readJsonBody } from '@/lib/api-response'
import { RATE_LIMITS, enforceRateLimit } from '@/lib/rate-limit'
import { createServiceClient } from '@/lib/supabase/service'
import { recordEvent } from '@/lib/events'
import { cleanTestAttribution } from '@/lib/test/attribution'
import { RETEST_START_REASON } from '@/lib/test/start-reason'
import { toApiErrorResponse } from '@/lib/errors'
import { logError } from '@/lib/logger'
import { TEST_VERSION, buildProgress, computeNextStep } from '@/lib/test-engine'
import { compatibilityMatrix, publicNextStep } from '@/lib/test/public-protocol'
import { browserOwnerForNewSession, setBrowserOwnerCookie } from '@/lib/test/browser-owner'
import type { Database } from '@/types/database'
import type { SupabaseClient } from '@supabase/supabase-js'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Local contract from the pending owner migration; generated DB types stay unchanged.
type OwnedSessionDatabase = Database & { public: { Tables: { test_sessions: {
  Insert: { browser_owner_hash?: string | null }
} } } }

const bodySchema = z.object({
  utm: z.unknown().optional(),
  start_reason: z.literal(RETEST_START_REASON).optional(),
})

export async function POST(request: NextRequest) {
  const limited = enforceRateLimit(request, 'test-session-create', RATE_LIMITS.testSessionCreate)
  if (limited) return limited

  try {
    const body = await readJsonBody(request)
    if (!body.ok) return body.response

    const parsed = bodySchema.safeParse(body.body)
    if (!parsed.success) {
      return apiError(400, ERROR_CODES.VALIDATION_ERROR, 'Некорректное тело запроса')
    }

    const supabase = createServiceClient()
    const owner = browserOwnerForNewSession(request)
    // The pending ownership migration adds this optional insert field. Never return it.
    const sessionRecord = {
      version: TEST_VERSION, answers: [], status: 'in_progress',
      ...(owner ? { browser_owner_hash: owner.hash } : {}),
    }

    const { data, error } = await (supabase as SupabaseClient<OwnedSessionDatabase>)
      .from('test_sessions')
      .insert(sessionRecord)
      .select('id')
      .single()

    if (error || !data) {
      logError('api.test.session.insert_failed', {
        pg_code: error?.code && /^[A-Z0-9]{5}$/.test(error.code) ? error.code : 'unknown',
      })
      return apiError(500, ERROR_CODES.SESSION_CREATE_FAILED, 'Не удалось создать сессию')
    }

    await recordEvent(supabase, {
      eventType: 'test_started',
      sessionId: data.id,
      metadata: {
        ...cleanTestAttribution(parsed.data.utm),
        ...(parsed.data.start_reason ? { start_reason: parsed.data.start_reason } : {}),
      },
    })

    const response = apiSuccess(
      {
        session_id: data.id,
        version: TEST_VERSION,
        first_block: 'triads',
        // Первый вопрос отдаём сразу: иначе клиенту нужен лишний round-trip,
        // а тест открывается во фрейме Tilda, где каждый запрос заметен.
        next: publicNextStep(computeNextStep([])),
        progress: buildProgress([]),
        matrix: compatibilityMatrix(),
      },
      201,
      { 'Cache-Control': 'private, no-store' }
    )
    if (owner) setBrowserOwnerCookie(response, owner)
    return response
  } catch (error) {
    return toApiErrorResponse(error, 'api.test.session.failed')
  }
}
