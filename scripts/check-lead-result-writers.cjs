/* eslint-disable @typescript-eslint/no-require-imports -- Real handlers/helpers and SQL; only HTTP transport and contact resolution are substituted. */
const { PGlite } = require('@electric-sql/pglite')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const { prepareLinkDatabase } = require('../supabase/tests/telegram_handoff_fixture.cjs')

async function main() {
  const db = new PGlite(), repo = path.resolve(__dirname, '..'), cache = new Map(), events = [], calls = []
  let resolution, mode = 'db'
  const client = {
    rpc(name, args) {
      calls.push({ name, args })
      return { async abortSignal(signal) {
        assert.ok(signal instanceof AbortSignal)
        if (mode === 'error') return { data: null, error: { code: 'XX000', message: 'do-not-leak' } }
        if (mode === 'malformed') return { data: [{ applied: true }], error: null }
        try {
          const sql = name === 'refresh_lead_test_result'
            ? ['SELECT * FROM public.refresh_lead_test_result($1)', [args.p_lead_id]]
            : ['SELECT * FROM public.attach_test_session_to_lead($1,$2,$3,$4)', [args.p_session_id, args.p_lead_id, args.p_allow_new_binding, args.p_owner_hash]]
          return { data: (await db.query(...sql)).rows, error: null }
        } catch (error) { return { data: null, error: { code: error.code, message: error.message } } }
      } }
    },
    from(table) {
      assert.equal(table, 'test_sessions', 'Type and capture helpers must use RPCs, not direct writes')
      let id, patch
      const query = {
        select() { return query }, update(value) { patch = value; return query }, eq(_, value) { id = value; return query },
        async maybeSingle() { return { data: (await db.query('SELECT * FROM public.test_sessions WHERE id=$1', [id])).rows[0], error: null } },
        then(resolve, reject) {
          assert.deepEqual(Object.keys(patch).sort(), ['axis_scores', 'result', 'status'])
          return db.query('UPDATE public.test_sessions SET status=$2,result=$3,axis_scores=$4 WHERE id=$1',
            [id, patch.status, JSON.stringify(patch.result), JSON.stringify(patch.axis_scores)])
            .then(() => ({ error: null })).then(resolve, reject)
        },
      }
      return query
    },
  }
  const mocks = new Map([
    ['@/lib/supabase/service', { createServiceClient: () => client }],
    ['@/lib/leads/identity', { resolveLead: async () => resolution }],
    ['@/lib/events', { recordEvent: async (_, event) => events.push(event) }],
    ['@/lib/logger', { logError() {}, logWarn() {}, logInfo() {} }],
    ['@/lib/rate-limit', { RATE_LIMITS: { test: 60, leadsCapture: 10 }, enforceRateLimit: () => null }],
  ])
  function load(file) {
    file = path.resolve(repo, file)
    if (cache.has(file)) return cache.get(file)
    const exports = {}; cache.set(file, exports)
    const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText
    vm.runInNewContext(code, { exports, process: { env: {} }, Date, Request, Response, Headers, Buffer, AbortSignal, URL,
      require(name) {
        if (mocks.has(name)) return mocks.get(name)
        if (!name.startsWith('.') && !name.startsWith('@/')) return require(name)
        const target = name.startsWith('@/') ? path.join(repo, 'src', name.slice(2)) : path.resolve(path.dirname(file), name)
        return load(fs.existsSync(target + '.ts') ? target + '.ts' : path.join(target, 'index.ts'))
      },
    }, { filename: file })
    return exports
  }
  try {
    await prepareLinkDatabase(db); await db.exec('SET ROLE service_role')
    const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
    const lead = (await db.query(`INSERT INTO public.leads(phone) VALUES('+79990000001') RETURNING id`)).rows[0].id
    const other = (await db.query(`INSERT INTO public.leads(phone) VALUES('+79990000002') RETURNING id`)).rows[0].id
    await db.query(`INSERT INTO public.test_sessions(id,status,result,lead_id) VALUES
      ($1,'completed','{"type":3,"wing":2,"runner_up":6}',$3),
      ($2,'completed','{"type":8,"wing":7,"runner_up":6}',NULL)`, [uuid(1), uuid(2), lead])
    const helpers = load('src/lib/leads/type-assignment.ts')
    assert.equal((await helpers.applyTypeToLead(client, lead)).applied, true)
    assert.equal((await helpers.applyTypeToLead(client, lead)).applied, false)
    assert.equal(calls.at(-1).name, 'refresh_lead_test_result')
    assert.deepEqual(Object.keys(calls.at(-1).args), ['p_lead_id'])

    const capture = load('src/app/api/leads/capture/route.ts')
    const request = body => new Request('https://example.test/api/leads/capture', { method: 'POST',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const body = id => ({ phone: '+79990000001', consent_152fz: true, session_id: uuid(id), allow_new_binding: true })
    resolution = { lead: { id: lead }, created: false, merged: false, mergedFrom: null }
    let response = await capture.POST(request(body(2)))
    assert.equal(response.status, 409)
    assert.equal(calls.at(-1).args.p_allow_new_binding, false, 'An extra form field cannot assert server-created identity')
    assert.equal((await db.query('SELECT lead_id FROM public.test_sessions WHERE id=$1', [uuid(2)])).rows[0].lead_id, null)
    assert.equal(events.length, 0, 'Rejected session binding must not emit successful lead-capture events')
    resolution = { lead: { id: other }, created: true, merged: false, mergedFrom: null }
    response = await capture.POST(request(body(1)))
    assert.equal(response.status, 409)
    assert.equal((await db.query('SELECT lead_id FROM public.test_sessions WHERE id=$1', [uuid(1)])).rows[0].lead_id, lead)
    response = await capture.POST(request(body(2)))
    assert.equal(response.status, 200)
    assert.equal(events.at(-1).metadata.type_applied, true)
    resolution.created = false
    response = await capture.POST(request(body(2)))
    assert.equal(response.status, 200)
    assert.equal(events.at(-1).metadata.type_applied, false)
    mode = 'error'
    await assert.rejects(() => helpers.applyTypeToLead(client, lead), /Lead result request failed/)
    mode = 'malformed'
    await assert.rejects(() => helpers.applyTypeToLead(client, lead), /Invalid lead result receipt/)
    mode = 'db'

    // Execute the real submit handler and engine against an already-linked session.
    const engine = load('src/lib/test-engine/index.ts'), answers = []
    for (let i = 0; i < 40; i++) {
      const step = engine.computeNextStep(answers, 'v1.1')
      if (step.kind === 'ready') break
      answers.push({ q: step.question_id, choice: step.kind === 'portrait_pick'
        ? String(step.candidates[0].type) : step.options[0].value, at: new Date().toISOString() })
    }
    assert.equal(engine.isReadyForResult(answers, 'v1.1'), true)
    await db.query(`INSERT INTO public.test_sessions(id,status,answers,lead_id) VALUES($1,'in_progress',$2,$3)`, [uuid(3), JSON.stringify(answers), other])
    const submit = load('src/app/api/test/submit/route.ts')
    response = await submit.POST(request({ session_id: uuid(3) }))
    assert.equal(response.status, 200)
    assert.equal(calls.at(-1).name, 'refresh_lead_test_result')
    const saved = (await db.query('SELECT * FROM public.leads WHERE id=$1', [other])).rows[0]
    assert.equal(saved.test_result_session_id, uuid(3))
    assert.equal(saved.enneagram_type, engine.computeResult(answers, 'v1.1').type)
    // A delayed capture of session 2 cannot restore its older type 8.
    response = await capture.POST(request(body(2)))
    assert.equal(response.status, 200)
    assert.equal((await db.query('SELECT test_result_session_id FROM public.leads WHERE id=$1', [other])).rows[0].test_result_session_id, uuid(3))
    console.log('PASS: real submit/capture/helper paths use shared SQL; no caller-supplied type; no form override of new-binding authority; no reassignment; accurate events; idempotent retry; sanitized failures')
  } finally { await db.close() }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
