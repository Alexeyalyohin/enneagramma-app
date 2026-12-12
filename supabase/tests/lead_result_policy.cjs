/* eslint-disable @typescript-eslint/no-require-imports -- Actual SQL policy in a disposable database. */
const { PGlite } = require('@electric-sql/pglite')
const assert = require('node:assert/strict')
const { prepareLinkDatabase } = require('./telegram_handoff_fixture.cjs')

async function main() {
  const db = new PGlite()
  try {
    await prepareLinkDatabase(db)
    await db.exec('SET ROLE service_role')
    const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
    const first = (await db.query(`INSERT INTO public.leads(phone) VALUES('+79990000001') RETURNING id`)).rows[0].id
    const other = (await db.query(`INSERT INTO public.leads(phone) VALUES('+79990000002') RETURNING id`)).rows[0].id
    const tgLead = (await db.query(`INSERT INTO public.leads(telegram_id) VALUES(123456789) RETURNING id`)).rows[0].id
    const createSession = (id, type, wing, lead = null) => db.query(`INSERT INTO public.test_sessions(id,status,result,lead_id)
      VALUES($1,'completed',$2,$3)`, [uuid(id), JSON.stringify({ type, wing, runner_up: 6 }), lead])
    const attach = (id, target = first, allow = false) => db.query('SELECT * FROM public.attach_test_session_to_lead($1,$2,$3)', [uuid(id), target, allow])
    const refresh = (target = first) => db.query('SELECT * FROM public.refresh_lead_test_result($1)', [target])
    await createSession(1, 3, 2)
    await assert.rejects(() => attach(1), /session_link_unavailable/, 'Existing contact lookup is not authority for a new binding')
    assert.deepEqual((await attach(1, first, true)).rows, [{ session_id: uuid(1), selected_type: 3, applied: true }])
    assert.deepEqual((await attach(1)).rows, [{ session_id: uuid(1), selected_type: 3, applied: false }])
    await assert.rejects(() => attach(1, other, true), /session_link_unavailable/)
    assert.equal((await db.query('SELECT lead_id FROM public.test_sessions WHERE id=$1', [uuid(1)])).rows[0].lead_id, first)
    await new Promise(resolve => setTimeout(resolve, 10))
    await createSession(2, 8, 7, first)
    assert.deepEqual((await refresh()).rows, [{ session_id: uuid(2), selected_type: 8, applied: true }])
    assert.deepEqual((await attach(1)).rows, [{ session_id: uuid(2), selected_type: 8, applied: false }], 'Late capture uses the latest result')
    assert.deepEqual((await refresh()).rows, [{ session_id: uuid(2), selected_type: 8, applied: false }], 'Late submit hook cannot write its old argument')
    await createSession(10, 3, 'broken-wing', first)
    assert.equal((await refresh()).rows[0].selected_type, 3)
    assert.equal((await db.query('SELECT wing FROM public.leads WHERE id=$1', [first])).rows[0].wing, null,
      'Malformed legacy wing is not cast unsafely or invented')
    await createSession(3, 4, 3)
    await assert.rejects(() => attach(3, tgLead, true), /session_link_unavailable/)
    assert.equal((await db.query('SELECT lead_id FROM public.test_sessions WHERE id=$1', [uuid(3)])).rows[0].lead_id, null)
    // Unknown historical completion may be attached to a new phone lead, but no date/type is fabricated.
    assert.deepEqual((await attach(99, other, true)).rows, [{ session_id: null, selected_type: null, applied: false }])
    await assert.rejects(() => refresh(uuid(999)), /lead_result_unavailable/)
    // Any later update failure rolls the new association back.
    await db.exec('RESET ROLE')
    await db.exec(`CREATE FUNCTION public.reject_policy_write() RETURNS trigger LANGUAGE plpgsql
      AS $$ BEGIN RAISE EXCEPTION 'synthetic_policy_failure'; END $$;
      CREATE TRIGGER reject_policy_write BEFORE UPDATE ON public.leads FOR EACH ROW EXECUTE FUNCTION public.reject_policy_write();`)
    await db.exec('SET ROLE service_role')
    await assert.rejects(() => attach(3, other, true), /synthetic_policy_failure/)
    assert.equal((await db.query('SELECT lead_id FROM public.test_sessions WHERE id=$1', [uuid(3)])).rows[0].lead_id, null)
    await db.exec('RESET ROLE; DROP TRIGGER reject_policy_write ON public.leads')
    for (const role of ['anon', 'authenticated']) {
      await db.exec(`SET ROLE ${role}`)
      await assert.rejects(() => refresh(), /permission denied/)
      await assert.rejects(() => attach(3, other, true), /permission denied/)
      await db.exec('RESET ROLE')
    }
    console.log('PASS: shared ordered result policy; existing-owner-only retries; new-binding guard; no reassignment or Telegram takeover; legacy date preservation; transaction rollback; RPC permissions')
  } finally { await db.close() }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
