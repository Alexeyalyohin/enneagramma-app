/* eslint-disable @typescript-eslint/no-require-imports -- Real session handler and SQL in a disposable database. */
const { PGlite } = require('@electric-sql/pglite')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const { createHash } = require('node:crypto')
const { prepareLinkDatabase } = require('../supabase/tests/telegram_handoff_fixture.cjs')

async function main() {
  const db = new PGlite(), repo = path.resolve(__dirname, '..'), env = {}, cache = new Map(), events = [], logs = []
  let issueCalls = 0, insertError = false, rpcError = false, resolution, failedOwnerHash
  const client = {
    from(table) {
      assert.equal(table, 'test_sessions')
      let row
      return {
        insert(value) { row = value; return this }, select(columns) { assert.equal(columns, 'id'); return this },
        async single() {
          if (insertError) {
            failedOwnerHash = row.browser_owner_hash
            return { data: null, error: { code: failedOwnerHash, message: failedOwnerHash } }
          }
          const result = await db.query(`INSERT INTO public.test_sessions(version,answers,status,browser_owner_hash)
            VALUES($1,$2,$3,$4) RETURNING id`, [row.version, JSON.stringify(row.answers), row.status, row.browser_owner_hash ?? null])
          return { data: result.rows[0], error: null }
        },
      }
    },
    rpc(name, args) {
      assert.ok(['issue_owned_telegram_result_handoff', 'attach_test_session_to_lead'].includes(name))
      if (name === 'issue_owned_telegram_result_handoff') issueCalls++
      return { async abortSignal(signal) {
        assert.ok(signal instanceof AbortSignal)
        if (rpcError) return { data: null, error: { code: 'XX000', message: 'do-not-leak-cookie-or-sql' } }
        try {
          if (name === 'attach_test_session_to_lead') {
            const result = await db.query('SELECT * FROM public.attach_test_session_to_lead($1,$2,$3,$4)',
              [args.p_session_id, args.p_lead_id, args.p_allow_new_binding, args.p_owner_hash])
            return { data: result.rows, error: null }
          }
          await db.query('SELECT public.issue_owned_telegram_result_handoff($1,$2,$3,$4::smallint,$5)',
            [args.p_owner_hash, args.p_code_hash, args.p_session_id, args.p_selected_type, args.p_consent_version])
          return { data: null, error: null }
        } catch (error) { return { data: null, error: { code: error.code, message: error.message } } }
      } }
    },
  }
  const mocks = new Map([
    ['@/lib/supabase/service', { createServiceClient: () => client }],
    ['@/lib/events', { recordEvent: async (_, event) => events.push(event) }],
    ['@/lib/leads/identity', { resolveLead: async () => resolution }],
    ['@/lib/logger', { logError: (...args) => logs.push(args), logWarn: (...args) => logs.push(args) }],
    ['@/lib/rate-limit', { RATE_LIMITS: { testSessionCreate: 10, leadsCapture: 10 }, enforceRateLimit: () => null }],
  ])
  function load(file) {
    file = path.resolve(repo, file)
    if (cache.has(file)) return cache.get(file)
    const exports = {}; cache.set(file, exports)
    const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText
    vm.runInNewContext(code, { exports, process: { env }, Request, Response, Headers, Buffer, AbortSignal, Date, URL,
      require(name) {
        if (mocks.has(name)) return mocks.get(name)
        if (name.startsWith('@/') || name.startsWith('.')) {
          const target = name.startsWith('@/') ? path.join(repo, 'src', name.slice(2)) : path.resolve(path.dirname(file), name)
          return load(fs.existsSync(target + '.ts') ? target + '.ts' : path.join(target, 'index.ts'))
        }
        return require(name)
      },
    }, { filename: file })
    return exports
  }
  try {
    const { issueOwnedTelegramHandoff } = load('src/lib/leads/issue-owned-telegram-handoff.ts')
    const { BROWSER_OWNER_COOKIE } = load('src/lib/test/browser-owner.ts')
    const create = load('src/app/api/test/session/route.ts')
    await prepareLinkDatabase(db); await db.exec('SET ROLE service_role')
    const request = (cookie, origin = 'https://test.enneagramma.one') => new Request('https://test.enneagramma.one/api/test/session', {
      method: 'POST', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...(origin ? { origin } : {}) }, body: '{}',
    })
    let response = await create.POST(request())
    assert.equal(response.status, 201); assert.equal(response.headers.get('set-cookie'), null)
    env.CHATPLACE_CALLBACKS_ONLY_ENABLED = '1'; env.CHATPLACE_HANDOFF_SECRET = 'b'.repeat(64)
    response = await create.POST(request())
    assert.equal(response.status, 201); assert.equal(response.headers.get('set-cookie'), null)
    const callbackSession = (await response.json()).data.session_id
    assert.equal((await db.query('SELECT browser_owner_hash FROM public.test_sessions WHERE id=$1', [callbackSession])).rows[0].browser_owner_hash, null)
    assert.equal(await issueOwnedTelegramHandoff(client, request(`${BROWSER_OWNER_COOKIE}=${'c'.repeat(43)}`), {
      sessionId: callbackSession, selectedType: 3, consent152fz: true, consentVersion: 'test-policy-v1',
    }), null)
    assert.equal(issueCalls, 0, 'Callback-only enablement must never reach browser handoff issuance SQL')
    env.TELEGRAM_RESULT_HANDOFF_ENABLED = '1'; env.CHATPLACE_HANDOFF_SECRET = 'build-stub'
    response = await create.POST(request())
    assert.equal(response.headers.get('set-cookie'), null)
    env.CHATPLACE_HANDOFF_SECRET = 'b'.repeat(64)
    response = await create.POST(request(null, 'https://other.example'))
    assert.equal(response.status, 201)
    assert.equal(response.headers.get('set-cookie'), null, 'A cross-origin bootstrap must not establish or replace owner proof')
    response = await create.POST(request())
    assert.equal(response.status, 201)
    const header = response.headers.get('set-cookie')
    assert.ok(header)
    for (const attr of ['HttpOnly', 'Secure', 'Path=/', 'SameSite=None', 'Partitioned', 'Max-Age=2592000']) assert.ok(header.toLowerCase().includes(attr.toLowerCase()))
    assert.equal(/domain=/i.test(header), false)
    const cookie = header.split(';')[0], raw = cookie.slice(cookie.indexOf('=') + 1)
    assert.ok(cookie.startsWith(BROWSER_OWNER_COOKIE + '=')); assert.match(raw, /^[A-Za-z0-9_-]{43}$/)
    const json = await response.json(), id = json.data.session_id
    const stored = (await db.query('SELECT browser_owner_hash,browser_owner_expires_at,created_at FROM public.test_sessions WHERE id=$1', [id])).rows[0]
    assert.equal(stored.browser_owner_hash, createHash('sha256').update(raw).digest('hex'))
    assert.ok(stored.browser_owner_expires_at - stored.created_at >= 30 * 24 * 60 * 60 * 1000 - 1000)
    assert.equal(JSON.stringify({ json, events }).includes(raw), false)
    assert.equal(JSON.stringify({ json, events }).includes(stored.browser_owner_hash), false)
    assert.equal(JSON.stringify(json).includes('browser_owner'), false)
    response = await create.POST(request(cookie))
    assert.equal(response.headers.get('set-cookie').split(';')[0], cookie, 'Same browser keeps one proof across sessions')
    const secondId = (await response.json()).data.session_id
    await db.query(`UPDATE public.test_sessions SET status='completed',result='{"type":3,"wing":2,"runner_up":6}' WHERE id=$1`, [secondId])
    const phoneLead = (await db.query(`INSERT INTO public.leads(phone) VALUES('+79990000001') RETURNING id`)).rows[0].id
    resolution = { lead: { id: phoneLead }, created: true, merged: false, mergedFrom: null }
    const capture = load('src/app/api/leads/capture/route.ts')
    const captureRequest = (proof, origin = 'https://test.enneagramma.one') => new Request('https://test.enneagramma.one/api/leads/capture', {
      method: 'POST', headers: { 'content-type': 'application/json', origin, ...(proof ? { cookie: proof } : {}) },
      body: JSON.stringify({ session_id: secondId, phone: '+79990000001', consent_152fz: true, owner_hash: stored.browser_owner_hash }),
    })
    assert.equal((await capture.POST(captureRequest())).status, 409, 'Public result UUID and spoofed form hash cannot bypass proof')
    assert.equal((await capture.POST(captureRequest(cookie, 'https://other.example'))).status, 409)
    assert.equal((await db.query('SELECT lead_id FROM public.test_sessions WHERE id=$1', [secondId])).rows[0].lead_id, null)
    assert.equal((await capture.POST(captureRequest(cookie))).status, 200)
    const metadataMismatch = request(cookie)
    metadataMismatch.headers.set('sec-fetch-site', 'cross-site')
    insertError = true
    response = await create.POST(request())
    assert.equal(response.status, 500); assert.equal(response.headers.get('set-cookie'), null)
    assert.equal(JSON.stringify(logs).includes(failedOwnerHash), false, 'Insert errors must not forward proof hashes or raw SQL details to logs')
    insertError = false
    await db.query(`UPDATE public.test_sessions SET status='completed',result='{"type":3,"wing":2,"runner_up":6}' WHERE id=$1`, [id])
    const input = { sessionId: id, selectedType: 3, consent152fz: true, consentVersion: 'test-policy-v1' }
    const beforeInvalid = issueCalls
    for (const req of [request(), request(`${BROWSER_OWNER_COOKIE}=${'c'.repeat(43)}`), request(cookie, 'https://other.example'), request(cookie, ''), request(cookie + '; ' + cookie), metadataMismatch]) {
      assert.equal(await issueOwnedTelegramHandoff(client, req, input), null)
    }
    assert.equal(issueCalls, beforeInvalid + 1, 'Only a well-formed same-origin cookie may reach SQL ownership verification')
    const before = issueCalls
    assert.equal(await issueOwnedTelegramHandoff(client, request(cookie), { ...input, consent152fz: false }), null)
    assert.equal(issueCalls, before)
    const issued = await issueOwnedTelegramHandoff(client, request(cookie), input)
    assert.match(issued.code, /^[A-Za-z0-9_-]{43}$/)
    const record = (await db.query('SELECT code_hash FROM public.telegram_result_handoffs WHERE session_id=$1', [id])).rows[0]
    assert.equal(record.code_hash, createHash('sha256').update(issued.code).digest('hex'))
    assert.equal(await issueOwnedTelegramHandoff(client, request(cookie), { ...input, sessionId: '00000000-0000-4000-8000-000000000099' }), null)
    rpcError = true
    await assert.rejects(() => issueOwnedTelegramHandoff(client, request(cookie), input), /Owned handoff issuance failed/)
    rpcError = false
    await assert.rejects(() => db.query('UPDATE public.test_sessions SET browser_owner_hash=$2 WHERE id=$1', [id, 'd'.repeat(64)]), /session_owner_immutable/)
    await assert.rejects(() => db.query(`UPDATE public.test_sessions SET browser_owner_expires_at=now()+interval '60 days' WHERE id=$1`, [id]), /session_owner_immutable/)
    await db.query(`UPDATE public.test_sessions SET browser_owner_expires_at=now()-interval '1 second' WHERE id=$1`, [id])
    assert.equal(await issueOwnedTelegramHandoff(client, request(cookie), input), null, 'Server expiry applies even if a stale cookie is manually supplied')
    for (const role of ['anon', 'authenticated']) {
      await db.exec(`RESET ROLE; SET ROLE ${role}`)
      await assert.rejects(() => db.query('SELECT public.issue_owned_telegram_result_handoff($1,$2,$3,3::smallint,$4)',
        [stored.browser_owner_hash, 'e'.repeat(64), id, 'test-policy-v1']), /permission denied/)
    }
    console.log('PASS: disabled/stubbed unchanged session flow; HttpOnly secure host/partition cookie; hash-only storage; same-origin consent-bound issuance; wrong/missing/duplicate cookie and legacy rejection; immutable proof and server expiry; no JSON/analytics secret; RPC permissions')
  } finally { await db.close() }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
