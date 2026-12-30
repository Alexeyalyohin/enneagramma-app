/* eslint-disable @typescript-eslint/no-require-imports -- Render actual controls and measure their stylesheet tokens. */
const assert = require('node:assert/strict')
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm')
const ts = require('typescript'), React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const root = path.resolve(__dirname, '..')
function load(file) {
  const exports = {}
  const source = ts.transpileModule(fs.readFileSync(path.join(root, file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText
  vm.runInNewContext(source, { exports, require(name) {
    return name === '@/lib/utils' ? load('src/lib/utils.ts') : require(name)
  } })
  return exports
}
const styles = fs.readFileSync(path.join(root, 'src/app/globals.css'), 'utf8').match(/:root\s*\{([\s\S]*?)\n\}/)[1]
const tokens = Object.fromEntries([...styles.matchAll(/--([\w-]+):\s*(#[\da-f]{6})/gi)]
  .map(([, name, hex]) => [name, hex.slice(1).match(/../g).map(value => parseInt(value, 16))]))
const blend = (front, back, alpha) => front.map((value, i) => value * alpha + back[i] * (1 - alpha))
function luminance(rgb) {
  return rgb.map(value => {
    value /= 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  }).reduce((sum, value, i) => sum + value * [0.2126, 0.7152, 0.0722][i], 0)
}
function contrast(front, back) {
  const a = luminance(front), b = luminance(back)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}
assert.equal(contrast([0, 0, 0], [255, 255, 255]), 21)
assert.equal(contrast([100, 100, 100], [100, 100, 100]), 1)
const { Checkbox } = load('src/components/ui/checkbox.tsx')
const { Input } = load('src/components/ui/input.tsx')
const { RadioGroup, RadioGroupItem } = load('src/components/ui/radio-group.tsx')
const controls = {
  checkbox: renderToStaticMarkup(React.createElement(Checkbox)),
  input: renderToStaticMarkup(React.createElement(Input)),
  'radio-group-item': renderToStaticMarkup(React.createElement(RadioGroup, { defaultValue: 'selected' },
    React.createElement(RadioGroupItem, { value: 'unchecked' }))),
}
function borderColor(markup, slot) {
  const element = markup.match(new RegExp(`<[^>]*data-slot="${slot}"[^>]*>`))[0]
  const classes = element.match(/class="([^"]*)"/)[1].split(/\s+/)
  const borderTokens = classes.filter(name => name.startsWith('border-') && tokens[name.slice(7)])
  assert.equal(borderTokens.length, 1, `Expected one plain border color on ${slot}`)
  return tokens[borderTokens[0].slice(7)]
}
const surfaces = { background: tokens.background, card: tokens.card,
  telegram: blend(tokens.primary, tokens.background, 0.05) }
const checks = []
const { Alert, AlertDescription } = load('src/components/ui/alert.tsx')
const alertMarkup = renderToStaticMarkup(React.createElement(Alert, { variant: 'destructive' },
  React.createElement(AlertDescription, null, 'Error')))
const descriptionColor = alertMarkup.match(/\*:data-\[slot=alert-description\]:text-destructive(?:\/(\d+))?(?=\s|")/)
assert(descriptionColor && alertMarkup.includes('bg-card') && alertMarkup.includes('data-slot="alert-description"'))
const errorText = blend(tokens.destructive, tokens.card, Number(descriptionColor[1] ?? 100) / 100)
checks.push({ name: 'error-description/card', ratio: contrast(errorText, tokens.card), minimum: 4.5 })
for (const [surface, background] of Object.entries(surfaces)) {
  for (const token of ['foreground', 'muted-foreground', 'primary']) {
    checks.push({ name: `${token}/${surface}`, ratio: contrast(tokens[token], background), minimum: 4.5 })
  }
  for (const [slot, markup] of Object.entries(controls)) {
    checks.push({ name: `${slot}-border/${surface}`, ratio: contrast(borderColor(markup, slot), background), minimum: 3 })
  }
}
checks.push({ name: 'primary-button', ratio: contrast(tokens['primary-foreground'], tokens.primary), minimum: 4.5 })
checks.push({ name: 'primary-button-hover', ratio: contrast(tokens['primary-foreground'], blend(tokens.primary, tokens.background, 0.8)), minimum: 4.5 })
checks.push({ name: 'checked-checkbox-mark', ratio: contrast(tokens['primary-foreground'], tokens.primary), minimum: 3 })
for (const check of checks) assert(check.ratio >= check.minimum, `${check.name}: ${check.ratio.toFixed(3)} < ${check.minimum}`)
console.log(JSON.stringify({ ok: true, checks: checks.map(check => ({ ...check, ratio: Number(check.ratio.toFixed(3)) })) }))
