/* eslint-disable @typescript-eslint/no-require-imports -- Execute actual TypeScript with synthetic HTTP transport. */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

async function main() {
  const file = path.resolve(__dirname, '../src/lib/leads/register-chatplace-link.ts')
  const requests = [], secret = 'synthetic-key-for-offline-tests-only', cache = new Map()
  const code = 'a'.repeat(43), slug = 'eh_' + code
  const config = { apiKey: secret, automationId: '00000000-0000-4000-8000-000000000001', variableId: '00000000-0000-4000-8000-000000000002' }
  const id = '00000000-0000-4000-8000-000000000003'
  const link = 'https://t.me/Enneagramma_one_bot?start=' + slug
  let mode = 'ok', cancelled = false
  function receipt() {
    return { id, automationId: config.automationId, variableId: config.variableId, utm: code,
      slug, link, status: 'active', keepPriority: true, clientId: null, tags: [] }
  }
  const context = { Response, Headers, AbortSignal: { timeout(milliseconds) {
    assert.equal(milliseconds, 10000)
    const controller = new AbortController()
    if (mode === 'timeout') controller.abort(new DOMException('synthetic timeout', 'TimeoutError'))
    return controller.signal
  } }, TextDecoder, URL, Buffer,
    fetch: async (url, options) => {
      requests.push({ url, options })
      assert.equal(url, 'https://mcp.chatplace.io/mcp')
      assert.equal(options.redirect, 'error')
      assert.equal(options.cache, 'no-store')
      assert.equal(options.headers.Authorization, 'Bearer ' + secret)
      assert.ok(options.signal instanceof AbortSignal)
      const request = JSON.parse(options.body)
      assert.equal(request.method, 'tools/call')
      assert.equal(request.params.name, 'ref_links_create')
      assert.deepEqual(request.params.arguments, {
        automationId: config.automationId, variableId: config.variableId,
        name: 'Enneagramma result handoff', slug, utm: code,
        keepPriority: true, status: 'active', tagIds: [],
      })
      if (mode === 'throw') throw new Error(secret + code)
      if (mode === 'timeout') throw new Error(secret + code)
      if (mode === 'spoofed-timeout') throw Object.assign(new Error(secret + code), { name: 'TimeoutError' })
      if (mode === 'stream-failure') return new Response(new ReadableStream({
        start(controller) { controller.error(new Error(secret + code)) },
      }), { headers: { 'Content-Type': 'application/json' } })
      if (['401', '403', '429', '500'].includes(mode)) return new Response(secret + code, { status: Number(mode) })
      if (mode === 'oversize') return new Response(new ReadableStream({
        start(controller) { controller.enqueue(new Uint8Array(16_385)) }, cancel() { cancelled = true },
      }), { headers: { 'Content-Type': 'application/json' } })
      const value = receipt()
      if (mode === 'wrong-bot') value.link = 'https://t.me/Other_bot?start=' + slug
      if (mode === 'extra-url') value.link += '&other=1'
      if (mode === 'wrong-utm') value.utm = 'b'.repeat(43)
      if (mode === 'wrong-flow') value.automationId = config.variableId
      if (mode === 'wrong-variable') value.variableId = config.automationId
      if (mode === 'inactive') value.status = 'inactive'
      if (mode === 'tags') value.tags = [{ id }]
      if (mode === 'personal') value.clientId = id
      let payload = { jsonrpc: '2.0', id: request.id,
        result: { content: [{ type: 'text', text: JSON.stringify(value) }], isError: false } }
      if (mode === 'rpc-error') payload = { jsonrpc: '2.0', id: request.id, error: { code: -32000, message: secret + code } }
      if (mode === 'tool-error') payload.result.isError = true
      if (mode === 'wrong-id') payload.id = 'mismatched-id'
      if (mode === 'multi-content') payload.result.content.push({ type: 'text', text: JSON.stringify(value) })
      if (mode === 'malformed-text') payload.result.content[0].text = '{'
      return new Response(mode === 'malformed-json' ? '{' : JSON.stringify(payload), {
        headers: { 'Content-Type': mode === 'sse' ? 'text/event-stream' : 'application/json' },
      })
    },
  }
  function load(target) {
    if (cache.has(target)) return cache.get(target)
    const exports = {}; cache.set(target, exports)
    const source = ts.transpileModule(fs.readFileSync(target, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText
    vm.runInNewContext(source, { ...context, exports, require(name) {
      if (name === '@/lib/leads/chatplace-request-budget') return { acquireChatplaceRequestSlot: async () => 'granted', deferChatplaceRequests: async () => true }
      return name.startsWith('@/') ? load(path.resolve(__dirname, '../src', name.slice(2) + '.ts')) : require(name)
    } }, { filename: target })
    return exports
  }
  const register = load(file).registerChatplaceLink
  for (const invalid of [null, { ...config, apiKey: '' }, { ...config, apiKey: 'build-stub' },
    { ...config, apiKey: secret + '\r\nX: value' }, { ...config, automationId: 'bad' }]) {
    const result = await register(invalid, code)
    assert.equal(result.ok, false); assert.equal(result.mayHaveCreated, false)
  }
  assert.equal((await register(config, 'not-a-code')).ok, false)
  assert.equal(requests.length, 0)
  const result = await register(config, code)
  assert.equal(result.ok, true); assert.equal(result.id, id); assert.equal(result.url, link)
  assert.equal(requests.length, 1)
  for (const scenario of ['401', '403', '429', '500', 'throw', 'rpc-error', 'tool-error', 'wrong-id',
    'multi-content', 'malformed-text', 'malformed-json', 'wrong-bot', 'extra-url', 'wrong-utm',
    'wrong-flow', 'wrong-variable', 'inactive', 'tags', 'personal', 'oversize', 'sse']) {
    mode = scenario
    const before = requests.length, failure = await register(config, code)
    assert.equal(failure.ok, false, scenario)
    assert.equal(requests.length, before + 1, 'no automatic retry after ' + scenario)
    assert.equal(failure.mayHaveCreated, !['401', '403', '429'].includes(scenario), scenario)
    assert.ok(!JSON.stringify(failure).includes(secret), scenario)
    assert.ok(!JSON.stringify(failure).includes(code), scenario)
    if (scenario === '429') assert.equal(failure.reason, 'rate_limited')
  }
  assert.equal(cancelled, true)
  for (const [scenario, expected] of [['throw', 'network'], ['timeout', 'deadline'],
    ['spoofed-timeout', 'network'], ['stream-failure', 'response']]) {
    mode = scenario
    const before = requests.length, failure = await register(config, code)
    assert.equal(failure.ok, false)
    assert.equal(failure.failureClass, expected)
    assert.equal(failure.mayHaveCreated, true)
    assert.equal(requests.length, before + 1)
    assert.ok(!JSON.stringify(failure).includes(secret))
    assert.ok(!JSON.stringify(failure).includes(code))
  }
  console.log('PASS: fixed-endpoint registration; strict receipt/bot/flow/variable/code; bounded body/cancellation; sanitized failures; no retries; uncertain creation retained; no credentials or real API calls')
}
main().catch(error => { console.error(error); process.exitCode = 1 })
