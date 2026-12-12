/* eslint-disable @typescript-eslint/no-require-imports -- Actual orchestrator, adapters and SQL; only HTTP/RPC wire transport substituted. */
const assert = require('node:assert/strict')
const { PGlite } = require('@electric-sql/pglite')
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), ts = require('typescript')
const { createHash } = require('node:crypto')
const { prepareLinkDatabase } = require('../supabase/tests/telegram_handoff_fixture.cjs')

async function main() {
  const db = new PGlite(), root = path.resolve(__dirname, '..'), cache = new Map(), calls = []
  const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
  const code = 'a'.repeat(43), hash = createHash('sha256').update(code).digest('hex')
  const config = { apiKey: 'offline-only-synthetic-key', automationId: uuid(101), variableId: uuid(102) }
  let state = 'active', mode = 'ok', failRecord = '', loseInactiveReceipt = false
  const row = () => ({ id: uuid(201), automationId: config.automationId, variableId: config.variableId,
    utm: code, slug: 'eh_' + code, link: 'https://t.me/Enneagramma_one_bot?start=eh_' + code,
    status: state, keepPriority: true, clientId: null, tags: [] })
  const client = { rpc(name, args) { return { async abortSignal(signal) {
    assert.ok(signal instanceof AbortSignal)
    if (name === 'record_telegram_link_registration' && args.p_state === failRecord) return { data: null, error: { message: code } }
    try {
      if (name === 'acquire_chatplace_request_slot') return { data:(await db.query('SELECT public.acquire_chatplace_request_slot($1) AS allowed',[args.p_limit])).rows[0].allowed,error:null }
      if (name === 'defer_chatplace_requests') { await db.query('SELECT public.defer_chatplace_requests($1,$2)',[args.p_seconds,args.p_retry_at]); return {data:null,error:null} }
      if (name === 'read_telegram_link_registration_work') {
        if (mode === 'db-read-error') return { data: null, error: { message: code } }
        return { data: (await db.query('SELECT * FROM public.read_telegram_link_registration_work($1)', [args.p_attempt_id])).rows, error: null }
      }
      assert.equal(name, 'record_telegram_link_registration')
      await db.query('SELECT public.record_telegram_link_registration($1,$2,$3)', [args.p_attempt_id,args.p_state,args.p_provider_link_id])
      if (args.p_state === 'inactive' && loseInactiveReceipt) return { data: null, error: { message: code } }
      return { data: null, error: null }
    } catch (error) { return { data: null, error: { message: error.message } } }
  } } } }
  const context = { process: { env: { CHATPLACE_REQUESTS_PER_MINUTE:'60' } }, Response, Headers, AbortSignal, TextDecoder, Buffer,
    fetch: async (_, options) => {
      const req = JSON.parse(options.body), tool = req.params.name; calls.push(tool)
      let value = row()
      if (tool === 'ref_links_list') value = mode === 'absent' ? [] : mode === 'duplicate' ? [row(),row()] : [row()]
      else if (tool === 'ref_links_change_status') {
        assert.deepEqual(req.params.arguments, { refLinkId: uuid(201), status: 'inactive' })
        const stored = (await db.query('SELECT state,provider_link_id FROM public.telegram_link_registrations WHERE attempt_id=$1', [uuid(1)])).rows[0]
        assert.equal(stored.state, 'registered'); assert.equal(stored.provider_link_id, uuid(201))
        if (mode === 'write-fails') return new Response('private failure', { status: 500 })
        state = 'inactive'; value = { success: true }
        if (mode === 'lost-write') throw new Error(code)
      } else assert.equal(tool, 'ref_links_get')
      if (mode === 'wrong-link') { if (Array.isArray(value)) value[0].utm = 'b'.repeat(43); else value.utm = 'b'.repeat(43) }
      if (mode === 'stale-rejected') await db.query('SELECT public.record_telegram_link_registration($1,$2,NULL)', [uuid(1),'rejected'])
      return Response.json({ jsonrpc: '2.0', id: req.id, result: { content: [{ type: 'text', text: JSON.stringify(value) }] } })
    },
  }
  function load(file) {
    if (cache.has(file)) return cache.get(file)
    const exports = {}; cache.set(file, exports)
    const source = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
    vm.runInNewContext(source, { ...context, exports, require(name) {
      if (name === '@/lib/supabase/service') return { createServiceClient: () => client }
      return name.startsWith('@/') ? load(path.join(root, 'src', name.slice(2) + '.ts')) : require(name)
    } }, { filename: file }); return exports
  }
  const current = async () => (await db.query('SELECT state FROM public.telegram_link_registrations WHERE attempt_id=$1', [uuid(1)])).rows[0].state
  const record = (value, remote = null) => db.query('SELECT public.record_telegram_link_registration($1,$2,$3)', [uuid(1),value,remote])
  async function reset(expired = true, status = 'pending') {
    await db.exec('RESET ROLE; TRUNCATE public.telegram_link_registrations; SET ROLE service_role')
    await db.exec("UPDATE public.chatplace_request_budget SET request_starts='{}',effective_limit=60,blocked_until='-infinity'")
    state = 'active'; mode = 'ok'; failRecord = ''; loseInactiveReceipt = false; calls.length = 0
    assert.equal((await db.query('SELECT public.begin_telegram_link_registration($1,$2,1) AS acquired', [hash,uuid(1)])).rows[0].acquired, true)
    if (status !== 'pending') await record(status, status === 'registered' ? uuid(201) : null)
    if (expired) await db.exec("UPDATE public.telegram_link_registrations SET expires_at=clock_timestamp()-interval '1 minute'")
  }
  const capacityAvailable = async () => (await db.query('SELECT public.begin_telegram_link_registration($1,$2,1) AS acquired', ['b'.repeat(64),uuid(2)])).rows[0].acquired
  try {
    await prepareLinkDatabase(db); await db.exec('SET ROLE service_role')
    for (const [id, token] of [[uuid(11),hash],[uuid(12),'b'.repeat(64)]]) {
      await db.query(`INSERT INTO public.test_sessions(id,status,result) VALUES($1,'completed','{"type":3}')`, [id])
      await db.query('SELECT public.issue_telegram_result_handoff($1,$2,3::smallint,$3)', [token,id,'synthetic-policy'])
    }
    const reconcile = load(path.join(root,'src/lib/leads/reconcile-telegram-link-registration.ts')).reconcileTelegramLinkRegistration
    assert.equal(await reconcile(client, 'bad', config), null); assert.equal(calls.length, 0)
    assert.equal(await reconcile(client, uuid(999), config), null); assert.equal(calls.length, 0)
    await reset(true, 'rejected')
    assert.equal((await reconcile(client, uuid(1), config)).state, 'rejected'); assert.equal(calls.length, 0)
    await reset(false, 'uncertain')
    assert.equal((await reconcile(client, uuid(1), config)).state, 'registered')
    assert.equal(await current(), 'registered'); assert.deepEqual(calls, ['ref_links_list'])
    await reset(true)
    assert.equal((await reconcile(client, uuid(1), config)).state, 'inactive')
    assert.equal(await current(), 'inactive'); assert.equal(await capacityAvailable(), true)
    assert.deepEqual(calls, ['ref_links_list','ref_links_get','ref_links_change_status','ref_links_get'])
    calls.length = 0
    assert.equal((await reconcile(client, uuid(1), config)).state, 'inactive'); assert.equal(calls.length, 0)
    for (const scenario of ['absent','duplicate','wrong-link','db-read-error']) {
      await reset(true, 'uncertain'); mode = scenario
      assert.equal(await reconcile(client, uuid(1), config), null, scenario)
      assert.equal(await current(), 'uncertain'); assert.equal(await capacityAvailable(), false)
      assert.ok(!calls.includes('ref_links_change_status'))
    }
    await reset(true); failRecord = 'registered'
    assert.equal(await reconcile(client, uuid(1), config), null)
    assert.equal(await current(), 'pending'); assert.ok(!calls.includes('ref_links_change_status'))
    await reset(true); mode = 'stale-rejected'
    assert.equal(await reconcile(client, uuid(1), config), null)
    assert.equal(await current(), 'rejected'); assert.ok(!calls.includes('ref_links_change_status'))
    await reset(true, 'registered'); failRecord = 'inactive'
    assert.equal(await reconcile(client, uuid(1), config), null)
    assert.equal(state, 'inactive'); assert.equal(await current(), 'registered'); assert.equal(await capacityAvailable(), false)
    calls.length = 0; failRecord = ''
    assert.equal((await reconcile(client, uuid(1), config)).state, 'inactive')
    assert.deepEqual(calls, ['ref_links_get']); assert.equal(await capacityAvailable(), true)
    await reset(true, 'registered'); loseInactiveReceipt = true
    assert.equal(await reconcile(client, uuid(1), config), null); assert.equal(await current(), 'inactive')
    calls.length = 0
    assert.equal((await reconcile(client, uuid(1), config)).state, 'inactive'); assert.equal(calls.length, 0)
    for (const scenario of ['write-fails','lost-write']) {
      await reset(true, 'registered'); mode = scenario
      const result = await reconcile(client, uuid(1), config)
      assert.equal(result?.state ?? null, scenario === 'lost-write' ? 'inactive' : null)
      assert.equal(await current(), scenario === 'lost-write' ? 'inactive' : 'registered')
    }
    await reset(true, 'registered')
    await db.exec('RESET ROLE'); await db.query('DELETE FROM public.test_sessions WHERE id=$1', [uuid(11)]); await db.exec('SET ROLE service_role')
    assert.equal((await reconcile(client, uuid(1), config)).state, 'inactive', 'Deleted session does not hide a remote orphan')
    await db.exec('BEGIN READ ONLY')
    await db.query('SELECT * FROM public.read_telegram_link_registration_work($1)', [uuid(1)])
    await db.exec('COMMIT; RESET ROLE')
    for (const role of ['anon','authenticated']) {
      await db.exec(`SET ROLE ${role}`)
      await assert.rejects(() => db.query('SELECT * FROM public.read_telegram_link_registration_work($1)', [uuid(1)]), /permission denied/)
      await db.exec('RESET ROLE')
    }
    console.log('PASS: actual reconciliation/adapters/SQL; DB-clock expiry; positive-only discovery; persist before mutation; release only after verified inactive; lost writes/receipts recover safely; no premature capacity release; read-only service-only snapshot')
  } finally { await db.close() }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
