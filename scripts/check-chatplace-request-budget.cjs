/* eslint-disable @typescript-eslint/no-require-imports -- Actual request budget, referral transport and SQL; synthetic network only. */
const assert = require('node:assert/strict')
const { PGlite } = require('@electric-sql/pglite')
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), ts = require('typescript')
const { prepareLinkDatabase } = require('../supabase/tests/telegram_handoff_fixture.cjs')

async function main() {
  const db = new PGlite(), env = {}, root = path.resolve(__dirname, '..'), cache = new Map()
  let fetchCalls = 0, mode = 'ok', rpcError = false, clientCalls = 0
  const client = { rpc(name, args) { return { async abortSignal(signal) {
    assert.ok(signal instanceof AbortSignal)
    if (rpcError) return { data: null, error: { message: 'do-not-log-private-error' } }
    if (name === 'acquire_chatplace_request_slot') return { data: (await db.query('SELECT public.acquire_chatplace_request_slot($1) AS allowed', [args.p_limit])).rows[0].allowed, error: null }
    assert.equal(name, 'defer_chatplace_requests')
    await db.query('SELECT public.defer_chatplace_requests($1,$2)', [args.p_seconds,args.p_retry_at]); return { data: null, error: null }
  } } } }
  const context = { process: { env }, Response, Headers, AbortSignal, TextDecoder, Buffer,
    fetch: async (_, options) => {
      fetchCalls++
      const request = JSON.parse(options.body)
      if (mode === '429') return new Response('private failure', { status: 429, headers: { 'Retry-After': '120' } })
      if (mode === 'http-date') return new Response('private failure', { status:429,headers:{ 'Retry-After':(await db.query("SELECT clock_timestamp()+interval '180 seconds' AS until")).rows[0].until.toUTCString() } })
      if (mode === 'lost') throw new Error('do-not-log-private-error')
      if (mode === 'rpc-rate') return Response.json({ jsonrpc:'2.0', id:request.id, error:{ code:-32000,message:'Rate limit exceeded' } })
      if (mode === 'tool-rate') return Response.json({ jsonrpc:'2.0', id:request.id, result:{ isError:true,content:[{type:'text',text:'Rate limit exceeded'}] } })
      return Response.json({ jsonrpc: '2.0', id: request.id, result: { content: [{ type: 'text', text: '{}' }] } })
    },
  }
  function load(file) {
    if (cache.has(file)) return cache.get(file)
    const exports = {}; cache.set(file, exports)
    const source = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
    vm.runInNewContext(source, { ...context, exports, require(name) {
      if (name === '@/lib/supabase/service') return { createServiceClient: () => { clientCalls++; return client } }
      return name.startsWith('@/') ? load(path.join(root,'src',name.slice(2)+'.ts')) : require(name)
    } }, { filename: file }); return exports
  }
  const acquireSQL = async limit => (await db.query('SELECT public.acquire_chatplace_request_slot($1) AS allowed', [limit])).rows[0].allowed
  const reset = () => db.exec("UPDATE public.chatplace_request_budget SET request_starts='{}', effective_limit=60, blocked_until='-infinity'")
  try {
    await prepareLinkDatabase(db); await db.exec('SET ROLE service_role')
    for (const limit of [null,0,61]) assert.equal(await acquireSQL(limit), false)
    assert.equal(await acquireSQL(2), true); assert.equal(await acquireSQL(2), true); assert.equal(await acquireSQL(2), false)
    assert.equal(await acquireSQL(60), false, 'Another replica cannot raise the cap inside an active window')
    await db.exec("UPDATE public.chatplace_request_budget SET request_starts=ARRAY[clock_timestamp()-interval '61 seconds']")
    assert.equal(await acquireSQL(2), true, 'Expired entries are pruned by database time')
    assert.equal(await acquireSQL(1), false, 'A lower configured cap applies immediately')
    await reset()
    await db.exec('SELECT public.defer_chatplace_requests(120)')
    assert.equal(await acquireSQL(60), false)
    const before = (await db.query('SELECT blocked_until FROM public.chatplace_request_budget')).rows[0].blocked_until
    await db.exec('SELECT public.defer_chatplace_requests(60)')
    assert.deepEqual((await db.query('SELECT blocked_until FROM public.chatplace_request_budget')).rows[0].blocked_until, before, 'Cooldown cannot be shortened')
    await reset()
    for (let i=0;i<60;i++) assert.equal(await acquireSQL(60),true)
    assert.equal(await acquireSQL(60),false)
    assert.equal((await db.query('SELECT cardinality(request_starts) AS n FROM public.chatplace_request_budget')).rows[0].n,60)
    assert.equal((await db.query('SELECT count(*)::int AS n FROM public.chatplace_request_budget')).rows[0].n,1)
    await reset()
    const { callChatplaceReferralTool } = load(path.join(root,'src/lib/leads/chatplace-referral-api.ts'))
    const call = () => callChatplaceReferralTool('synthetic-key-for-offline-tests','ref_links_get',{ refLinkId:'00000000-0000-4000-8000-000000000001' })
    for (const value of [undefined,'stub','0','61','1.5']) {
      env.CHATPLACE_REQUESTS_PER_MINUTE = value
      assert.equal((await call()).mayHaveExecuted, false)
    }
    assert.equal(fetchCalls,0); assert.equal(clientCalls,0)
    env.CHATPLACE_REQUESTS_PER_MINUTE='2'
    assert.equal((await call()).ok,true); assert.equal((await call()).ok,true)
    const blocked = await call()
    assert.equal(blocked.ok,false); assert.equal(blocked.reason,'rate_limited'); assert.equal(blocked.mayHaveExecuted,false); assert.equal(fetchCalls,2)
    await reset(); rpcError=true
    assert.equal((await call()).mayHaveExecuted,false); assert.equal(fetchCalls,2)
    rpcError=false; mode='429'
    assert.equal((await call()).reason,'rate_limited'); assert.equal(fetchCalls,3)
    assert.equal((await call()).mayHaveExecuted,false); assert.equal(fetchCalls,3)
    const wait = Number((await db.query('SELECT extract(epoch FROM blocked_until-clock_timestamp()) AS seconds FROM public.chatplace_request_budget')).rows[0].seconds)
    assert.ok(wait>110 && wait<=120, 'Numeric Retry-After persisted with DB clock')
    await reset(); mode='http-date'
    assert.equal((await call()).reason,'rate_limited')
    const dateWait=Number((await db.query('SELECT extract(epoch FROM blocked_until-clock_timestamp()) AS seconds FROM public.chatplace_request_budget')).rows[0].seconds)
    assert.ok(dateWait>170 && dateWait<=180,'HTTP-date Retry-After compared against DB clock')
    await reset(); mode='lost'
    assert.equal((await call()).mayHaveExecuted,true)
    assert.equal((await db.query('SELECT cardinality(request_starts) AS n FROM public.chatplace_request_budget')).rows[0].n,1,'Unknown transport result never refunds a slot')
    for (const scenario of ['rpc-rate','tool-rate']) {
      await reset(); mode=scenario
      const limited=await call()
      assert.equal(limited.reason,'rate_limited'); assert.equal(limited.mayHaveExecuted,true)
      const beforeCalls=fetchCalls
      assert.equal((await call()).mayHaveExecuted,false); assert.equal(fetchCalls,beforeCalls)
    }
    await db.exec('RESET ROLE; DELETE FROM public.chatplace_request_budget; SET ROLE service_role')
    assert.equal(await acquireSQL(60),false)
    await assert.rejects(() => db.exec('SELECT public.defer_chatplace_requests(60)'),/request_budget_unavailable/)
    const beforeMissing=fetchCalls
    assert.equal((await call()).mayHaveExecuted,false); assert.equal(fetchCalls,beforeMissing)
    for (const role of ['anon','authenticated']) {
      await db.exec(`RESET ROLE; SET ROLE ${role}`)
      await assert.rejects(() => acquireSQL(1), /permission denied/)
      await assert.rejects(() => db.exec('SELECT public.defer_chatplace_requests(60)'), /permission denied/)
      await assert.rejects(() => db.query('SELECT * FROM public.chatplace_request_budget'), /permission denied/)
    }
    console.log('PASS: shared rolling DB budget; cap tightening; DB-clock pruning/cooldown; pre-dispatch failure closed; numeric Retry-After; no refund/retry; one bounded row; service-only access')
  } finally { await db.close() }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
