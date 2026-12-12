/* eslint-disable @typescript-eslint/no-require-imports -- Real read-only PostgreSQL and handler; only Supabase HTTP transport substituted. */
const { PGlite } = require('@electric-sql/pglite')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const { prepareLinkDatabase } = require('../supabase/tests/telegram_handoff_fixture.cjs')

async function main() {
  const db = new PGlite(), repo = path.resolve(__dirname, '..'), env = {}, logs = [], cache = new Map()
  let factoryCalls = 0, mode = 'db'
  const service = { createServiceClient() {
    factoryCalls++
    return { rpc(name, args) {
      assert.equal(name, 'get_telegram_current_result')
      assert.deepEqual(Object.keys(args).sort(), ['p_client_id', 'p_telegram_id'])
      return { async abortSignal(signal) {
        assert.ok(signal instanceof AbortSignal)
        if (mode === 'error') return { data: null, error: { code: 'XX000', message: 'do-not-log-private-details' } }
        if (mode === 'malformed') return { data: [{ session_id: 'broken', selected_type: 42, completed_at: 'yesterday' }], error: null }
        await db.exec('BEGIN READ ONLY')
        try {
          const result = await db.query('SELECT * FROM public.get_telegram_current_result($1,$2::bigint)', [args.p_client_id, args.p_telegram_id])
          await db.exec('COMMIT')
          return { data: JSON.parse(JSON.stringify(result.rows)), error: null }
        } catch (error) {
          await db.exec('ROLLBACK')
          return { data: null, error: { code: error.code, message: error.message } }
        }
      } }
    } }
  } }
  function load(file) {
    file = path.resolve(repo, file)
    if (cache.has(file)) return cache.get(file)
    const exports = {}; cache.set(file, exports)
    const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText
    vm.runInNewContext(code, { exports, process: { env }, Request, Response, Headers, Buffer, TextDecoder, AbortSignal, Date,
      console: { error: x => logs.push(x), info: x => logs.push(x), warn: x => logs.push(x) },
      require(name) {
        if (name === '@/lib/supabase/service') return service
        if (name.startsWith('@/')) return load('src/' + name.slice(2) + '.ts')
        return require(name)
      },
    }, { filename: file })
    return exports
  }
  try {
    const { POST } = load('src/app/api/integrations/chatplace/mytype/route.ts')
    await prepareLinkDatabase(db)
    const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
    const owner = uuid(100), secret = 'b'.repeat(64), payload = { client_id: owner, telegram_id: '123456789' }
    await db.exec('SET ROLE service_role')
    await db.query(`INSERT INTO public.test_sessions(id,status,result) VALUES($1,'completed','{"type":3,"wing":2,"runner_up":6}')`, [uuid(1)])
    await db.query('SELECT public.issue_telegram_result_handoff($1,$2,6::smallint,$3)', ['a'.repeat(64), uuid(1), 'test-policy-v1'])
    await db.query('SELECT * FROM public.link_telegram_result_handoff($1,$2,$3::bigint)', ['a'.repeat(64), owner, payload.telegram_id])
    const lead = (await db.query('SELECT * FROM public.leads WHERE chatplace_client_id=$1', [owner])).rows[0]
    const request = (body = JSON.stringify(payload), headers = {}) => new Request('https://example.test/api/integrations/chatplace/mytype', {
      method: 'POST', headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json', 'x-forwarded-for': '192.0.2.9', ...headers }, body,
    })
    async function check(req, status, dbAllowed = false) {
      const before = factoryCalls, response = await POST(req)
      assert.equal(response.status, status)
      assert.equal(response.headers.get('cache-control'), 'private, no-store')
      assert.equal(response.headers.get('x-robots-tag'), 'noindex, nofollow')
      if (!dbAllowed) assert.equal(factoryCalls, before)
      const text = await response.text()
      for (const sensitive of [owner, payload.telegram_id, secret, 'do-not-log-private-details', 'answers', 'phone', 'lead_id']) assert.equal(text.includes(sensitive), false)
      return JSON.parse(text)
    }
    await check(request(), 503)
    env.TELEGRAM_RESULT_HANDOFF_ENABLED = '1'
    env.CHATPLACE_HANDOFF_SECRET = 'auto-generated-stub-for-build'
    await check(request(), 503)
    env.CHATPLACE_HANDOFF_SECRET = secret
    await check(request('broken-json', { authorization: 'Bearer wrong' }), 401)
    await check(request('{}', { 'content-type': 'text/plain' }), 415)
    await check(request('broken-json'), 400)
    for (const bad of [{}, { ...payload, telegram_id: 123456789 }, { ...payload, telegram_id: 'abc' },
      { ...payload, telegram_id: '9007199254740992' }, { ...payload, session_id: uuid(2) }, { ...payload, username: 'other' }]) {
      await check(request(JSON.stringify(bad)), 400)
    }
    await check(request(' '.repeat(2049)), 413)
    env.TELEGRAM_RESULT_HANDOFF_ENABLED = '0'
    env.CHATPLACE_CALLBACKS_ONLY_ENABLED = '1'
    const first = await check(request(), 200, true)
    assert.equal(first.data.session_id, uuid(1)); assert.equal(first.data.selected_type, 6)
    assert.equal(typeof first.data.completed_at, 'string')
    await db.query(`INSERT INTO public.leads(telegram_id,chatplace_client_id,consent_152fz) VALUES(444444444,$1,true)`, [uuid(104)])
    await check(request(JSON.stringify({ client_id: uuid(104), telegram_id: '444444444' })), 404, true)
    await check(request(JSON.stringify({ ...payload, client_id: uuid(101) })), 404, true)
    await check(request(JSON.stringify({ ...payload, telegram_id: '222222222' })), 404, true)
    await check(request(JSON.stringify({ client_id: uuid(102), telegram_id: '333333333' })), 404, true)
    // A newer completion is readable without updating the cached lead marker.
    await db.query(`INSERT INTO public.test_sessions(id,status,result,lead_id) VALUES($1,'completed','{"type":8,"wing":7,"runner_up":6}',$2)`, [uuid(2), lead.id])
    assert.equal((await check(request(), 200, true)).data.session_id, uuid(2))
    assert.equal((await db.query('SELECT test_result_session_id FROM public.leads WHERE id=$1', [lead.id])).rows[0].test_result_session_id, uuid(1))
    await db.query('UPDATE public.leads SET consent_152fz=false WHERE id=$1', [lead.id])
    await check(request(), 404, true)
    await db.query('UPDATE public.leads SET consent_152fz=true WHERE id=$1', [lead.id])
    assert.equal((await check(request(), 200, true)).data.selected_type, 8, 'False subscription flag does not block requested materials')
    await db.query('SELECT * FROM public.refresh_lead_test_result($1)', [lead.id])
    await db.exec('RESET ROLE')
    await db.query('DELETE FROM public.test_sessions WHERE id=$1', [uuid(2)])
    await db.exec('SET ROLE service_role')
    await check(request(), 404, true) // Do not restore an older type after deleting the current source.
    for (const nextMode of ['error', 'malformed']) { mode = nextMode; await check(request(), 500, true) }
    mode = 'db'
    for (const sensitive of [owner, payload.telegram_id, secret, 'do-not-log-private-details']) assert.equal(logs.join('\n').includes(sensitive), false)
    for (const role of ['anon', 'authenticated']) {
      await db.exec(`RESET ROLE; SET ROLE ${role}`)
      await assert.rejects(() => db.query('SELECT * FROM public.get_telegram_current_result($1,$2::bigint)', [owner, payload.telegram_id]), /permission denied/)
      await assert.rejects(() => db.query('SELECT * FROM public.select_lead_test_result($1)', [lead.id]), /permission denied/)
      await assert.rejects(() => db.query('SELECT * FROM public.refresh_lead_test_result($1)', [lead.id]), /permission denied/)
    }
    console.log('PASS: authenticated exact identity pair; current owned result/alternative; no private fields; read-only SQL; no cached-marker writes; consent gate; no deleted-result fallback; invalid/error separation; RPC permissions')
  } finally { await db.close() }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
