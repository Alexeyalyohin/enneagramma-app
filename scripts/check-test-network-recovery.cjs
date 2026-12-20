/* eslint-disable @typescript-eslint/no-require-imports -- Exercise real API parsing and hook initialization with isolated network/storage. */
const assert = require('node:assert/strict')
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm')
const ts = require('typescript')
const plain = value => JSON.parse(JSON.stringify(value))
function load(file, globals = {}) {
  const exports = {}
  const source = ts.transpileModule(fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  vm.runInNewContext(source, { exports, ...globals }, { filename: file })
  return exports
}
const snapshot = {
  sessionId: '00000000-0000-4000-8000-000000000001',
  step: { kind: 'ready' }, progress: { answered: 15, total_min: 15 }, matrix: {},
  history: [{ step: { kind: 'ready' }, progress: { answered: 14 }, matrix: {} }],
}
const networkError = result => {
  assert.equal(result.ok, false)
  assert.equal(result.status, 0)
  assert.equal(result.error.code, 'NETWORK_ERROR')
}
async function checkApi() {
  for (const method of ['apiGet', 'apiFetchPaginated', 'apiPost']) {
    let calls = 0
    const api = load('src/lib/fetch-api.ts', { fetch: async () => {
      calls++
      return { ok: true, status: 200, text: async () => { throw Error('Body interrupted') } }
    } })
    networkError(await api[method]('/isolated', {}))
    assert.equal(calls, 1, 'No automatic retry, including writes with an uncertain acknowledgement')
  }
  for (const body of ['{"data":{"session_id":"restored"}}', '', '{broken']) {
    const api = load('src/lib/fetch-api.ts', { fetch: async () => new Response(body) })
    const result = await api.apiGet('/isolated')
    assert.equal(result.ok, true)
    assert.deepEqual(plain(result.data ?? null), body.startsWith('{"data"') ? { session_id: 'restored' } : null)
  }
  const failed = load('src/lib/fetch-api.ts', { fetch: async () => { throw Error('Offline') } })
  networkError(await failed.apiGet('/isolated'))
  const serverError = load('src/lib/fetch-api.ts', { fetch: async () => new Response(
    JSON.stringify({ error: { code: 'SESSION_NOT_FOUND', message: 'Not found' } }), { status: 404 },
  ) })
  assert.equal((await serverError.apiGet('/isolated')).error.code, 'SESSION_NOT_FOUND')
}
async function checkRestore(mode) {
  const states = [], timers = new Map(), writes = [], requests = [], effects = []
  let cursor = 0, cleared = 0, nextTimer = 0
  const waitForAbort = signal => new Promise((resolve, reject) => {
    if (signal.aborted) reject(Error('Aborted'))
    else signal.addEventListener('abort', () => reject(Error('Aborted')), { once: true })
  })
  const api = load('src/lib/fetch-api.ts', { fetch: async (url, init) => {
    requests.push({ url, init })
    if (mode === 'headers-hang') return waitForAbort(init.signal)
    if (mode === 'body-hang') return { ok: true, status: 200, text: () => waitForAbort(init.signal) }
    if (mode === 'body-error') return { ok: true, status: 200, text: async () => { throw Error('Disconnected') } }
    return new Response(JSON.stringify({ data: {
      session_id: snapshot.sessionId, next: { kind: 'ready' },
      progress: { answered: 16, total_min: 16 }, matrix: { restored: true },
    } }))
  } })
  const storage = {
    loadTestState: () => mode === 'new-visitor' ? null : snapshot,
    loadLastTestResult: () => null,
    saveTestState: value => writes.push(plain(value)),
    clearTestState: () => { cleared++ }, saveLastTestResult: () => assert.fail('Unexpected result write'),
  }
  const mocks = {
    react: {
      useState(value) { const i = cursor++; if (!(i in states)) states[i] = value; return [states[i], next => { states[i] = next }] },
      useRef: value => ({ current: value }), useCallback: fn => fn,
      useEffect: fn => { effects.push(fn) },
    },
    'next/navigation': { useRouter: () => ({ push: () => assert.fail('Unexpected navigation') }) },
    '@/lib/fetch-api': api, './storage': storage,
    './attribution': { readTestAttribution: () => assert.fail('No new start') },
    './start-reason': {}, './goals': {}, './goal-transport': {},
  }
  const hook = load('src/lib/test/useTestSession.ts', {
    require: name => { assert(name in mocks, name); return mocks[name] }, AbortController,
    setTimeout: (callback, delay) => { const id = ++nextTimer; timers.set(id, { callback, delay }); return id },
    clearTimeout: id => timers.delete(id),
  })
  hook.useTestSession()
  effects[0]()
  await new Promise(resolve => setImmediate(resolve))
  if (mode.endsWith('-hang')) {
    assert.equal(states[1], 'loading')
    assert.equal(timers.size, 1, 'Restoration must have a deadline')
    const timer = [...timers.values()][0]
    assert.equal(timer.delay, 15000)
    timer.callback()
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(requests[0].init.signal.aborted, true)
  }
  cursor = 0
  const result = hook.useTestSession()
  assert.equal(result.phase, mode === 'new-visitor' ? 'intro' : 'active')
  if (mode !== 'new-visitor') {
    assert.equal(requests.length, 1, 'One restore GET, no new session or retry')
    assert.equal(requests[0].init.method, 'GET')
    assert.equal(result.canGoBack, true)
    assert.equal(timers.size, 0, 'Release timeout after success or failure')
    if (mode === 'success') {
      assert.equal(result.progress.answered, 16, 'Server remains source of truth')
      assert.equal(writes.length, 1)
      assert.deepEqual(writes[0].history, snapshot.history)
    } else {
      assert.deepEqual(plain(result.step), snapshot.step)
      assert.deepEqual(plain(result.progress), snapshot.progress)
      assert.deepEqual(plain(result.matrix), snapshot.matrix)
      assert.equal(writes.length, 0, 'Network failure must not overwrite saved progress')
    }
  } else assert.equal(requests.length, 0, 'Intro does not require the API')
  assert.equal(cleared, 0, 'Never discard the saved session because of a network failure')
}
async function main() {
  await checkApi()
  for (const mode of ['headers-hang', 'body-hang', 'body-error', 'success', 'new-visitor']) await checkRestore(mode)
  console.log('PASS: interrupted bodies return network errors; stalled restoration aborts at 15s and reuses saved progress; success uses server state; intro is API-free; no automatic writes/retries; isolated tests only')
}
main().catch(error => { console.error(error); process.exitCode = 1 })
