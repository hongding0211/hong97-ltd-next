import {
  type PatchableRouter,
  patchRouterForPreservedQuery,
} from '@utils/preserved-query'
import SingletonRouter from 'next/router'
import { useEffect } from 'react'

/**
 * Preserves allowlisted URL query parameters across client-side `Link` and `router.push/replace` navigations.
 */
export function usePreservedQueryNavigation() {
  useEffect(() => {
    let cancelled = false
    let restore: (() => void) | undefined

    SingletonRouter.ready(() => {
      if (cancelled || !SingletonRouter.router) {
        return
      }
      restore = patchRouterForPreservedQuery(
        SingletonRouter.router as unknown as PatchableRouter,
        () => window.location.search,
        () => window.location.origin,
      )
    })

    return () => {
      cancelled = true
      restore?.()
    }
  }, [])
}
