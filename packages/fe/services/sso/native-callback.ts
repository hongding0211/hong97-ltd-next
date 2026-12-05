export const ALLOWED_NATIVE_APP_REDIRECTS = new Set(['mucaa://auth/callback'])

export type NativeAuthTokens = {
  accessToken: string
  refreshToken?: string
}

export function parseNativeAppRedirect(raw: string | null | undefined): string {
  if (!raw) {
    return ''
  }

  try {
    const parsed = new URL(raw.trim())
    const normalized = `${parsed.protocol}//${parsed.host}${parsed.pathname}`
    if (
      ALLOWED_NATIVE_APP_REDIRECTS.has(normalized) &&
      !parsed.search &&
      !parsed.hash
    ) {
      return normalized
    }
    return ''
  } catch {
    return ''
  }
}

function getTokensFromParams(source: string): NativeAuthTokens | null {
  if (!source) {
    return null
  }

  const params = new URLSearchParams(source)
  const accessToken = params.get('accessToken') || params.get('token') || ''
  if (!accessToken) {
    return null
  }

  const refreshToken = params.get('refreshToken') || undefined
  return refreshToken ? { accessToken, refreshToken } : { accessToken }
}

export function extractAuthTokensFromUrl(
  href: string,
): NativeAuthTokens | null {
  try {
    const parsed = new URL(href)
    const rawHash = parsed.hash.replace(/^#/, '')
    const rawSearch = parsed.search.replace(/^\?/, '')

    const fromHash = getTokensFromParams(rawHash)
    if (fromHash) {
      return fromHash
    }

    const fromSearch = getTokensFromParams(rawSearch)
    if (fromSearch) {
      return fromSearch
    }

    if (rawHash && !rawHash.includes('=')) {
      return { accessToken: decodeURIComponent(rawHash) }
    }

    return null
  } catch {
    return null
  }
}

export function buildNativeAppCallbackUrl(
  appRedirect: string,
  tokens: NativeAuthTokens,
): string {
  const safeRedirect = parseNativeAppRedirect(appRedirect)
  if (!safeRedirect) {
    throw new Error('Disallowed native app redirect target')
  }

  const params = new URLSearchParams({ accessToken: tokens.accessToken })
  if (tokens.refreshToken) {
    params.set('refreshToken', tokens.refreshToken)
  }

  const callbackUrl = new URL(safeRedirect)
  callbackUrl.hash = params.toString()
  return callbackUrl.toString()
}

export function buildSsoLoginRedirectUrl(
  origin: string,
  appRedirect: string,
): string {
  const safeRedirect = parseNativeAppRedirect(appRedirect)
  if (!safeRedirect) {
    throw new Error('Disallowed native app redirect target')
  }

  const callbackUrl = new URL('/auth/callback', origin)
  callbackUrl.searchParams.set('app_redirect', safeRedirect)
  callbackUrl.searchParams.set('tried_login', '1')

  const loginUrl = new URL('/sso/login', origin)
  loginUrl.searchParams.set('redirect', callbackUrl.toString())
  return loginUrl.toString()
}
