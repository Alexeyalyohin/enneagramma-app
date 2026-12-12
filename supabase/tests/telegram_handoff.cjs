/* eslint-disable @typescript-eslint/no-require-imports -- Standalone PostgreSQL test using the existing optional PGlite harness. */
const { PGlite } = require('@electric-sql/pglite')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

async function main() {
  const exports = {}
  const filename = path.join(__dirname, '../../src/lib/leads/telegram-handoff-code.ts')
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, require }, { filename })
  const { createTelegramHandoffCode, hashTelegramHandoffCode } = exports
  const codes = Array.from({ length: 100 }, createTelegramHandoffCode)
  assert.equal(new Set(codes.map(x => x.code)).size, 100)
  for (const { code, hash } of codes) {
    assert.match(code, /^[A-Za-z0-9_-]{43}$/)
    assert.match(hash, /^[a-f0-9]{64}$/)
    assert.equal(hashTelegramHandoffCode(code), hash)
    assert.notEqual(hash, code)
  }
  for (const bad of [null, 1, {}, '', 'x'.repeat(42), 'x'.repeat(44), ' '.repeat(43), 'я'.repeat(43)]) {
    assert.equal(hashTelegramHandoffCode(bad), null)
  }

  const db = new PGlite()
  try {
    await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
      CREATE TABLE public.test_sessions (id uuid PRIMARY KEY, status text NOT NULL, result jsonb);
      GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
      GRANT SELECT ON public.test_sessions TO service_role;`)
    await db.exec(fs.readFileSync(path.join(__dirname, '../migrations/20261208190000_telegram_result_handoffs.sql'), 'utf8'))
    const session = '00000000-0000-4000-8000-000000000001'
    const second = '00000000-0000-4000-8000-000000000002'
    const unfinished = '00000000-0000-4000-8000-000000000003'
    const client = '00000000-0000-4000-8000-000000000004'
    const other = '00000000-0000-4000-8000-000000000005'
    await db.query(`INSERT INTO public.test_sessions VALUES
      ($1, 'completed', '{"type":3,"runner_up":6}'),
      ($2, 'completed', '{"type":9,"runner_up":1}'), ($3, 'in_progress', NULL)`, [session, second, unfinished])
    const issue = (hash, id = session, type = 3, version = 'policy-test-v1') => db.query(
      'SELECT public.issue_telegram_result_handoff($1,$2,$3::smallint,$4)', [hash, id, type, version])
    const claim = (hash, who = client, tg = '9007199254740991') => db.query(
      'SELECT * FROM public.claim_telegram_result_handoff($1,$2,$3::bigint)', [hash, who, tg])
    const denied = async (fn, message) => assert.rejects(fn, error => /handoff_unavailable/.test(error.message), message)
    await db.exec('SET ROLE service_role')
    await denied(() => issue(codes[0].hash, unfinished), 'Unfinished sessions cannot issue a code')
    await denied(() => issue(codes[0].hash, other), 'Missing sessions cannot issue a code')
    await denied(() => issue(codes[0].hash, session, 8), 'A third type cannot be substituted')
    await denied(() => issue(codes[0].hash, session, 3, ''), 'Consent version must be explicit')
    await denied(() => issue(codes[0].hash, session, 3, null), 'Missing consent version is rejected')
    await denied(() => issue('raw-secret'), 'Only code hashes reach storage')
    await issue(codes[0].hash)
    await denied(() => claim(codes[90].hash), 'Unknown codes are rejected')
    await denied(() => claim(codes[0].hash, client, '0'), 'Invalid Telegram identity is rejected')
    await issue(codes[1].hash, session, 6)
    await denied(() => claim(codes[0].hash), 'Reissue invalidates the earlier code')
    const expected = [{ session_id: session, selected_type: 6 }]
    assert.deepEqual((await claim(codes[1].hash)).rows, expected)
    assert.deepEqual((await claim(codes[1].hash)).rows, expected, 'Same identity retry is idempotent')
    await denied(() => claim(codes[1].hash, other), 'A second contact cannot claim the same code')
    await denied(() => claim(codes[1].hash, client, '123'), 'Same client with different Telegram ID cannot retry')
    await denied(() => claim(codes[1].hash, other, '9007199254740991'), 'Same Telegram ID with different client cannot retry')
    await denied(() => issue(codes[2].hash), 'A claimed session cannot be reassigned by issuing another code')
    // Same-owner delivery retries remain idempotent even after the code TTL.
    await db.exec('RESET ROLE')
    await db.query(`UPDATE public.telegram_result_handoffs SET issued_at=now()-interval '16 minutes',
      consent_at=now()-interval '16 minutes', expires_at=now()-interval '1 minute' WHERE session_id=$1`, [session])
    await db.exec('SET ROLE service_role')
    assert.deepEqual((await claim(codes[1].hash)).rows, expected)
    await denied(() => claim(codes[1].hash, other), 'Expiry does not release an existing owner')
    await issue(codes[3].hash, second, 9)
    await db.exec('RESET ROLE')
    await db.query(`UPDATE public.telegram_result_handoffs SET issued_at=now()-interval '16 minutes',
      consent_at=now()-interval '16 minutes', expires_at=now()-interval '1 minute' WHERE session_id=$1`, [second])
    await db.exec('SET ROLE service_role')
    await denied(() => claim(codes[3].hash), 'Expired unclaimed codes are rejected')
    await issue(codes[4].hash, second, 9)
    await db.exec('RESET ROLE')
    await db.exec(`CREATE FUNCTION public.reject_test_claim() RETURNS trigger LANGUAGE plpgsql
      AS $$ BEGIN RAISE EXCEPTION 'synthetic_claim_failure'; END $$;
      CREATE TRIGGER reject_test_claim BEFORE UPDATE ON public.telegram_result_handoffs
      FOR EACH ROW EXECUTE FUNCTION public.reject_test_claim();`)
    await db.exec('SET ROLE service_role')
    await assert.rejects(() => claim(codes[4].hash), /synthetic_claim_failure/)
    await db.exec('RESET ROLE')
    assert.equal((await db.query('SELECT claimed_at FROM public.telegram_result_handoffs WHERE session_id=$1', [second])).rows[0].claimed_at, null,
      'A failed claim must leave the code unconsumed')
    await db.exec('DROP TRIGGER reject_test_claim ON public.telegram_result_handoffs')
    await db.exec('SET ROLE service_role')
    assert.deepEqual((await claim(codes[4].hash)).rows, [{ session_id: second, selected_type: 9 }])
    await db.exec('RESET ROLE')
    const stored = (await db.query('SELECT * FROM public.telegram_result_handoffs WHERE session_id=$1', [session])).rows[0]
    assert.equal(stored.code_hash, codes[1].hash)
    assert.equal(stored.claimed_telegram_id, Number.MAX_SAFE_INTEGER)
    assert.equal(stored.consent_version, 'policy-test-v1')
    assert.ok(stored.claimed_at && stored.consent_at)
    assert.equal(JSON.stringify(stored).includes(codes[1].code), false)
    assert.equal((await db.query('SELECT result FROM public.test_sessions WHERE id=$1', [session])).rows[0].result.type, 3,
      'Selecting an alternative never rewrites the algorithm result')
    for (const role of ['anon', 'authenticated']) {
      await db.exec(`SET ROLE ${role}`)
      await assert.rejects(() => db.query('SELECT * FROM public.telegram_result_handoffs'), /permission denied/)
      await assert.rejects(() => issue(codes[4].hash), /permission denied/)
      await assert.rejects(() => claim(codes[1].hash), /permission denied/)
      await db.exec('RESET ROLE')
    }
    const flags = (await db.query(`SELECT relrowsecurity FROM pg_class WHERE oid='public.telegram_result_handoffs'::regclass`)).rows[0]
    assert.equal(flags.relrowsecurity, true)
    console.log('PASS: opaque code hashes; complete-session/type/consent guards; rotation; expiration; idempotency; identity conflict; claimed-session protection; RLS/RPC restrictions; unchanged result')
  } finally { await db.close() }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
