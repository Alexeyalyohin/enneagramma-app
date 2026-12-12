/* eslint-disable @typescript-eslint/no-require-imports -- Execute the real route with disposable PostgreSQL and a local RPC transport. */
const { PGlite } = require('@electric-sql/pglite')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const assert = require('node:assert/strict')
const ts = require('typescript')
const { createHash } = require('node:crypto')
const { prepareLinkDatabase } = require('../supabase/tests/telegram_handoff_fixture.cjs')

async function main() {
  const db = new PGlite()
  const repo = path.resolve(__dirname, '..')
  const env = {}
  const logs = []
  let factoryCalls = 0, rpcCalls = 0, mode = 'db'
  const cache = new Map()
  const service = { createServiceClient() {
    factoryCalls++
    return { rpc(name, args) {
      rpcCalls++
      assert.equal(name, 'link_telegram_result_handoff')
      assert.equal(Object.keys(args).sort().join(','), 'p_client_id,p_code_hash,p_telegram_id')
      return { async abortSignal(signal) {
        assert.ok(signal instanceof AbortSignal)
        if (mode === 'throw') throw new Error('do-not-log-secret-or-identity')
        if (mode === 'error') return { data: null, error: { code: 'XX000', message: 'do-not-log-secret-or-identity' } }
        if (mode === 'bad-response') return { data: [{ session_id: 'broken', selected_type: 17 }], error: null }
        try {
          const result = await db.query('SELECT * FROM public.link_telegram_result_handoff($1,$2,$3::bigint)',
            [args.p_code_hash, args.p_client_id, args.p_telegram_id])
          return { data: result.rows, error: null }
        } catch (error) { return { data: null, error: { code: error.code, message: error.message } } }
      } }
    } }
  } }
  function load(file) {
    file = path.resolve(repo, file)
    if (cache.has(file)) return cache.get(file)
    const exports = {}
    cache.set(file, exports)
    const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText
    vm.runInNewContext(code, { exports, process: { env }, Request, Response, Headers, Buffer, TextDecoder,
      AbortSignal, Date, console: { error: x => logs.push(x), info: x => logs.push(x), warn: x => logs.push(x) },
      require(name) {
        if (name === '@/lib/supabase/service') return service
        if (name.startsWith('@/')) return load('src/' + name.slice(2) + '.ts')
        return require(name)
      },
    }, { filename: file })
    return exports
  }
  try {
    const { POST } = load('src/app/api/integrations/chatplace/claim/route.ts')
    await prepareLinkDatabase(db)
    const session = '00000000-0000-4000-8000-000000000001'
    const client = '00000000-0000-4000-8000-000000000002'
    const other = '00000000-0000-4000-8000-000000000003'
    const code = 'a'.repeat(43), secret = 'b'.repeat(64)
    const hash = createHash('sha256').update(code).digest('hex')
    await db.query(`INSERT INTO public.test_sessions(id,status,result) VALUES ($1,'completed','{"type":3,"runner_up":6}')`, [session])
    await db.exec('SET ROLE service_role')
    await db.query('SELECT public.issue_telegram_result_handoff($1,$2,6::smallint,$3)', [hash, session, 'test-policy-v1'])
    const payload = { code, client_id: client, telegram_id: '123456789' }
    const request = (body = JSON.stringify(payload), headers = {}) => new Request('https://example.test/api/integrations/chatplace/claim', {
      method: 'POST', headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json', 'x-forwarded-for': '192.0.2.1', ...headers }, body,
    })
    async function check(req, status, dbAllowed = false) {
      const before = factoryCalls
      const response = await POST(req)
      assert.equal(response.status, status)
      assert.equal(response.headers.get('cache-control'), 'private, no-store')
      assert.equal(response.headers.get('x-robots-tag'), 'noindex, nofollow')
      if (!dbAllowed) assert.equal(factoryCalls, before, 'Rejected requests must not initialize a privileged client')
      const body = await response.text()
      for (const sensitive of [code, secret, 'do-not-log-secret-or-identity', client, '123456789']) assert.equal(body.includes(sensitive), false)
      return JSON.parse(body)
    }
    await check(request(), 503)
    env.TELEGRAM_RESULT_HANDOFF_ENABLED = '1'
    await check(request(), 503)
    for (const badSecret of ['short', 'auto-generated-stub-for-build', 'c'.repeat(63), 'C'.repeat(64)]) {
      env.CHATPLACE_HANDOFF_SECRET = badSecret
      await check(request(), 503)
    }
    env.CHATPLACE_HANDOFF_SECRET = secret
    env.TELEGRAM_RESULT_HANDOFF_ENABLED = '0'
    for (const badFlag of ['', '0', 'true', 'auto-generated-stub-for-build']) {
      env.CHATPLACE_CALLBACKS_ONLY_ENABLED = badFlag
      await check(request(), 503)
    }
    env.CHATPLACE_CALLBACKS_ONLY_ENABLED = '1'
    env.CHATPLACE_HANDOFF_SECRET = 'build-stub'
    await check(request(), 503)
    env.CHATPLACE_HANDOFF_SECRET = secret
    for (const auth of ['', 'Basic abc', `Bearer ${'c'.repeat(64)}`, `Bearer ${secret}extra`]) {
      await check(request('not-json', { authorization: auth }), 401)
    }
    await check(request('{}', { 'content-type': 'text/plain' }), 415)
    await check(request('not-json'), 400)
    for (const bad of [null, {}, { ...payload, code: 'x' }, { ...payload, client_id: 'not-a-uuid' },
      { ...payload, telegram_id: 123456789 }, { ...payload, telegram_id: '0' }, { ...payload, telegram_id: '9007199254740992' },
      { ...payload, telegram_id: 'abc' }, { ...payload, telegram_id: '1e3' }, { ...payload, telegram_id: '-1' },
      { ...payload, telegram_id: ' 123 ' }, { ...payload, telegram_id: '12345678901234567' },
      { ...payload, selected_type: 9 }, { ...payload, session_id: session }]) await check(request(JSON.stringify(bad)), 400)
    await check(request(' '.repeat(2049)), 413)
    await check(request('{}', { 'content-length': '2049' }), 413)
    // Missing Content-Length does not bypass the byte bound on chunked input.
    let cancelled = false
    const stream = new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(2049)) }, cancel() { cancelled = true } })
    const streamedRequest = request()
    await check(new Request(streamedRequest.url, { method: 'POST', headers: streamedRequest.headers, body: stream, duplex: 'half' }), 413)
    assert.equal(cancelled, true)
    assert.deepEqual(await check(request(), 200, true), { data: { session_id: session, selected_type: 6 } })
    // The existing full-integration gate continues to permit callbacks too.
    env.CHATPLACE_CALLBACKS_ONLY_ENABLED = '0'; env.TELEGRAM_RESULT_HANDOFF_ENABLED = '1'
    assert.deepEqual(await check(request(), 200, true), { data: { session_id: session, selected_type: 6 } })
    await check(request(JSON.stringify({ ...payload, client_id: other })), 409, true)
    for (const nextMode of ['error', 'throw', 'bad-response']) {
      mode = nextMode
      await check(request(), 500, true)
    }
    mode = 'db'
    for (let i = 0; i < 60; i++) await check(request(undefined, { 'x-forwarded-for': '192.0.2.2' }), 200, true)
    const previousRpcCalls = rpcCalls
    await check(request(undefined, { 'x-forwarded-for': '192.0.2.2' }), 429)
    assert.equal(rpcCalls, previousRpcCalls)
    const logged = logs.join('\n')
    for (const sensitive of [code, secret, client, '123456789', 'do-not-log-secret-or-identity']) assert.equal(logged.includes(sensitive), false)
    console.log('PASS: disabled/misconfigured fail closed; auth before body/database; strict input; byte limit/chunk cancellation; actual SQL claim/retry/conflict; sanitized failures/logs; no-store; per-IP limit')
  } finally { await db.close() }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
