import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const sourcePath = path.resolve(
  __dirname,
  '../services/sso/food-session-recovery.ts',
)

function loadRecoveryModule() {
  const source = fs.readFileSync(sourcePath, 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  })
  const mod = { exports: {} }
  const fn = new Function('exports', 'module', outputText)
  fn(mod.exports, mod)
  return mod.exports
}

const { getMucaaSessionReturnTarget, recoverMucaaSession } =
  loadRecoveryModule()

test('maps MUCAA dashboard, food, hvac, and grafana routes to safe probes', () => {
  const origin = 'https://hong97.ltd'

  assert.deepEqual(getMucaaSessionReturnTarget('/mucaa', origin), {
    returnPath: '/mucaa/',
    probePath: '/mucaa/api/locate',
  })
  assert.deepEqual(
    getMucaaSessionReturnTarget('/mucaa/routing?view=live', origin),
    {
      returnPath: '/mucaa/routing?view=live',
      probePath: '/mucaa/api/locate',
    },
  )
  assert.deepEqual(
    getMucaaSessionReturnTarget(
      'https://hong97.ltd/mucaa/food/?date=2026-11-29&token=stale&password=old#meal',
      origin,
    ),
    {
      returnPath: '/mucaa/food/?date=2026-11-29',
      probePath: '/mucaa/food/api/health',
    },
  )
  assert.deepEqual(getMucaaSessionReturnTarget('/mucaa/hvac', origin), {
    returnPath: '/mucaa/hvac/',
    probePath: '/mucaa/hvac/',
  })
  assert.deepEqual(getMucaaSessionReturnTarget('/mucaa/grafana/', origin), {
    returnPath: '/mucaa/grafana/',
    probePath: '/mucaa/grafana/',
  })
  assert.equal(getMucaaSessionReturnTarget('/mucaa/api/status', origin), undefined)
  assert.equal(
    getMucaaSessionReturnTarget('https://evil.example/mucaa/', origin),
    undefined,
  )
})

test('recovers dashboard session on 200/403 and enforces 60s cooldown', async () => {
  const store = new Map()
  const storage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, v),
  }
  const replaced = []
  const probed = []
  const controller = new AbortController()

  const ok = await recoverMucaaSession({
    redirect: '/mucaa/',
    origin: 'https://hong97.ltd',
    fetch: async (url) => {
      probed.push(url)
      return { status: 200 }
    },
    storage,
    replace: (path) => replaced.push(path),
    signal: controller.signal,
    now: 100_000,
  })

  assert.equal(ok, true)
  assert.deepEqual(probed, ['/mucaa/api/locate'])
  assert.deepEqual(replaced, ['/mucaa/'])

  const cooledDown = await recoverMucaaSession({
    redirect: '/mucaa/',
    origin: 'https://hong97.ltd',
    fetch: async () => ({ status: 200 }),
    storage,
    replace: (path) => replaced.push(path),
    signal: controller.signal,
    now: 130_000,
  })

  assert.equal(cooledDown, false)
  assert.deepEqual(replaced, ['/mucaa/'])
})

test('does not redirect when gateway probe returns 401', async () => {
  const storage = { getItem: () => null, setItem: () => {} }
  const replaced = []
  const controller = new AbortController()

  const ok = await recoverMucaaSession({
    redirect: '/mucaa/',
    origin: 'https://hong97.ltd',
    fetch: async () => ({ status: 401 }),
    storage,
    replace: (path) => replaced.push(path),
    signal: controller.signal,
    now: 100_000,
  })

  assert.equal(ok, false)
  assert.deepEqual(replaced, [])
})
