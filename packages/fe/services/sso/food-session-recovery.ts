const RECOVERY_KEY = 'mucaa_session_return_at'
const RECOVERY_COOLDOWN_MS = 60_000

export interface MucaaSessionReturnTarget {
  returnPath: string
  probePath: string
}

export function getMucaaSessionReturnTarget(
  redirect: string,
  origin: string,
): MucaaSessionReturnTarget | undefined {
  try {
    const url = new URL(redirect, origin)
    if (url.origin !== origin) {
      return undefined
    }

    const pathname = url.pathname
    if (pathname !== '/mucaa' && !pathname.startsWith('/mucaa/')) {
      return undefined
    }
    if (pathname.startsWith('/mucaa/api/')) {
      return undefined
    }

    url.searchParams.delete('token')
    url.searchParams.delete('password')

    let normalizedPath = pathname
    let probePath = '/mucaa/api/locate'

    if (pathname === '/mucaa') {
      normalizedPath = '/mucaa/'
    } else if (pathname === '/mucaa/food' || pathname === '/mucaa/food/') {
      normalizedPath = '/mucaa/food/'
      probePath = '/mucaa/food/api/health'
    } else if (pathname.startsWith('/mucaa/food/')) {
      probePath = '/mucaa/food/api/health'
    } else if (pathname === '/mucaa/hvac' || pathname === '/mucaa/hvac/') {
      normalizedPath = '/mucaa/hvac/'
      probePath = '/mucaa/hvac/'
    } else if (pathname.startsWith('/mucaa/hvac/')) {
      probePath = '/mucaa/hvac/'
    } else if (
      pathname === '/mucaa/grafana' ||
      pathname.startsWith('/mucaa/grafana/')
    ) {
      probePath = '/mucaa/grafana/'
    }

    return {
      returnPath: `${normalizedPath}${url.search}`,
      probePath,
    }
  } catch {
    return undefined
  }
}

export function getFoodSessionReturnPath(redirect: string, origin: string) {
  const target = getMucaaSessionReturnTarget(redirect, origin)
  if (!target) return undefined
  return target.probePath === '/mucaa/food/api/health'
    ? target.returnPath
    : undefined
}

// A restored SSO identity should not leave MUCAA routes on the login form.
// Verify the gateway in a same-origin request before returning, and bound
// retries in case a browser still fails to retain/send session cookies.
export async function recoverMucaaSession({
  redirect,
  origin,
  fetch,
  storage,
  replace,
  signal,
  now = Date.now(),
}: {
  redirect: string
  origin: string
  fetch: typeof window.fetch
  storage: Pick<Storage, 'getItem' | 'setItem'>
  replace: (path: string) => void
  signal: AbortSignal
  now?: number
}) {
  const target = getMucaaSessionReturnTarget(redirect, origin)
  if (!target || signal.aborted) return false
  try {
    const previous = Number(storage.getItem(RECOVERY_KEY))
    if (previous && now - previous < RECOVERY_COOLDOWN_MS) return false
    const response = await fetch(target.probePath, {
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
      signal,
    })
    if (signal.aborted || ![200, 403].includes(response.status)) return false
    storage.setItem(RECOVERY_KEY, String(now))
    replace(target.returnPath)
    return true
  } catch {
    return false
  }
}

export const recoverFoodSession = recoverMucaaSession
