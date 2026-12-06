# Quiz goals in Yandex Metrika

Counter: 94609713. The existing marketing-site counter and legacy goals remain.

| Approved name | Exact identifier | Metrika goal ID |
| --- | --- | --- |
| Тест: начало | ennea_test_start | 723800884 |
| Тест: ответ на 5-й вопрос | ennea_test_q5 | 723801770 |
| Тест: ответ на 15-й вопрос | ennea_test_q15 | 723803056 |
| Тест: завершение | ennea_test_completed | 723803548 |
| Тест: клик по Telegram | ennea_test_tg_click | 723803593 |
| Тест: повторный старт | ennea_test_retest | 723803649 |

All six use the target-event type and **Совпадает** matching. Session creation,
answers and submission must succeed before the corresponding goal is queued.
Only crossing the 5/15-answer boundary emits a milestone. Telegram is emitted
after the handoff API succeeds; it measures the accepted CTA action, not a bot
start or purchase. The repeat goal accompanies a new marked session start.

The visible quiz never loads the Metrika SDK. A hidden same-origin iframe at
the fixed `/test/analytics` URL handles static goal names. Its iframe attribute,
HTTP header and metadata all specify no-referrer. Both message directions check
origin and source, and the receiver allows only the six named goals. Neither
the session/result UUID, answers, type, contact fields nor visible-page URL is
included in a message or goal parameters. The SDK's initial hit uses `/test`.
Webvisor, clickmap, title collection, link tracking, ecommerce and YTM are off
in this receiver. Auth/admin pages do not create the iframe. Localhost/preview
hosts do not send goals.

Deduplication uses sessionStorage keyed by the internal test-session ID and goal,
with an in-memory fallback when storage is disabled. This avoids duplicates
within a tab and across its reloads; it is not cross-device deduplication.
Delivery is best-effort: blockers/network failures must not break the quiz.
The server-side event/session report remains the independent operational source.

Checks: `node scripts/check-test-goals.cjs`, `npm run test:protocol`,
`node scripts/check-password-recovery.cjs`, `npm run lint`, `npm run build`,
`npm audit`. Live acceptance uses one synthetic repeat test and the goal-send
callbacks/report. A Telegram consent checkbox is a manual acceptance step;
the agent must not submit the owner's consent or send a bot message.
