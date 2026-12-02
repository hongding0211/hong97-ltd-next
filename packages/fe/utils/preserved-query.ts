import type { UrlObject } from 'node:url'
import { normalizeCursorEasterEggValue } from '@utils/cursor-easter-egg'
import type { NextRouter } from 'next/router'

export const PRESERVED_QUERY_PARAM_ALLOWLIST: Record<
  string,
  (value: string) => string | null
> = {
  cursor: normalizeCursorEasterEggValue,
}

const EXCLUDED_APP_PATH_PREFIXES = ['/api', '/auth/callback'] as const

type RouterUrl = Parameters<NextRouter['push']>[0]
type RouterAs = Parameters<NextRouter['push']>[1]
type RouterOptions = Parameters<NextRouter['push']>[2]

export interface PatchableRouter {
  push: (
    url: RouterUrl,
    as?: RouterAs,
    options?: RouterOptions,
  ) => Promise<boolean>
  replace: (
    url: RouterUrl,
    as?: RouterAs,
    options?: RouterOptions,
  ) => Promise<boolean>
}

/**
 * Extracts only allowlisted, validated query parameters from a URL search string.
 */
export function extractPreservedQueryParams(
  search: string,
): Record<string, string> {
  const params = new URLSearchParams(search)
  const preserved: Record<string, string> = {}

  for (const [key, normalize] of Object.entries(
    PRESERVED_QUERY_PARAM_ALLOWLIST,
  )) {
    const rawValue = params.get(key)
    if (rawValue === null) {
      continue
    }
    const normalized = normalize(rawValue)
    if (normalized) {
      preserved[key] = normalized
    }
  }

  return preserved
}

function isExcludedAppPath(pathname: string): boolean {
  const normalized = pathname.replace(/^\/(?:cn|en)(?=\/|$)/, '') || '/'
  return EXCLUDED_APP_PATH_PREFIXES.some(
    (prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`),
  )
}

function splitRelativeUrl(url: string): {
  pathPart: string
  queryPart: string
  hashPart: string
} {
  const hashIndex = url.indexOf('#')
  const hashPart = hashIndex >= 0 ? url.slice(hashIndex) : ''
  const withoutHash = hashIndex >= 0 ? url.slice(0, hashIndex) : url

  const queryIndex = withoutHash.indexOf('?')
  const pathPart =
    queryIndex >= 0 ? withoutHash.slice(0, queryIndex) : withoutHash
  const queryPart = queryIndex >= 0 ? withoutHash.slice(queryIndex + 1) : ''

  return { pathPart, queryPart, hashPart }
}

function mergeSearchParamsString(
  queryPart: string,
  preserved: Record<string, string>,
): string {
  const params = new URLSearchParams(queryPart)
  for (const [key, value] of Object.entries(preserved)) {
    if (!params.has(key)) {
      params.set(key, value)
    }
  }
  return params.toString()
}

function isSameOriginUrlObject(
  target: UrlObject,
  currentOrigin?: string,
): boolean {
  if (target.protocol && !/^https?:?$/i.test(target.protocol)) {
    return false
  }

  if (target.host || target.hostname) {
    if (!currentOrigin) {
      return false
    }
    try {
      const originUrl = new URL(currentOrigin)
      if (
        target.protocol &&
        target.protocol.replace(/:$/, '').toLowerCase() !==
          originUrl.protocol.replace(/:$/, '').toLowerCase()
      ) {
        return false
      }
      if (target.host && target.host !== originUrl.host) {
        return false
      }
      if (
        !target.host &&
        target.hostname &&
        target.hostname !== originUrl.hostname
      ) {
        return false
      }
    } catch {
      return false
    }
  }

  return true
}

/**
 * Merges allowlisted query parameters into an in-app string or UrlObject route target.
 */
export function mergePreservedQueryIntoUrl<T extends string | UrlObject>(
  target: T,
  preserved: Record<string, string>,
  currentOrigin?: string,
): T {
  const entries = Object.entries(preserved)
  if (entries.length === 0) {
    return target
  }

  if (typeof target === 'string') {
    if (!target || target.startsWith('#') || target.startsWith('//')) {
      return target
    }

    const schemeMatch = target.match(/^([a-zA-Z][a-zA-Z\d+\-.]*):/)
    if (schemeMatch) {
      const scheme = schemeMatch[1].toLowerCase()
      if ((scheme !== 'http' && scheme !== 'https') || !currentOrigin) {
        return target
      }
      try {
        const parsed = new URL(target)
        if (
          parsed.origin !== currentOrigin ||
          isExcludedAppPath(parsed.pathname)
        ) {
          return target
        }
        for (const [key, value] of entries) {
          if (!parsed.searchParams.has(key)) {
            parsed.searchParams.set(key, value)
          }
        }
        return parsed.toString() as T
      } catch {
        return target
      }
    }

    const { pathPart, queryPart, hashPart } = splitRelativeUrl(target)
    if (isExcludedAppPath(pathPart)) {
      return target
    }
    const nextQuery = mergeSearchParamsString(queryPart, preserved)
    return (
      nextQuery
        ? `${pathPart}?${nextQuery}${hashPart}`
        : `${pathPart}${hashPart}`
    ) as T
  }

  if (!target || typeof target !== 'object') {
    return target
  }

  if (!isSameOriginUrlObject(target, currentOrigin)) {
    return target
  }

  if (!target.pathname && !target.query && !target.search && target.hash) {
    return target
  }

  const rawPathname = target.pathname ?? ''
  if (rawPathname.startsWith('#') || rawPathname.startsWith('//')) {
    return target
  }

  if (/^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(rawPathname)) {
    if (!currentOrigin) {
      return target
    }
    try {
      const parsed = new URL(rawPathname)
      if (
        (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
        parsed.origin !== currentOrigin ||
        isExcludedAppPath(parsed.pathname)
      ) {
        return target
      }
    } catch {
      return target
    }
  } else if (rawPathname) {
    const { pathPart } = splitRelativeUrl(rawPathname)
    if (isExcludedAppPath(pathPart)) {
      return target
    }
  }

  if (typeof target.search === 'string' && target.search.length > 0) {
    const nextSearch = mergeSearchParamsString(
      target.search.replace(/^\?/, ''),
      preserved,
    )
    return {
      ...target,
      search: nextSearch ? `?${nextSearch}` : '',
    } as T
  }

  if (typeof target.query === 'string') {
    return {
      ...target,
      query: mergeSearchParamsString(target.query, preserved),
    } as T
  }

  const inlineParams = new URLSearchParams(
    splitRelativeUrl(rawPathname).queryPart,
  )

  const nextQuery: Record<string, unknown> =
    target.query && typeof target.query === 'object' ? { ...target.query } : {}

  for (const [key, value] of entries) {
    if (
      (Object.prototype.hasOwnProperty.call(nextQuery, key) &&
        nextQuery[key] !== undefined) ||
      inlineParams.has(key)
    ) {
      continue
    }
    nextQuery[key] = value
  }

  return {
    ...target,
    query: nextQuery,
  } as T
}

/**
 * Patches Next's client router `push` and `replace` so allowlisted query params persist across client navigations.
 */
export function patchRouterForPreservedQuery(
  internalRouter: PatchableRouter,
  getCurrentSearch: () => string,
  getCurrentOrigin: () => string,
): () => void {
  const originalPush = internalRouter.push
  const originalReplace = internalRouter.replace

  function wrapNavigation<TMethod extends PatchableRouter['push']>(
    original: TMethod,
  ): TMethod {
    return function wrappedNavigate(
      this: PatchableRouter,
      url: RouterUrl,
      as?: RouterAs,
      options?: RouterOptions,
    ) {
      const preserved = extractPreservedQueryParams(getCurrentSearch())
      if (Object.keys(preserved).length === 0) {
        return original.call(this, url, as, options)
      }

      const origin = getCurrentOrigin()
      const nextUrl = mergePreservedQueryIntoUrl(url, preserved, origin)
      const nextAs =
        as === undefined
          ? undefined
          : mergePreservedQueryIntoUrl(as, preserved, origin)

      return original.call(this, nextUrl, nextAs, options)
    } as TMethod
  }

  internalRouter.push = wrapNavigation(originalPush)
  internalRouter.replace = wrapNavigation(originalReplace)

  return () => {
    internalRouter.push = originalPush
    internalRouter.replace = originalReplace
  }
}
