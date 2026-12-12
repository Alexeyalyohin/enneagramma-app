/* eslint-disable @typescript-eslint/no-require-imports -- Exercise actual migrations in disposable PostgreSQL. */
const { PGlite } = require('@electric-sql/pglite')
const assert = require('node:assert/strict')
const { prepareLinkDatabase } = require('./telegram_handoff_fixture.cjs')

async function main() {
  const db = new PGlite()
  try {
    await prepareLinkDatabase(db)
    const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
    const hash = n => n.toString(16).padStart(64, '0')
    const result = (type, wing, runner = 6) => JSON.stringify({ type, wing, runner_up: runner, confidence: 0.8 })
    const session = (n, type = 3, wing = 2, lead = null) => db.query(
      `INSERT INTO public.test_sessions(id,status,result,lead_id) VALUES ($1,'completed',$2,$3)`, [uuid(n), result(type, wing), lead])
    const issue = (n, type = 3) => db.query('SELECT public.issue_telegram_result_handoff($1,$2,$3::smallint,$4)', [hash(n), uuid(n), type, 'policy-test-v1'])
    const link = (n, client = 100, tg = '123456789') => db.query(
      'SELECT * FROM public.link_telegram_result_handoff($1,$2,$3::bigint)', [hash(n), uuid(client), tg])
    const lead = async () => (await db.query('SELECT * FROM public.leads WHERE telegram_id=123456789')).rows[0]
    const reject = fn => assert.rejects(fn, /handoff_unavailable/)
    await db.exec('SET ROLE service_role')
    await reject(() => issue(99), 'Unknown historical completion must not be invented')
    assert.equal((await db.query('SELECT completed_at FROM public.test_sessions WHERE id=$1', [uuid(99)])).rows[0].completed_at, null)
    await session(1)
    const completed = (await db.query('SELECT completed_at FROM public.test_sessions WHERE id=$1', [uuid(1)])).rows[0].completed_at
    await db.query(`UPDATE public.test_sessions SET updated_at=now()+interval '10 days', completed_at=now()+interval '10 days' WHERE id=$1`, [uuid(1)])
    assert.deepEqual((await db.query('SELECT completed_at FROM public.test_sessions WHERE id=$1', [uuid(1)])).rows[0].completed_at, completed,
      'A later metadata update cannot change completion order')
    await issue(1, 6)
    assert.deepEqual((await link(1)).rows, [{ session_id: uuid(1), selected_type: 6 }])
    const first = await lead()
    assert.equal(first.chatplace_client_id, uuid(100))
    assert.equal(first.enneagram_type, 6)
    assert.equal(first.wing, null, 'Never copy the original type wing to an alternative')
    assert.equal(first.subscribed_telegram, false)
    assert.equal(first.consent_152fz, true)
    assert.ok(first.consent_at)
    assert.equal((await db.query('SELECT lead_id FROM public.test_sessions WHERE id=$1', [uuid(1)])).rows[0].lead_id, first.id)
    assert.deepEqual((await link(1)).rows, [{ session_id: uuid(1), selected_type: 6 }])
    assert.equal((await db.query('SELECT count(*)::int AS n FROM public.leads')).rows[0].n, 1)
    await reject(() => link(1, 101))

    // Both codes are pending; deliver the newer completion first.
    await session(2, 4, 3); await issue(2, 4)
    await new Promise(resolve => setTimeout(resolve, 10))
    await session(3, 5, 4); await issue(3, 5)
    assert.deepEqual((await link(3)).rows, [{ session_id: uuid(3), selected_type: 5 }])
    assert.deepEqual((await link(2)).rows, [{ session_id: uuid(3), selected_type: 5 }], 'Delayed older callback returns the current result')
    assert.deepEqual((await link(1)).rows, [{ session_id: uuid(3), selected_type: 5 }], 'Old delivery retry cannot restore an older type')
    assert.equal((await lead()).enneagram_type, 5)
    assert.equal((await lead()).wing, 4)
    assert.equal((await db.query('SELECT result FROM public.test_sessions WHERE id=$1', [uuid(1)])).rows[0].result.type, 3)

    // A session started earlier can finish later and must win by completion time.
    await db.query(`INSERT INTO public.test_sessions(id,status,lead_id,created_at) VALUES ($1,'in_progress',$2,now()-interval '2 days')`, [uuid(4), first.id])
    await session(5, 7, 6, first.id); await issue(5, 7); await link(5)
    await new Promise(resolve => setTimeout(resolve, 10))
    await db.query(`UPDATE public.test_sessions SET status='completed',result=$2 WHERE id=$1`, [uuid(4), result(8, 7)])
    await issue(4, 8)
    assert.deepEqual((await link(4)).rows, [{ session_id: uuid(4), selected_type: 8 }])
    const stableDate = (await lead()).test_result_completed_at
    await db.query(`UPDATE public.test_sessions SET updated_at=now()+interval '20 days' WHERE id=$1`, [uuid(5)])
    assert.deepEqual((await link(5)).rows, [{ session_id: uuid(4), selected_type: 8 }])
    assert.deepEqual((await lead()).test_result_completed_at, stableDate)

    // A failed lead write must roll back both the claim and session association.
    await session(6); await issue(6)
    await db.exec('RESET ROLE')
    await db.exec(`CREATE FUNCTION public.reject_lead_update() RETURNS trigger LANGUAGE plpgsql
      AS $$ BEGIN RAISE EXCEPTION 'synthetic_lead_failure'; END $$;
      CREATE TRIGGER reject_lead_update BEFORE UPDATE ON public.leads FOR EACH ROW EXECUTE FUNCTION public.reject_lead_update();`)
    await db.exec('SET ROLE service_role')
    await assert.rejects(() => link(6, 300, '333333333'), /synthetic_lead_failure/)
    assert.equal((await db.query('SELECT count(*)::int AS n FROM public.leads WHERE telegram_id=333333333')).rows[0].n, 0,
      'A newly inserted lead is also rolled back on later failure')
    await assert.rejects(() => link(6), /synthetic_lead_failure/)
    assert.equal((await db.query('SELECT claimed_at FROM public.telegram_result_handoffs WHERE session_id=$1', [uuid(6)])).rows[0].claimed_at, null)
    assert.equal((await db.query('SELECT lead_id FROM public.test_sessions WHERE id=$1', [uuid(6)])).rows[0].lead_id, null)
    await db.exec('RESET ROLE; DROP TRIGGER reject_lead_update ON public.leads; SET ROLE service_role')
    await link(6)

    // An older delivery may see a newer linked but not-yet-claimed result.
    // The later claim of that same session must still apply its chosen alternative.
    await session(10, 3, 2, first.id); await issue(10, 6)
    assert.deepEqual((await link(6)).rows, [{ session_id: uuid(10), selected_type: 3 }])
    assert.deepEqual((await link(10)).rows, [{ session_id: uuid(10), selected_type: 6 }])
    assert.equal((await lead()).wing, null)
    // Exact completion ties have a stable UUID order, not callback order.
    await db.query(`INSERT INTO public.test_sessions(id,status,result,lead_id) VALUES
      ($1,'completed',$3,$5),($2,'completed',$4,$5)`, [uuid(12), uuid(13), result(3, 2), result(9, 1), first.id])
    const tie = (await db.query('SELECT completed_at FROM public.test_sessions WHERE id IN ($1,$2)', [uuid(12), uuid(13)])).rows
    assert.deepEqual(tie[0].completed_at, tie[1].completed_at)
    await issue(12, 3); await issue(13, 9)
    await link(13)
    assert.deepEqual((await link(12)).rows, [{ session_id: uuid(13), selected_type: 9 }])
    await db.query('UPDATE public.leads SET subscribed_telegram=true WHERE id=$1', [first.id])
    await link(1)
    assert.equal((await lead()).subscribed_telegram, true, 'Existing subscription preference is not overwritten either')

    // Do not move a phone-owned session to a different existing Telegram lead.
    const phoneLead = (await db.query(`INSERT INTO public.leads(phone) VALUES('+79990000000') RETURNING id`)).rows[0].id
    await session(7, 3, 2, phoneLead); await issue(7)
    await reject(() => link(7))
    assert.equal((await db.query('SELECT lead_id FROM public.test_sessions WHERE id=$1', [uuid(7)])).rows[0].lead_id, phoneLead)
    assert.equal((await db.query('SELECT claimed_at FROM public.telegram_result_handoffs WHERE session_id=$1', [uuid(7)])).rows[0].claimed_at, null)
    await reject(() => link(7, 200, '222222222'))
    // An existing independently identified Telegram lead may be reused.
    const identifiedLead = (await db.query(`INSERT INTO public.leads(phone,telegram_id) VALUES('+79990000001',222222222) RETURNING id`)).rows[0].id
    await session(9, 3, 2, identifiedLead); await issue(9)
    assert.deepEqual((await link(9, 200, '222222222')).rows, [{ session_id: uuid(9), selected_type: 3 }])
    assert.equal((await db.query('SELECT chatplace_client_id FROM public.leads WHERE id=$1', [identifiedLead])).rows[0].chatplace_client_id, uuid(200))
    await session(8); await issue(8)
    await reject(() => link(8, 100, '333333333'))
    await reject(() => link(8, 201, '222222222'))
    assert.equal((await db.query('SELECT claimed_at FROM public.telegram_result_handoffs WHERE session_id=$1', [uuid(8)])).rows[0].claimed_at, null)
    for (const role of ['anon', 'authenticated']) {
      await db.exec(`RESET ROLE; SET ROLE ${role}`)
      await assert.rejects(() => link(8), /permission denied/)
    }
    console.log('PASS: immutable completion time; atomic lead/session/code link; latest completion ordering and current-result retries; consent without subscription; alternative wing; identity conflicts; rollback; service-only RPC')
  } finally { await db.close() }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
