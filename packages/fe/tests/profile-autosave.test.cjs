const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createRequire } = require('node:module')
const test = require('node:test')

const root = path.resolve(__dirname, '..')
const req = createRequire(path.join(root, 'package.json'))
const ts = req('typescript')

function load(file) {
  const module = { exports: {} }
  const code = ts.transpileModule(fs.readFileSync(path.join(root, file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  new Function('module', 'exports', code)(module, module.exports)
  return module.exports
}

const { ProfileAutosaveQueue } = load('services/sso/profile-autosave.ts')
const { resolveSsoSourceConfig } = load('services/sso/source-config.ts')
const baseline = { name: 'Fixture', gender: 'other', bio: '' }
const tick = () => new Promise(resolve => setImmediate(resolve))

test('Meals and Wishlist share the embedded profile and autosave settings', () => {
  assert.deepEqual(resolveSsoSourceConfig('wishlist'), resolveSsoSourceConfig('canieat'))
  assert.equal(resolveSsoSourceConfig('canieat').autoSaveProfile, true)
  assert.equal(resolveSsoSourceConfig('walkcalc').autoSaveProfile, undefined)
  assert.equal(resolveSsoSourceConfig('').autoSaveProfile, undefined)
})

test('rapid drafts coalesce and only changed fields are submitted', async () => {
  const patches = []
  const pending = []
  const queue = new ProfileAutosaveQueue(
    baseline, async patch => { patches.push(patch) },
    value => pending.push(value), assert.fail, 10000,
  )
  queue.update(baseline)
  queue.update({ ...baseline, name: '' })
  queue.update({ ...baseline, name: 'Fixture A' })
  queue.update({ ...baseline, name: ' Fixture AB ' })
  assert.deepEqual(patches, [])
  queue.flush()
  await tick()
  assert.deepEqual(patches, [{ name: 'Fixture AB' }])
  queue.update({ ...baseline, name: 'Fixture AB', bio: 'Bio' })
  queue.flush()
  await tick()
  assert.deepEqual(patches, [{ name: 'Fixture AB' }, { bio: 'Bio' }])
  assert.equal(pending.at(-1), false)
  queue.dispose()
})

test('a newer draft waits for an in-flight save, including reverting an edit', async () => {
  const patches = []
  let release
  const queue = new ProfileAutosaveQueue(
    baseline,
    async patch => {
      patches.push(patch)
      if (patches.length === 1) await new Promise(resolve => { release = resolve })
    },
    () => {}, assert.fail, 10000,
  )
  queue.update({ ...baseline, name: 'Changed' })
  queue.flush()
  queue.update(baseline)
  queue.flush()
  assert.deepEqual(patches, [{ name: 'Changed' }])
  release()
  await tick()
  assert.deepEqual(patches, [{ name: 'Changed' }, { name: 'Fixture' }])
  queue.dispose()
})

test('failed saves report failure and allow further edits', async () => {
  const errors = []
  let failure = true
  const patches = []
  const queue = new ProfileAutosaveQueue(
    baseline,
    async patch => {
      if (failure) throw new Error('offline')
      patches.push(patch)
    },
    () => {}, error => errors.push(error.message), 10000,
  )
  queue.update({ ...baseline, bio: 'Draft' })
  queue.flush()
  await tick()
  assert.deepEqual(errors, ['offline'])
  failure = false
  queue.update({ ...baseline, bio: 'Draft two' })
  queue.flush()
  await tick()
  assert.deepEqual(patches, [{ bio: 'Draft two' }])
  queue.dispose()
})
