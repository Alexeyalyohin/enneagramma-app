/* eslint-disable @typescript-eslint/no-require-imports -- Exercise actual storage with isolated in-memory browser data. */
const assert = require('node:assert/strict')
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm')
const ts = require('typescript')
const source = ts.transpileModule(fs.readFileSync(path.resolve(__dirname, '../src/lib/test/storage.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText
const values = new Map(), writes = []
let blocked = false
const localStorage = {
  getItem(key) { if (blocked) throw Error('Storage unavailable'); return values.get(key) ?? null },
  setItem(key, value) { if (blocked) throw Error('Storage unavailable'); values.set(key, value); writes.push(key) },
  removeItem(key) { if (blocked) throw Error('Storage unavailable'); values.delete(key) },
}
const exportsObject = {}
vm.runInNewContext(source, { exports: exportsObject, window: { localStorage } })
const plain = value => JSON.parse(JSON.stringify(value))
const storage = exportsObject
const snapshot = {
  sessionId: '00000000-0000-4000-8000-000000000001', step: { kind: 'ready' },
  progress: { answered: 15, total_min: 15 },
  matrix: { social: { assertive: 0, compliant: 0, withdrawn: 0 }, harmonic: { positive: 0, competency: 0, reactive: 0 }, center: { gut: 0, heart: 0, head: 0 } },
}
const last = { sessionId: '00000000-0000-4000-8000-000000000002', type: 3 }
storage.saveLastTestResult(last)
for (const history of [undefined, null, 'broken', {}, [null], [42], [{}],
  [{ step: { kind: 'ready' }, progress: snapshot.progress }],
  [{ step: [], progress: snapshot.progress, matrix: snapshot.matrix }],
  [{ step: { kind: 'ready' }, progress: snapshot.progress, matrix: snapshot.matrix }, null]]) {
  storage.saveTestState({ ...snapshot, history })
  const before = [...values.entries()]
  const restored = plain(storage.loadTestState())
  assert.deepEqual(restored.history, [], 'Incomplete history must not crash consumers using history.length')
  assert.equal(restored.sessionId, snapshot.sessionId, 'Keep the same session for server restoration')
  assert.deepEqual(restored.step, snapshot.step)
  assert.deepEqual(restored.progress, snapshot.progress)
  assert.deepEqual(restored.matrix, snapshot.matrix)
  assert.deepEqual([...values.entries()], before, 'Reading does not rewrite or delete stored data')
  assert.deepEqual(plain(storage.loadLastTestResult()), last, 'Keep the completed result independent')
}
const history = [{ step: { kind: 'ready' }, progress: snapshot.progress, matrix: snapshot.matrix }]
storage.saveTestState({ ...snapshot, history })
assert.deepEqual(plain(storage.loadTestState()), { ...snapshot, history }, 'Preserve valid back history exactly')
values.set('enneagramma:test:v1', '{')
assert.equal(storage.loadTestState(), null)
values.set('enneagramma:test:v1', 'null')
assert.equal(storage.loadTestState(), null)
values.set('enneagramma:test:v1', JSON.stringify({ sessionId: snapshot.sessionId }))
assert.equal(storage.loadTestState(), null)
blocked = true
assert.equal(storage.loadTestState(), null)
assert.equal(storage.loadLastTestResult(), null)
assert.doesNotThrow(() => storage.saveTestState(snapshot))
assert.doesNotThrow(() => storage.saveLastTestResult(last))
const serverExports = {}
vm.runInNewContext(source, { exports: serverExports })
assert.equal(serverExports.loadTestState(), null)
assert.equal(serverExports.loadLastTestResult(), null)
assert(writes.length > 0)
console.log('PASS: incomplete history normalized without losing session/current step/last result; valid history retained; broken JSON/blocked storage/SSR safe; in-memory only')
