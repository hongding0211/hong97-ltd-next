import {
  type CursorEasterEggTheme,
  getCursorPreloadUrls,
  resolveCursorEasterEggTheme,
} from '@utils/cursor-easter-egg'
import type { NextRouter } from 'next/router'
import { useEffect, useRef } from 'react'

/**
 * Syncs URL-triggered custom cursor state (`?cursor=naiwa`) with `html[data-cursor-theme]`.
 */
export function useCursorEasterEgg(router: NextRouter) {
  const preloadedThemesRef = useRef(new Set<CursorEasterEggTheme>())

  useEffect(() => {
    const queryIndex = router.asPath.indexOf('?')
    const routeSearch =
      queryIndex >= 0 ? router.asPath.slice(queryIndex).split('#')[0] : ''
    const search = router.isReady ? routeSearch : window.location.search

    const theme = resolveCursorEasterEggTheme(search)

    if (theme) {
      document.documentElement.dataset.cursorTheme = theme
      if (!preloadedThemesRef.current.has(theme)) {
        preloadedThemesRef.current.add(theme)
        for (const url of getCursorPreloadUrls(
          theme,
          window.devicePixelRatio || 1,
        )) {
          const image = new window.Image()
          image.decoding = 'async'
          image.src = url
        }
      }
    } else {
      document.documentElement.removeAttribute('data-cursor-theme')
    }
  }, [router.asPath, router.isReady])
}
