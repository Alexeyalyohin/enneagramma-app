/* eslint-disable @typescript-eslint/no-require-imports -- Exercise the real TS module without a test dependency. */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
function load(name) {
  const source = fs.readFileSync(require('node:path').join(__dirname, '../src/lib/auth/', name + '.ts'), 'utf8')
  const exportsObject = {}
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText,
    { exports: exportsObject, require, URLSearchParams })
  return exportsObject
}
const { updateRecoveredPassword } = load('password-recovery')
const { readRecoveryTokens, establishRecoverySession } = load('recovery-link')

function client({ expired = false, admin = true, user = true, updateFails = false } = {}) {
  const calls = []
  return {
    calls,
    auth: {
      async setSession(args) { calls.push(['session', args]); return { error: expired ? {} : null } },
      async getUser() { calls.push(['user']); return { data: { user: user ? { id: 'owner' } : null }, error: null } },
      async updateUser(args) { calls.push(['update', args]); return { error: updateFails ? {} : null } },
      async signOut() { calls.push(['signout']); return { error: null } },
    },
    async rpc(name) { calls.push(['rpc', name]); return { data: admin, error: null } },
  }
}

async function main() {
  for (const hash of ['', '#type=recovery', '#type=signup&access_token=a&refresh_token=b', '#type=recovery&access_token=a', '#error_code=otp_expired&type=recovery&access_token=a&refresh_token=b']) {
    assert.equal(readRecoveryTokens(hash), null)
  }
  const tokens = readRecoveryTokens('#type=recovery&access_token=a&refresh_token=b')
  assert.equal(tokens.access_token, 'a')
  assert.equal(tokens.refresh_token, 'b')
  const expired = client({ expired: true })
  assert.equal(await establishRecoverySession(expired, tokens), false)
  assert.deepEqual(expired.calls.map(x => x[0]), ['session'])
  const valid = client()
  assert.equal(await establishRecoverySession(valid, tokens), true)
  assert.deepEqual(valid.calls.map(x => x[0]), ['session', 'user', 'rpc'])
  for (const config of [{ admin: false }, { user: false }]) {
    const outsider = client(config)
    assert.equal(await establishRecoverySession(outsider, tokens), false)
    assert.equal(outsider.calls.at(-1)[0], 'signout')
  }
  for (const [password, confirm] of [['short', 'short'], ['x'.repeat(73), 'x'.repeat(73)], ['valid-password', 'different'], [null, null]]) {
    const c = client()
    assert.ok((await updateRecoveredPassword(c, password, confirm)).error)
    assert.equal(c.calls.length, 0)
  }
  for (const config of [{ user: false }, { admin: false }]) {
    const c = client(config)
    assert.ok((await updateRecoveredPassword(c, 'valid-password', 'valid-password')).error)
    assert.equal(c.calls.some(x => x[0] === 'update'), false)
  }
  const failed = client({ updateFails: true })
  assert.ok((await updateRecoveredPassword(failed, 'valid-password', 'valid-password')).error)
  assert.equal(failed.calls.some(x => x[0] === 'signout'), false)
  const success = client()
  assert.equal((await updateRecoveredPassword(success, 'valid-password', 'valid-password')).success, true)
  assert.deepEqual(success.calls.map(x => x[0]), ['user', 'rpc', 'update', 'signout'])
  const configExports = {}
  const configSource = fs.readFileSync(require('node:path').join(__dirname, '../next.config.ts'), 'utf8')
  vm.runInNewContext(ts.transpileModule(configSource, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText,
    { exports: configExports })
  const authHeaders = new Map()
  for (const rule of await configExports.default.headers()) {
    if (['/:path*', '/auth/:path*'].includes(rule.source)) {
      for (const header of rule.headers) authHeaders.set(header.key, header.value)
    }
  }
  assert.equal(authHeaders.get('Referrer-Policy'), 'no-referrer', 'Auth header must override the global policy')
  assert.equal(authHeaders.get('Cache-Control'), 'private, no-store')
  console.log('Password recovery: invalid/expired links, owner authorization, password validation, retry and success passed')
}
main().catch(error => { console.error(error); process.exitCode = 1 })
