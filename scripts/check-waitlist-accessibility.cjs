/* eslint-disable @typescript-eslint/no-require-imports -- Render actual forms; substitute form state without submitting consent or contacts. */
const assert = require('node:assert/strict')
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm')
const ts = require('typescript'), React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const root = path.resolve(__dirname, '..'), cache = new Map()
let errors = {}, resolver, phoneRef, networkCalls = 0
const expectedPhoneRef = () => {}
const defaults = { phone: '', email: '', fullName: '', tier: 'self', consent: false }
function load(file) {
  file = path.resolve(root, file)
  if (cache.has(file)) return cache.get(file)
  const exports = {}; cache.set(file, exports)
  const source = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText
  vm.runInNewContext(source, { exports, require(name) {
    if (name === 'react-hook-form') return {
      useForm(options) {
        resolver = options.resolver
        return { control: {}, register: name => ({ name }), handleSubmit: () => () => { throw Error('Must not submit') }, formState: { errors } }
      },
      useWatch: () => false,
      Controller: ({ name, render }) => render({ field: { value: defaults[name], onChange() {}, onBlur() {}, ref: name === 'phone' ? expectedPhoneRef : () => {} } }),
    }
    if (name === '@/lib/fetch-api') return { apiPost() { networkCalls++; throw Error('No network allowed') } }
    if (name === '@/components/features/leads/PhoneInput') {
      const { PhoneInput } = load('src/components/features/leads/PhoneInput.tsx')
      return { PhoneInput: props => { phoneRef = props.ref; return React.createElement(PhoneInput, props) } }
    }
    if (name.startsWith('@/')) return load('src/' + name.slice(2) + (fs.existsSync(path.join(root, 'src', name.slice(2) + '.tsx')) ? '.tsx' : '.ts'))
    if (name.startsWith('.')) return load(path.relative(root, path.resolve(path.dirname(file), name + '.tsx')))
    return require(name)
  } })
  return exports
}
function byId(html, id) {
  const tag = html.match(new RegExp(`<[^>]+\\bid="${id}"[^>]*>`))
  assert(tag, `Missing element ${id}`)
  return tag[0]
}
function attr(tag, name) { return tag.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1] }
async function main() {
  const { WaitlistForm } = load('src/components/features/waitlist/WaitlistForm.tsx')
  const render = () => renderToStaticMarkup(React.createElement(WaitlistForm, { onSubmitted() { throw Error('Must not submit') } }))
  const clean = render()
  const { zPhoneRu } = load('src/lib/phone.ts')
  const checkPhone = async phone => (await resolver({ ...defaults, phone }, {}, { shouldUseNativeValidation: false })).errors.phone
  for (const phone of ['+7 (999) 000-00-0', ' +7999000000 ', '+1 999 000 000']) {
    assert(await checkPhone(phone), 'The form must reject ' + phone)
    assert(!zPhoneRu.safeParse(phone).success, 'The API must reject ' + phone)
  }
  for (const phone of ['+7 (999) 000-00-00', '8 (999) 000-00-00', '9990000000']) {
    assert.equal(await checkPhone(phone), undefined)
    assert.equal(zPhoneRu.parse(phone), '+79990000000')
  }
  const group = clean.match(/<[^>]+role="radiogroup"[^>]*>/)[0]
  assert.equal(attr(group, 'aria-labelledby'), 'waitlist-tier-label')
  byId(clean, 'waitlist-tier-label')
  assert.match(clean, /id="waitlist-tier-label"[^>]*>Какой тариф интересен</)
  assert.equal(phoneRef, expectedPhoneRef, 'Controller ref must reach PhoneInput')
  for (const field of ['phone', 'email', 'name']) {
    const tag = byId(clean, 'waitlist-' + field)
    assert.equal(attr(tag, 'aria-invalid'), 'false')
    assert.equal(attr(tag, 'aria-describedby'), undefined)
    assert(!clean.includes(`id="waitlist-${field}-error"`))
  }
  assert.match(byId(clean, 'waitlist-phone'), /\brequired(?:="")?(?:\s|>)/)
  const boundary = await resolver({ ...defaults, fullName: 'x'.repeat(120) }, {}, { criteriaMode: 'all', shouldUseNativeValidation: false })
  assert(!boundary.errors.fullName, 'The existing 120-character name limit must remain inclusive')
  const validated = await resolver({ ...defaults, email: 'invalid', fullName: 'x'.repeat(121) }, {}, { criteriaMode: 'all', shouldUseNativeValidation: false })
  errors = validated.errors
  assert(errors.phone && errors.email && errors.fullName, 'Use real local schema errors')
  assert.equal(errors.fullName.message, 'Имя не должно быть длиннее 120 символов')
  const invalid = render()
  assert(invalid.includes('Имя не должно быть длиннее 120 символов'), 'Render the approved name error')
  for (const field of ['phone', 'email', 'name']) {
    const tag = byId(invalid, 'waitlist-' + field), id = 'waitlist-' + field + '-error'
    assert.equal(attr(tag, 'aria-invalid'), 'true')
    assert.equal(attr(tag, 'aria-describedby'), id)
    assert.equal(attr(byId(invalid, id), 'role'), 'alert')
  }
  errors = {}; const recovered = render()
  assert(!recovered.includes('aria-describedby="waitlist-phone-error"'))
  assert(!recovered.includes('aria-describedby="waitlist-email-error"'))
  assert(!recovered.includes('aria-describedby="waitlist-name-error"'))
  assert.equal(networkCalls, 0)
  console.log('PASS: named radio group; real schema errors linked to actual phone/email/name inputs; inclusive name limit; required phone; Controller ref forwarding; no stale descriptions after recovery; no submit/network')
}
main().catch(error => { console.error(error); process.exitCode = 1 })
