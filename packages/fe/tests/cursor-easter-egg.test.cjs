const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createRequire } = require('node:module')
const test = require('node:test')

const root = path.resolve(__dirname, '..')
const req = createRequire(path.join(root, 'package.json'))
const ts = req('typescript')

function makeLoader() {
  const cache = new Map()
  function load(relativePath) {
    const filename = path.join(root, relativePath)
    if (cache.has(filename)) return cache.get(filename).exports
    const module = { exports: {} }
    cache.set(filename, module)
    const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2020,
        esModuleInterop: true,
      },
    }).outputText
    const localRequire = (name) => {
      if (name.startsWith('@utils/')) {
        return load(`utils/${name.slice(7)}.ts`)
      }
      if (name.startsWith('.')) {
        const resolved = path.resolve(path.dirname(filename), name)
        const withExt = resolved.endsWith('.ts') ? resolved : `${resolved}.ts`
        if (fs.existsSync(withExt)) {
          return load(path.relative(root, withExt))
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
  return load
}

const loadTsModule = makeLoader()

const {
  getCursorPreloadUrls,
  normalizeCursorEasterEggValue,
  resolveCursorEasterEggTheme,
} = loadTsModule('utils/cursor-easter-egg.ts')

const {
  PRESERVED_QUERY_PARAM_ALLOWLIST,
  extractPreservedQueryParams,
  mergePreservedQueryIntoUrl,
  patchRouterForPreservedQuery,
} = loadTsModule('utils/preserved-query.ts')

test('activates naiwa cursor theme only when ?cursor=naiwa is present', () => {
  assert.equal(normalizeCursorEasterEggValue(' NAIWA '), 'naiwa')
  assert.equal(normalizeCursorEasterEggValue('other'), null)
  for (const search of [
    '?cursor=naiwa',
    '?cursor=NAIWA',
    '?foo=bar&cursor=naiwa',
  ]) {
    assert.equal(resolveCursorEasterEggTheme(search), 'naiwa')
  }
})

test('returns null when ?cursor=naiwa is absent or set to another value', () => {
  for (const search of [
    '',
    '?page=2',
    '?naiwa',
    '?naiwa=1',
    '?cursor=other',
    '?cursor=',
  ]) {
    assert.equal(resolveCursorEasterEggTheme(search), null)
  }
})

test('returns DPR-matched preload URLs for all three enlarged cursor states', () => {
  assert.deepEqual(getCursorPreloadUrls('naiwa', 2), [
    '/cursors/naiwa/normal-128.png',
    '/cursors/naiwa/link-128.png',
    '/cursors/naiwa/text-128.png',
  ])
  assert.deepEqual(getCursorPreloadUrls('naiwa', 1), [
    '/cursors/naiwa/normal-64.png',
    '/cursors/naiwa/link-64.png',
    '/cursors/naiwa/text-64.png',
  ])
})

test('all 6 enlarged cursor PNG assets exist and are non-empty', () => {
  const expectedFiles = [
    'normal-64.png',
    'normal-128.png',
    'link-64.png',
    'link-128.png',
    'text-64.png',
    'text-128.png',
  ]
  for (const file of expectedFiles) {
    const filePath = path.join(root, 'public', 'cursors', 'naiwa', file)
    assert.ok(fs.existsSync(filePath), `Missing cursor asset: ${filePath}`)
    assert.ok(fs.statSync(filePath).size > 0, `Empty cursor asset: ${filePath}`)
  }
})

test('extractPreservedQueryParams strictly enforces allowlist and valid values', () => {
  assert.deepEqual(Object.keys(PRESERVED_QUERY_PARAM_ALLOWLIST), ['cursor'])
  assert.deepEqual(
    extractPreservedQueryParams(
      '?cursor=NAIWA&page=2&key=foo&redirect=%2Fabout&naiwa=1',
    ),
    { cursor: 'naiwa' },
  )
  assert.deepEqual(
    extractPreservedQueryParams('?cursor=invalid&page=2&naiwa=1'),
    {},
  )
  assert.deepEqual(extractPreservedQueryParams(''), {})
})

test('mergePreservedQueryIntoUrl merges into relative and same-origin URLs without breaking existing params or hashes', () => {
  const preserved = { cursor: 'naiwa' }
  const origin = 'http://192.168.31.18:3100'

  assert.equal(
    mergePreservedQueryIntoUrl('/blog', preserved, origin),
    '/blog?cursor=naiwa',
  )
  assert.equal(
    mergePreservedQueryIntoUrl('/', preserved, origin),
    '/?cursor=naiwa',
  )
  assert.equal(
    mergePreservedQueryIntoUrl('/blog/id/[id]', preserved, origin),
    '/blog/id/[id]?cursor=naiwa',
  )
  assert.equal(
    mergePreservedQueryIntoUrl(
      '/blog/markdowns/2024-summary?key=2024-summary#top',
      preserved,
      origin,
    ),
    '/blog/markdowns/2024-summary?key=2024-summary&cursor=naiwa#top',
  )
  assert.equal(
    mergePreservedQueryIntoUrl('/blog?cursor=naiwa&page=2', preserved, origin),
    '/blog?cursor=naiwa&page=2',
  )
  assert.equal(
    mergePreservedQueryIntoUrl(
      'http://192.168.31.18:3100/blog?page=1#list',
      preserved,
      origin,
    ),
    'http://192.168.31.18:3100/blog?page=1&cursor=naiwa#list',
  )
})

test('mergePreservedQueryIntoUrl leaves hashes, external links, non-http schemes, and excluded routes untouched', () => {
  const preserved = { cursor: 'naiwa' }
  const origin = 'http://192.168.31.18:3100'

  for (const target of [
    '#section-1',
    'https://github.com/hongding0211',
    '//evil.com/path',
    'mailto:keith.dh@hotmail.com',
    '/api/auth/github',
    '/auth/callback?code=123',
    '/cn/auth/callback',
  ]) {
    assert.equal(mergePreservedQueryIntoUrl(target, preserved, origin), target)
  }
})

test('mergePreservedQueryIntoUrl handles UrlObject inputs without mutating them', () => {
  const preserved = { cursor: 'naiwa' }
  const origin = 'http://192.168.31.18:3100'

  const originalObject = {
    pathname: '/blog/id/[id]',
    query: { id: 'abc' },
  }
  const mergedObject = mergePreservedQueryIntoUrl(
    originalObject,
    preserved,
    origin,
  )
  assert.deepEqual(originalObject, {
    pathname: '/blog/id/[id]',
    query: { id: 'abc' },
  })
  assert.deepEqual(mergedObject, {
    pathname: '/blog/id/[id]',
    query: { id: 'abc', cursor: 'naiwa' },
  })

  assert.deepEqual(
    mergePreservedQueryIntoUrl(
      { pathname: '/trash', query: 'tab=recent' },
      preserved,
      origin,
    ),
    { pathname: '/trash', query: 'tab=recent&cursor=naiwa' },
  )

  assert.deepEqual(
    mergePreservedQueryIntoUrl(
      { pathname: '/blog', search: '?page=2' },
      preserved,
      origin,
    ),
    { pathname: '/blog', search: '?page=2&cursor=naiwa' },
  )

  assert.deepEqual(
    mergePreservedQueryIntoUrl({ pathname: '/about' }, preserved, origin),
    { pathname: '/about', query: { cursor: 'naiwa' } },
  )

  const externalObj = {
    protocol: 'https:',
    host: 'github.com',
    pathname: '/hongding0211',
  }
  assert.deepEqual(
    mergePreservedQueryIntoUrl(externalObj, preserved, origin),
    externalObj,
  )
})

test('patchRouterForPreservedQuery wraps push and replace cleanly and restores them on cleanup', async () => {
  const calls = []
  let currentSearch = '?cursor=naiwa&page=2'

  const originalPush = async (url, as, options) => {
    calls.push({ method: 'push', url, as, options })
    return true
  }
  const originalReplace = async (url, as, options) => {
    calls.push({ method: 'replace', url, as, options })
    return true
  }

  const mockRouter = { push: originalPush, replace: originalReplace }
  const restore = patchRouterForPreservedQuery(
    mockRouter,
    () => currentSearch,
    () => 'http://192.168.31.18:3100',
  )

  await mockRouter.push('/blog', '/blog', { scroll: true })
  await mockRouter.replace(
    { pathname: '/blog/id/[id]', query: { id: '42' } },
    '/blog/id/42',
    { locale: 'cn' },
  )

  currentSearch = '?page=2'
  await mockRouter.push('/trash')

  assert.deepEqual(calls, [
    {
      method: 'push',
      url: '/blog?cursor=naiwa',
      as: '/blog?cursor=naiwa',
      options: { scroll: true },
    },
    {
      method: 'replace',
      url: { pathname: '/blog/id/[id]', query: { id: '42', cursor: 'naiwa' } },
      as: '/blog/id/42?cursor=naiwa',
      options: { locale: 'cn' },
    },
    {
      method: 'push',
      url: '/trash',
      as: undefined,
      options: undefined,
    },
  ])

  restore()
  assert.equal(mockRouter.push, originalPush)
  assert.equal(mockRouter.replace, originalReplace)
})
