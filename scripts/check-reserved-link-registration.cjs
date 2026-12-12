/* eslint-disable @typescript-eslint/no-require-imports -- Actual orchestrator/RPC SQL, synthetic provider transport only. */
const assert = require('node:assert/strict')
const { PGlite } = require('@electric-sql/pglite')
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), ts = require('typescript')
const { createHash } = require('node:crypto')
const { prepareLinkDatabase } = require('../supabase/tests/telegram_handoff_fixture.cjs')

async function main() {
  const db = new PGlite(), env = {}, exports = {}, calls = []
  const code = 'a'.repeat(43), hash = createHash('sha256').update(code).digest('hex')
  const id = '00000000-0000-4000-8000-000000000001'
  const remote = '00000000-0000-4000-8000-000000000002'
  const url = 'https://t.me/Enneagramma_one_bot?start=eh_' + code
  let outcome = { ok: true, id: remote, url }, transportCalls = 0, failRecord = false, loseAcquireReply = false
  const client = { rpc(name, args) {
    calls.push(name)
    return { async abortSignal(signal) {
      assert.ok(signal instanceof AbortSignal)
      if (failRecord && name === 'record_telegram_link_registration') return { error: { message: code }, data: null }
      try {
        if (name === 'begin_telegram_link_registration') {
          const value = (await db.query('SELECT public.begin_telegram_link_registration($1,$2,$3) AS acquired',
            [args.p_code_hash,args.p_attempt_id,args.p_max_live_links])).rows[0].acquired
          return loseAcquireReply ? { data: null, error: { message: code } } : { data: value, error: null }
        }
        assert.equal(name, 'record_telegram_link_registration')
        await db.query('SELECT public.record_telegram_link_registration($1,$2,$3)', [args.p_attempt_id,args.p_state,args.p_provider_link_id])
        return { data: null, error: null }
      } catch (error) { return { data: null, error: { message: error.message } } }
    } }
  } }
  const file = path.resolve(__dirname, '../src/lib/leads/register-reserved-telegram-link.ts')
  const source = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  vm.runInNewContext(source, { exports, process: { env }, AbortSignal, require(name) {
    if (name === '@/lib/leads/chatplace-config') return { getChatplaceHandoffSecret: () => env.enabled ? 'f'.repeat(64) : null }
    if (name === '@/lib/leads/telegram-handoff-code') return { hashTelegramHandoffCode: value => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value) ? createHash('sha256').update(value).digest('hex') : null }
    if (name === '@/lib/leads/register-chatplace-link') return { registerChatplaceLink: async (_, value) => {
      assert.equal(value, code)
      assert.equal((await db.query("SELECT count(*)::int AS n FROM public.telegram_link_registrations WHERE state='pending'")).rows[0].n, 1,
        'Persisted intent exists before provider dispatch')
      transportCalls++; return outcome
    } }
    return require(name)
  } }, { filename: file })
  const register = exports.registerReservedTelegramLink
  const ledger = async () => (await db.query('SELECT * FROM public.telegram_link_registrations')).rows
  async function reset() {
    await db.exec('RESET ROLE; TRUNCATE public.telegram_link_registrations; SET ROLE service_role')
    transportCalls = 0; calls.length = 0; failRecord = false; loseAcquireReply = false
  }
  try {
    await prepareLinkDatabase(db)
    await db.exec('SET ROLE service_role')
    await db.query(`INSERT INTO public.test_sessions(id,status,result) VALUES($1,'completed','{"type":3}')`, [id])
    await db.query('SELECT public.issue_telegram_result_handoff($1,$2,3::smallint,$3)', [hash,id,'synthetic-policy'])
    assert.equal(await register(client, code, {}, 1), null)
    assert.equal(calls.length, 0)
    env.enabled = true
    for (const cap of [0, null, 1.5, 10001]) assert.equal(await register(client, code, {}, cap), null)
    assert.equal(await register(client, 'bad', {}, 1), null); assert.equal(calls.length, 0)
    assert.equal((await register(client, code, {}, 1)).url, url)
    assert.equal((await ledger())[0].state, 'registered')
    assert.equal(await register(client, code, {}, 1), null); assert.equal(transportCalls, 1)
    await reset()
    outcome = { ok: false, reason: 'transport', mayHaveCreated: true }
    assert.equal(await register(client, code, {}, 1), null)
    assert.equal((await ledger())[0].state, 'uncertain')
    assert.equal(await register(client, code, {}, 1), null); assert.equal(transportCalls, 1)
    await reset()
    outcome = { ok: false, reason: 'rate_limited', mayHaveCreated: false }
    assert.equal(await register(client, code, {}, 1), null); assert.equal((await ledger())[0].state, 'rejected')
    await reset()
    outcome = { ok: true, id: remote, url }; failRecord = true
    assert.equal(await register(client, code, {}, 1), null)
    assert.equal((await ledger())[0].state, 'pending', 'Lost final DB write remains occupied')
    assert.equal(await register(client, code, {}, 1), null); assert.equal(transportCalls, 1)
    await reset()
    loseAcquireReply = true
    assert.equal(await register(client, code, {}, 1), null)
    assert.equal((await ledger())[0].state, 'pending'); assert.equal(transportCalls, 0)
    assert.equal(await register(client, code, {}, 1), null); assert.equal(transportCalls, 0)
    console.log('PASS: actual orchestration/SQL; disabled/bad-input preflight; commit before provider; no duplicate POST; uncertain/rejected states; lost acquire/final receipts remain occupied; URL only after stored success')
  } finally { await db.close() }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
