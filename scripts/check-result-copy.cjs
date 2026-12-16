/* eslint-disable @typescript-eslint/no-require-imports -- Exercise actual component handlers with synthetic clipboard and hook state. */
const assert = require('node:assert/strict')
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm')
const ts = require('typescript'), React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const root = path.resolve(__dirname, '..'), cache = new Map(), states = []
let stateIndex = 0, write = async () => {}, retests = 0
const writes = []
function load(file) {
  if (cache.has(file)) return cache.get(file)
  const exports = {}; cache.set(file, exports)
  const source = ts.transpileModule(fs.readFileSync(path.join(root, file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText
  vm.runInNewContext(source, { exports, URL,
    window: { location: { origin: 'https://test.enneagramma.one' } },
    navigator: { clipboard: { writeText: async url => { writes.push(url); await write() } } },
    require(name) {
      if (name === 'react') return { ...React, useState(initial) {
        const index = stateIndex++
        if (!(index in states)) states[index] = initial
        return [states[index], value => { states[index] = value }]
      } }
      if (name === 'next/link') return { default: ({ href, children }) => React.createElement('a', { href }, children) }
      if (name.startsWith('@/')) {
        const base = 'src/' + name.slice(2)
        return load(base + (fs.existsSync(path.join(root, base + '.tsx')) ? '.tsx' : '.ts'))
      }
      return require(name)
    },
  })
  return exports
}
function elements(node) {
  if (!node || typeof node !== 'object') return []
  return [node, ...React.Children.toArray(node.props?.children).flatMap(elements)]
}
async function main() {
  const { ResultActions } = load('src/components/features/result/ResultActions.tsx')
  const onRetest = () => { retests++ }
  const render = () => { stateIndex = 0; return ResultActions({ sessionId: 'qa-copy-result', onRetest }) }
  const markup = () => renderToStaticMarkup(render())
  const copy = () => elements(render()).find(node => typeof node.props?.onClick === 'function').props.onClick()
  assert.match(markup(), /role="status"[^>]*><\/p>/)
  const retest = elements(render()).find(node => node.props?.render)?.props.render
  assert.equal(retest.props.href, '/test?retest=1')
  assert.equal(retest.props.onNavigate, onRetest)
  let resolve
  write = () => new Promise(done => { resolve = done })
  const pending = copy()
  assert(!markup().includes('Ссылка скопирована'), 'Do not announce success before clipboard resolves')
  resolve(); await pending
  assert.match(markup(), /role="status"[^>]*>Ссылка скопирована<\/p>/)
  assert(!markup().includes('Скопируй ссылку вручную'))
  write = async () => { throw Error('Synthetic clipboard denial') }
  await copy()
  assert(!markup().includes('Ссылка скопирована'), 'Clear stale success after denial')
  assert.match(markup(), /Скопируй ссылку вручную/)
  assert.match(markup(), /readonly=""[^>]*value="https:\/\/test.enneagramma.one\/test\/result\/qa-copy-result"/i)
  let selected = false
  elements(render()).find(node => node.type === 'input').props.onFocus({ currentTarget: { select() { selected = true } } })
  assert(selected)
  write = async () => {}
  await copy()
  assert.match(markup(), /role="status"[^>]*>Ссылка скопирована<\/p>/)
  assert(!markup().includes('Скопируй ссылку вручную'), 'Clear manual fallback after successful retry')
  assert.equal(writes.length, 3)
  assert(writes.every(url => url === 'https://test.enneagramma.one/test/result/qa-copy-result'))
  assert.equal(retests, 0, 'Copy must not restart the test')
  console.log('PASS: inline status only after clipboard success; denial/manual selection; retry recovery; stable retest wiring; no real clipboard or network')
}
main().catch(error => { console.error(error); process.exitCode = 1 })
