/* eslint-disable @typescript-eslint/no-require-imports -- Exercise real TS browser modules with controlled browser primitives. */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
function runtime(win, doc) {
  const cache = new Map()
  function load(file) {
    if (cache.has(file)) return cache.get(file)
    const exports = {}
    cache.set(file, exports)
    const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText
    vm.runInNewContext(code, { exports, window: win, document: doc, URL, Date, console: { info() {} }, require(name) {
      if (name === 'react') return { useEffect(fn) { fn() } }
      let next = name.startsWith('@/') ? path.join(__dirname, '../src', name.slice(2)) : path.resolve(path.dirname(file), name)
      next += fs.existsSync(next + '.ts') ? '.ts' : '.tsx'
      return load(next)
    } }, { filename: file })
    return exports
  }
  return name => load(path.join(__dirname, '../src', name))
}
function browser() {
  const storage = new Map(), listeners = [], messages = [], frames = [], scripts = [], readyMessages = []
  const win = {
    location: { hostname: 'test.enneagramma.one', origin: 'https://test.enneagramma.one' },
    parent: { postMessage: (...args) => readyMessages.push(args) },
    sessionStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
    addEventListener: (_, fn) => listeners.push(fn), removeEventListener() {},
  }
  const doc = {
    createElement: tag => tag === 'iframe' ? { contentWindow: { postMessage: (...args) => messages.push(args) }, setAttribute() {} } : {},
    body: { append: frame => frames.push(frame) }, head: { append: script => scripts.push(script) },
  }
  return { win, doc, storage, listeners, messages, frames, scripts, readyMessages }
}
const b = browser(), load = runtime(b.win, b.doc)
const { TEST_GOALS, answerMilestoneGoals } = load('lib/test/goals.ts')
const plain = value => JSON.parse(JSON.stringify(value))
assert.deepEqual(plain(answerMilestoneGoals(4, 5)), [TEST_GOALS.q5])
assert.deepEqual(plain(answerMilestoneGoals(14, 15)), [TEST_GOALS.q15])
for (const pair of [[0, 1], [5, 5], [6, 4], [15, 15]]) assert.deepEqual(plain(answerMilestoneGoals(...pair)), [])
const { reportTestGoal } = load('lib/test/goal-transport.ts')
assert.equal(reportTestGoal('private-result-session', 'unknown'), false)
assert.equal(b.frames.length, 0)
assert.equal(reportTestGoal('private-result-session', TEST_GOALS.start), true)
assert.equal(reportTestGoal('private-result-session', TEST_GOALS.start), false)
assert.equal(b.frames.length, 1)
assert.equal(b.frames[0].src, 'https://test.enneagramma.one/test/analytics')
assert.equal(b.frames[0].referrerPolicy, 'no-referrer')
assert.equal(b.frames[0].hidden, true)
assert.equal(b.messages.length, 0, 'Wait for receiver readiness')
const ready = { data: { type: 'enneagramma:test-goals-ready' }, origin: b.win.location.origin, source: b.frames[0].contentWindow }
b.listeners[0]({ ...ready, origin: 'https://attacker.example' })
b.listeners[0]({ ...ready, source: {} })
assert.equal(b.messages.length, 0)
b.listeners[0](ready)
assert.deepEqual(plain(b.messages[0]), [{ type: 'enneagramma:test-goal', goal: TEST_GOALS.start }, b.win.location.origin])
assert.equal(JSON.stringify(b.messages).includes('private-result-session'), false)
assert.equal(reportTestGoal('private-result-session', TEST_GOALS.q5), true)
assert.equal(b.frames.length, 1)
assert.equal(b.messages.length, 2)
// A document reload shares sessionStorage; already queued goals are not repeated.
const reloaded = runtime(b.win, b.doc)('lib/test/goal-transport.ts')
assert.equal(reloaded.reportTestGoal('private-result-session', TEST_GOALS.start), false)
const blocked = browser()
blocked.win.sessionStorage = { getItem() { throw Error('disabled') }, setItem() { throw Error('disabled') } }
const blockedGoals = runtime(blocked.win, blocked.doc)('lib/test/goal-transport.ts')
assert.equal(blockedGoals.reportTestGoal('session', TEST_GOALS.start), true)
assert.equal(blockedGoals.reportTestGoal('session', TEST_GOALS.start), false)
const failed = browser()
failed.doc.body.append = () => { throw Error('blocked') }
assert.equal(runtime(failed.win, failed.doc)('lib/test/goal-transport.ts').reportTestGoal('session', TEST_GOALS.start), false)
const local = browser()
local.win.location.hostname = 'localhost'
assert.equal(runtime(local.win, local.doc)('lib/test/goal-transport.ts').reportTestGoal('session', TEST_GOALS.start), false)
assert.equal(local.frames.length, 0)
const child = browser()
runtime(child.win, child.doc)('components/features/test/GoalReceiver.tsx').GoalReceiver()
assert.equal(child.readyMessages.length, 1)
const incoming = { origin: child.win.location.origin, source: child.win.parent, data: { type: 'enneagramma:test-goal', goal: TEST_GOALS.start } }
child.listeners[0]({ ...incoming, origin: 'https://attacker.example' })
child.listeners[0]({ ...incoming, source: {} })
child.listeners[0]({ ...incoming, data: { type: 'enneagramma:test-goal', goal: 'not-allowed' } })
assert.equal(child.scripts.length, 0)
child.listeners[0](incoming)
child.listeners[0]({ ...incoming, data: { type: 'enneagramma:test-goal', goal: TEST_GOALS.telegram, typeResult: 3, contact: 'ignored' } })
assert.equal(child.scripts.length, 1)
assert.equal(child.scripts[0].src, 'https://mc.yandex.ru/metrika/tag.js')
const commands = child.win.ym.a
const init = commands.find(x => x[1] === 'init')[2]
for (const option of ['webvisor', 'clickmap', 'trackLinks', 'sendTitle', 'ecommerce']) assert.equal(init[option], false)
assert.equal(init.disableYtm, true)
assert.equal(init.defer, true)
assert.equal(init.referrer, '')
assert.equal(init.url, 'https://test.enneagramma.one/test')
assert.equal(commands.filter(x => x[1] === 'init').length, 1)
assert.equal(commands.filter(x => x[1] === 'hit').length, 1)
assert.equal(commands.filter(x => x[1] === 'reachGoal').length, 2)
assert.equal(JSON.stringify(commands).includes('ignored'), false)
assert.equal(JSON.stringify(commands).includes('typeResult'), false)
assert.ok(commands.filter(x => x[1] === 'reachGoal').every(x => JSON.stringify(x[3]) === '{}'))
console.log('PASS: milestones, dedup/reload, blocked storage, readiness, origin/source/goal validation, private fixed URL, no Webvisor and empty goal parameters')
