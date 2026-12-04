const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createRequire } = require('node:module')
const test = require('node:test')

const root = path.resolve(__dirname, '..')
const req = createRequire(path.join(root, 'package.json'))
const ts = req('typescript')

function loadTs(relativePath) {
  const filename = path.join(root, relativePath)
  const module = { exports: {} }
  const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText
  new Function('require', 'module', 'exports', code)(
    req,
    module,
    module.exports,
  )
  return module.exports
}

const { createWebAnalyticsTracker, normalizeTrackedPath, parseTrackProps } =
  loadTs('utils/analytics.ts')

test('normalizeTrackedPath strips locale prefix, query string, hash, and trailing slash', () => {
  assert.equal(normalizeTrackedPath('/cn/blog/hello/?ref=1#sec'), '/blog/hello')
  assert.equal(normalizeTrackedPath('/en/projects/'), '/projects')
  assert.equal(normalizeTrackedPath('/cn'), '/')
  assert.equal(normalizeTrackedPath('/'), '/')
})

test('parseTrackProps parses valid JSON objects and ignores invalid values', () => {
  assert.deepEqual(parseTrackProps('{"key":"abc","pinned":true}'), {
    key: 'abc',
    pinned: true,
  })
  assert.equal(parseTrackProps('[1,2,3]'), undefined)
  assert.equal(parseTrackProps('not-json'), undefined)
  assert.equal(parseTrackProps(null), undefined)
})

test('tracker batches PV and click events and degrades gracefully without IntersectionObserver', () => {
  const sent = []
  const tracker = createWebAnalyticsTracker({
    flushThreshold: 2,
    flushIntervalMs: 60000,
    sendFn: (url, payload, useBeacon) => {
      sent.push({ url, payload, useBeacon })
    },
  })

  // First PV stays queued (threshold = 2).
  tracker.trackPageView('/cn/blog?page=1', 'cn')
  // Duplicate PV on same route/locale is deduplicated.
  tracker.trackPageView('/cn/blog?page=2', 'cn')
  assert.equal(sent.length, 0)

  // Second event hits threshold and flushes batch of 2.
  tracker.trackEvent('click', 'nav_blog', { from: 'header' })
  assert.equal(sent.length, 1)
  assert.equal(sent[0].url, '/api/e')
  assert.equal(sent[0].useBeacon, false)
  assert.equal(sent[0].payload.locale, 'cn')
  assert.equal(sent[0].payload.events.length, 2)
  assert.equal(sent[0].payload.events[0].t, 'pv')
  assert.equal(sent[0].payload.events[0].path, '/blog')
  assert.equal(sent[0].payload.events[1].t, 'click')
  assert.equal(sent[0].payload.events[1].target, 'nav_blog')
  assert.deepEqual(sent[0].payload.events[1].props, { from: 'header' })

  // Unflushed event is flushed with beacon on destroy.
  tracker.trackEvent('imp', 'blog_list_item', { key: 'post-1' })
  assert.equal(sent.length, 1)
  tracker.destroy()
  assert.equal(sent.length, 2)
  assert.equal(sent[1].useBeacon, true)
  assert.equal(sent[1].payload.events[0].t, 'imp')
  assert.equal(sent[1].payload.events[0].target, 'blog_list_item')
})
