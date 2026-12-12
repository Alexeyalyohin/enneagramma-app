/* eslint-disable @typescript-eslint/no-require-imports -- Actual referral adapters with synthetic HTTP, no live changes. */
const assert = require('node:assert/strict')
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), ts = require('typescript')
const { createHash } = require('node:crypto')

async function main() {
  const root = path.resolve(__dirname, '..'), calls = [], cache = new Map()
  const config = { apiKey: 'offline-only-synthetic-key', automationId: '00000000-0000-4000-8000-000000000001', variableId: '00000000-0000-4000-8000-000000000002' }
  const id = '00000000-0000-4000-8000-000000000003', code = 'a'.repeat(43)
  const hash = createHash('sha256').update(code).digest('hex')
  let state = 'active', mode = 'ok', cancelled = false
  const receipt = () => ({ id, automationId: config.automationId, variableId: config.variableId,
    utm: code, slug: 'eh_' + code, link: 'https://t.me/Enneagramma_one_bot?start=eh_' + code,
    status: state, keepPriority: true, clientId: null, tags: [] })
  const context = { Response, Headers, AbortSignal, TextDecoder, Buffer,
    fetch: async (url, options) => {
      assert.equal(url, 'https://mcp.chatplace.io/mcp'); assert.equal(options.redirect, 'error')
      assert.equal(options.headers.Authorization, 'Bearer ' + config.apiKey)
      assert.ok(options.signal instanceof AbortSignal)
      const request = JSON.parse(options.body), tool = request.params.name
      calls.push(tool)
      let value = receipt()
      if (tool === 'ref_links_change_status') {
        assert.deepEqual(request.params.arguments, { refLinkId: id, status: 'inactive' })
        if (mode === 'write-fails') return new Response('private failure', { status: 500 })
        state = 'inactive'
        if (mode === 'lost-write' || mode === 'lost-write-unconfirmed') throw new Error(config.apiKey + code)
        value = { success: true }
      } else if (tool === 'ref_links_list') {
        assert.deepEqual(request.params.arguments, {}, 'Do not use the broken manual filter')
        value = mode === 'empty' ? [] : mode === 'duplicate' ? [receipt(), { ...receipt(), id: config.variableId }]
          : mode === 'too-many' ? Array.from({ length: 201 }, receipt) : [receipt()]
      } else { assert.equal(tool, 'ref_links_get'); assert.deepEqual(request.params.arguments, { refLinkId: id }) }
      if (mode === 'wrong-bot' || (mode === 'changed-after-write' && state === 'inactive')) {
        if (Array.isArray(value)) value[0].link = 'https://t.me/Other_bot?start=eh_' + code
        else value.link = 'https://t.me/Other_bot?start=eh_' + code
      }
      if (mode === 'wrong-flow') { if (Array.isArray(value)) value[0].automationId = config.variableId; else value.automationId = config.variableId }
      if (mode === 'wrong-id' && !Array.isArray(value)) value.id = config.variableId
      if (mode === 'oversize') return new Response(new ReadableStream({
        start(controller) { controller.enqueue(new Uint8Array(131073)) }, cancel() { cancelled = true },
      }), { headers: { 'Content-Type': 'application/json' } })
      if (mode === '429' || (mode === 'lost-write-unconfirmed' && state === 'inactive')) return new Response('private failure', { status: 429 })
      return Response.json({ jsonrpc: '2.0', id: request.id, result: { content: [{ type: 'text', text: JSON.stringify(value) }] } })
    },
  }
  function load(file) {
    if (cache.has(file)) return cache.get(file)
    const exports = {}; cache.set(file, exports)
    const source = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
    vm.runInNewContext(source, { ...context, exports, require(name) {
      if (name === '@/lib/leads/chatplace-request-budget') return { acquireChatplaceRequestSlot: async () => 'granted', deferChatplaceRequests: async () => true }
      return name.startsWith('@/') ? load(path.join(root, 'src', name.slice(2) + '.ts')) : require(name)
    } }, { filename: file })
    return exports
  }
  const { findChatplaceHandoffLink, readChatplaceHandoffLink, deactivateChatplaceHandoffLink } = load(path.join(root, 'src/lib/leads/chatplace-link-lifecycle.ts'))
  assert.equal(await readChatplaceHandoffLink({}, id, hash), null)
  assert.equal(await findChatplaceHandoffLink(config, 'not-a-hash'), null); assert.equal(calls.length, 0)
  let result = await findChatplaceHandoffLink(config, hash)
  assert.equal(result.id, id); assert.equal(result.status, 'active')
  assert.deepEqual(Object.keys(result).sort(), ['id','status'])
  for (const scenario of ['empty','duplicate','too-many','wrong-bot','wrong-flow','oversize','429']) {
    mode = scenario
    assert.equal(await findChatplaceHandoffLink(config, hash), null, scenario)
  }
  assert.equal(cancelled, true)
  for (const scenario of ['wrong-bot','wrong-flow','wrong-id','429']) {
    mode = scenario; calls.length = 0
    assert.equal(await deactivateChatplaceHandoffLink(config, id, hash), null, scenario)
    assert.deepEqual(calls, ['ref_links_get'], 'No write before verified ownership')
  }
  for (const scenario of ['ok','lost-write']) {
    mode = scenario; state = 'active'; calls.length = 0
    result = await deactivateChatplaceHandoffLink(config, id, hash)
    assert.equal(result.id, id); assert.equal(result.status, 'inactive')
    assert.deepEqual(calls, ['ref_links_get','ref_links_change_status','ref_links_get'])
    calls.length = 0
    assert.equal((await deactivateChatplaceHandoffLink(config, id, hash)).status, 'inactive')
    assert.deepEqual(calls, ['ref_links_get'], 'Already inactive does not send another mutation')
  }
  for (const scenario of ['write-fails','changed-after-write','lost-write-unconfirmed']) {
    mode = scenario; state = 'active'; calls.length = 0
    assert.equal(await deactivateChatplaceHandoffLink(config, id, hash), null)
    assert.deepEqual(calls, ['ref_links_get','ref_links_change_status','ref_links_get'])
  }
  console.log('PASS: bounded hash-only discovery; strict bot/flow/variable/ID receipt; duplicate/oversize refusal; verify before mutation and after; lost-write read recovery; inactive idempotence; no raw code/URL output or live API calls')
}
main().catch(error => { console.error(error); process.exitCode = 1 })
