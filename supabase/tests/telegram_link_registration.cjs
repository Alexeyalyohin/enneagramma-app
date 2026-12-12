/* eslint-disable @typescript-eslint/no-require-imports -- Actual SQL in an isolated disposable database. */
const { PGlite } = require('@electric-sql/pglite')
const assert = require('node:assert/strict')
const { prepareLinkDatabase } = require('./telegram_handoff_fixture.cjs')

async function main() {
  const db = new PGlite()
  const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
  const hash = n => n.toString(16).padStart(64, '0')
  const begin = async (n, attempt = n, cap = 1) => (await db.query(
    'SELECT public.begin_telegram_link_registration($1,$2,$3) AS acquired', [hash(n), uuid(attempt), cap])).rows[0].acquired
  const finish = (attempt, state, remote = null) => db.query(
    'SELECT public.record_telegram_link_registration($1,$2,$3)', [uuid(attempt), state, remote === null ? null : uuid(remote)])
  const issue = (session, code) => db.query('SELECT public.issue_telegram_result_handoff($1,$2,3::smallint,$3)',
    [hash(code), uuid(session), 'synthetic-policy-v1'])
  try {
    await prepareLinkDatabase(db)
    await db.exec('SET ROLE service_role')
    for (const n of [1, 2, 3, 4, 5]) {
      await db.query(`INSERT INTO public.test_sessions(id,status,result) VALUES($1,'completed','{"type":3,"runner_up":6}')`, [uuid(n)])
      await issue(n, n)
    }
    assert.equal(await begin(999), false)
    await db.query(`UPDATE public.telegram_result_handoffs SET
      issued_at=statement_timestamp()-interval '16 minutes',
      consent_at=statement_timestamp()-interval '16 minutes',
      expires_at=statement_timestamp()-interval '1 minute' WHERE session_id=$1`, [uuid(4)])
    assert.equal(await begin(4, 4, 10), false, 'An expired code cannot start a new registration')
    await db.query('SELECT public.claim_telegram_result_handoff($1,$2,$3)', [hash(5), uuid(505), 123456789])
    assert.equal(await begin(5, 5, 10), false, 'A claimed code cannot start a new registration')
    assert.equal(await begin(1, 1, 0), false)
    assert.equal(await begin(1, 1, null), false)
    assert.equal(await begin(1), true)
    assert.equal(await begin(1), false, 'A lost begin receipt cannot authorize another remote POST')
    assert.equal(await begin(1, 11), false, 'A second worker cannot acquire the same code')
    assert.equal(await begin(2), false, 'Pending intent occupies capacity')
    await assert.rejects(() => issue(1, 11), /handoff_unavailable/)
    await finish(1, 'uncertain')
    await finish(1, 'uncertain')
    await assert.rejects(() => finish(1, 'rejected'), /link_registration_unavailable/,
      'An absent lookup or elapsed time does not prove remote non-creation')
    await assert.rejects(() => finish(1, 'registered'), /link_registration_unavailable/)
    assert.equal(await begin(2), false)
    await finish(1, 'registered', 101)
    await finish(1, 'registered', 101)
    await assert.rejects(() => finish(1, 'registered', 102), /link_registration_unavailable/)
    await assert.rejects(() => finish(1, 'uncertain'), /link_registration_unavailable/,
      'A delayed transport failure cannot overwrite positive reconciliation')
    // Expiry alone cannot free capacity or permit rotation of a remote live link.
    await db.exec("UPDATE public.telegram_link_registrations SET expires_at=clock_timestamp()-interval '1 second'")
    assert.equal(await begin(2), false)
    await assert.rejects(() => issue(1, 11), /handoff_unavailable/)
    await assert.rejects(() => finish(1, 'inactive', 102), /link_registration_unavailable/)
    await finish(1, 'inactive', 101)
    await finish(1, 'inactive', 101)
    await assert.rejects(() => finish(1, 'registered', 101), /link_registration_unavailable/)
    await issue(1, 11)
    assert.equal(await begin(2), true)
    await finish(2, 'rejected')
    assert.equal(await begin(2, 22), false, 'Even confirmed rejection does not retry the same POST intent')
    await issue(2, 22)
    assert.equal(await begin(22, 22), true)
    await finish(22, 'registered', 122)
    // Intent survives session deletion so a remote orphan is still counted/cleanable.
    await db.exec('RESET ROLE')
    await db.query('DELETE FROM public.test_sessions WHERE id=$1', [uuid(2)])
    await db.exec('SET ROLE service_role')
    const orphan = (await db.query('SELECT session_id,state,provider_link_id FROM public.telegram_link_registrations WHERE attempt_id=$1', [uuid(22)])).rows[0]
    assert.equal(orphan.session_id, null); assert.equal(orphan.state, 'registered'); assert.equal(orphan.provider_link_id, uuid(122))
    assert.equal(await begin(3), false)
    await finish(22, 'inactive', 122)
    // Explicit transaction rollback cannot leave a phantom reserved slot.
    await db.exec('BEGIN')
    assert.equal(await begin(3), true)
    await db.exec('ROLLBACK')
    assert.equal(await begin(3), true)
    const columns = (await db.query("SELECT column_name FROM information_schema.columns WHERE table_name='telegram_link_registrations' ORDER BY ordinal_position")).rows.map(r => r.column_name)
    assert.ok(!columns.some(name => /^(code|slug|url|api_key|telegram_id|client_id)$/.test(name)), 'No raw bearer link or identity in the ledger')
    for (const role of ['anon', 'authenticated']) {
      await db.exec(`RESET ROLE; SET ROLE ${role}`)
      await assert.rejects(() => begin(3), /permission denied/)
      await assert.rejects(() => finish(3, 'uncertain'), /permission denied/)
      await assert.rejects(() => db.query('SELECT * FROM public.telegram_link_registrations'), /permission denied/)
    }
    console.log('PASS: durable one-shot intent; capacity includes pending/uncertain/expired live links; positive-only reconciliation; no stale overwrite; guarded rotation; acknowledged deactivation; orphan preservation; rollback; no raw code/URL/identity; service-only access')
  } finally { await db.close() }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
