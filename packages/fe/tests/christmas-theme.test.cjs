const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createRequire } = require('node:module')
const test = require('node:test')

const root = path.resolve(__dirname, '..')
const req = createRequire(path.join(root, 'package.json'))
const ts = req('typescript')

function loadTsModule(relativePath, mocks = {}) {
  const filename = path.join(root, relativePath)
  const module = { exports: {} }
  const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
    },
  }).outputText

  const localRequire = (name) => {
    if (name in mocks) {
      return mocks[name]
    }
    if (name.startsWith('.')) {
      const resolved = path.resolve(path.dirname(filename), name)
      for (const candidate of [resolved, `${resolved}.ts`, `${resolved}.tsx`]) {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return loadTsModule(path.relative(root, candidate), mocks)
        }
      }
    }
    return req(name)
  }

  new Function('require', 'module', 'exports', code)(
    localRequire,
    module,
    module.exports,
  )
  return module.exports
}

const { SITE_TIME_ZONE, getSiteMonth, isPrideMonth, isChristmasMonth } =
  loadTsModule('utils/seasonal-theme.ts')

const { resolveLogoVariant } = loadTsModule('components/common/Logo.tsx', {
  'next/link': { default: () => null },
  react: {
    createElement: () => null,
    Fragment: Symbol('Fragment'),
    useId: () => 'test-id',
  },
  './SantaHat': { default: () => null, SantaHat: () => null },
})

test('uses Asia/Shanghai boundaries for June pride and December christmas', () => {
  assert.equal(SITE_TIME_ZONE, 'Asia/Shanghai')

  const beforeDec = new Date('2026-11-30T15:59:59Z')
  const startDec = new Date('2026-11-30T16:00:00Z')
  const endDec = new Date('2026-12-31T15:59:59Z')
  const afterDec = new Date('2026-12-31T16:00:00Z')
  const startJune = new Date('2026-05-31T16:00:00Z')
  const afterJune = new Date('2026-06-30T16:00:00Z')

  assert.equal(getSiteMonth(beforeDec), 11)
  assert.equal(isChristmasMonth(beforeDec), false)

  assert.equal(getSiteMonth(startDec), 12)
  assert.equal(isChristmasMonth(startDec), true)

  assert.equal(getSiteMonth(endDec), 12)
  assert.equal(isChristmasMonth(endDec), true)

  assert.equal(getSiteMonth(afterDec), 1)
  assert.equal(isChristmasMonth(afterDec), false)

  assert.equal(getSiteMonth(startJune), 6)
  assert.equal(isPrideMonth(startJune), true)

  assert.equal(getSiteMonth(afterJune), 7)
  assert.equal(isPrideMonth(afterJune), false)
})

test('resolveLogoVariant selects christmas in December when not in development', () => {
  const prevEnv = process.env.NODE_ENV
  try {
    process.env.NODE_ENV = 'production'
    assert.equal(
      resolveLogoVariant('auto', new Date('2026-11-30T15:59:59Z')),
      'default',
    )
    assert.equal(
      resolveLogoVariant('auto', new Date('2026-11-30T16:00:00Z')),
      'christmas',
    )
    assert.equal(
      resolveLogoVariant('auto', new Date('2026-12-31T15:59:59Z')),
      'christmas',
    )
    assert.equal(
      resolveLogoVariant('auto', new Date('2026-12-31T16:00:00Z')),
      'default',
    )
    assert.equal(
      resolveLogoVariant('auto', new Date('2026-05-31T16:00:00Z')),
      'pride',
    )
    assert.equal(
      resolveLogoVariant('christmas', new Date('2026-08-01T00:00:00Z')),
      'christmas',
    )

    process.env.NODE_ENV = 'development'
    assert.equal(
      resolveLogoVariant('auto', new Date('2026-12-15T00:00:00Z')),
      'development',
    )
  } finally {
    process.env.NODE_ENV = prevEnv
  }
})

test('favicon-christmas.svg is valid XML with scheme A Santa hat colors', () => {
  const svgPath = path.join(root, 'public/favicon-christmas.svg')
  const svg = fs.readFileSync(svgPath, 'utf8')
  assert.match(svg, /^<svg\b[^>]*viewBox="0 0 64 64"/)
  assert.match(svg, /<\/svg>\s*$/)
  assert.ok(svg.includes('#dc2626'))
  assert.ok(svg.includes('#fafafa'))
  assert.ok(!svg.includes('#b91c1c'))
})

test('SantaHat.tsx uses clean flat crimson without underside shadow wedge', () => {
  const santaHatSrc = fs.readFileSync(
    path.join(root, 'components/common/SantaHat.tsx'),
    'utf8',
  )
  assert.ok(santaHatSrc.includes('#dc2626'))
  assert.ok(!santaHatSrc.includes('#b91c1c'))
})

test('pages/about/index.tsx suppresses christmas navbar hat without breaking pride or dev', () => {
  const aboutSrc = fs.readFileSync(
    path.join(root, 'pages/about/index.tsx'),
    'utf8',
  )
  assert.ok(aboutSrc.includes("resolveLogoVariant('auto') === 'christmas'"))
  assert.ok(aboutSrc.includes("? 'default' : 'auto'"))
  assert.ok(aboutSrc.includes('logoVariant={navbarLogoVariant}'))
})

test('Logo.tsx wires christmas variant with overflow visible and SantaHat', () => {
  const logoSrc = fs.readFileSync(
    path.join(root, 'components/common/Logo.tsx'),
    'utf8',
  )
  assert.ok(logoSrc.includes("'christmas'"))
  assert.ok(logoSrc.includes("overflow: 'visible'"))
  assert.ok(logoSrc.includes('<SantaHat'))
})

test('HongMascotGreeting.tsx defines all 6 christmas motions without internal commas', () => {
  const mascotSrc = fs.readFileSync(
    path.join(root, 'components/about/HongMascotGreeting.tsx'),
    'utf8',
  )
  const match = mascotSrc.match(
    /const christmasCopyLibrary:[\s\S]*?=\s*(\{[\s\S]*?\n\s*\})/,
  )
  assert.ok(match, 'christmasCopyLibrary declaration should exist')

  const library = new Function(`return (${match[1]})`)()
  const expectedMotions = ['thinking', 'wink', 'wide', 'sleep', 'play', 'orbit']
  assert.deepEqual(Object.keys(library).sort(), expectedMotions.sort())

  for (const motion of expectedMotions) {
    assert.ok(
      Array.isArray(library[motion]) && library[motion].length >= 6,
      `motion ${motion} should have phrases`,
    )
    for (const entry of library[motion]) {
      assert.equal(typeof entry.en, 'string')
      assert.equal(typeof entry.cn, 'string')
      assert.ok(
        !entry.en.includes(','),
        `English Christmas phrase should not contain comma: ${entry.en}`,
      )
      assert.ok(
        !entry.cn.includes('，'),
        `Chinese Christmas phrase should not contain comma: ${entry.cn}`,
      )
    }
  }
})
