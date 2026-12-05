import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const sourcePath = path.resolve(__dirname, '../services/sso/native-callback.ts')

function loadNativeCallbackModule() {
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

const {
  parseNativeAppRedirect,
  extractAuthTokensFromUrl,
  buildNativeAppCallbackUrl,
  buildSsoLoginRedirectUrl,
} = loadNativeCallbackModule()

test('allowlists only mucaa://auth/callback without extra query or hash', () => {
  assert.equal(
    parseNativeAppRedirect('mucaa://auth/callback'),
    'mucaa://auth/callback',
  )
  assert.equal(
    parseNativeAppRedirect('  mucaa://auth/callback '),
    'mucaa://auth/callback',
  )
  assert.equal(parseNativeAppRedirect('mucaa://auth/callback?evil=1'), '')
  assert.equal(parseNativeAppRedirect('https://evil.example/callback'), '')
  assert.equal(parseNativeAppRedirect('javascript:alert(1)'), '')
})

test('extracts accessToken and refreshToken from hash or query', () => {
  assert.deepEqual(
    extractAuthTokensFromUrl(
      'https://hong97.ltd/auth/callback?app_redirect=mucaa%3A%2F%2Fauth%2Fcallback#accessToken=abc&refreshToken=xyz',
    ),
    { accessToken: 'abc', refreshToken: 'xyz' },
  )
  assert.deepEqual(
    extractAuthTokensFromUrl(
      'https://hong97.ltd/auth/callback?token=legacy-tok',
    ),
    { accessToken: 'legacy-tok' },
  )
  assert.deepEqual(
    extractAuthTokensFromUrl('https://hong97.ltd/auth/callback#raw%2Dtok'),
    { accessToken: 'raw-tok' },
  )
  assert.equal(
    extractAuthTokensFromUrl('https://hong97.ltd/auth/callback'),
    null,
  )
})

test('builds native callback url and sso login redirect with tried_login=1', () => {
  assert.equal(
    buildNativeAppCallbackUrl('mucaa://auth/callback', {
      accessToken: 'a1',
      refreshToken: 'r2',
    }),
    'mucaa://auth/callback#accessToken=a1&refreshToken=r2',
  )

  const loginUrl = new URL(
    buildSsoLoginRedirectUrl('https://hong97.ltd', 'mucaa://auth/callback'),
  )
  assert.equal(loginUrl.pathname, '/sso/login')
  const innerRedirect = new URL(loginUrl.searchParams.get('redirect'))
  assert.equal(innerRedirect.origin, 'https://hong97.ltd')
  assert.equal(innerRedirect.pathname, '/auth/callback')
  assert.equal(
    innerRedirect.searchParams.get('app_redirect'),
    'mucaa://auth/callback',
  )
  assert.equal(innerRedirect.searchParams.get('tried_login'), '1')
})
