import type { NextRouter } from 'next/router'
import { useEffect } from 'react'
import {
  createWebAnalyticsTracker,
  setActiveWebAnalyticsTracker,
  shouldEnableWebAnalytics,
} from '../utils/analytics'

export function useWebAnalytics(router: NextRouter) {
  useEffect(() => {
    if (!shouldEnableWebAnalytics()) {
      return
    }

    const tracker = createWebAnalyticsTracker()
    setActiveWebAnalyticsTracker(tracker)
    tracker.trackPageView(router.asPath, router.locale)

    const handleRouteChange = (url: string) => {
      tracker.trackPageView(url, router.locale)
    }

    router.events.on('routeChangeComplete', handleRouteChange)

    return () => {
      router.events.off('routeChangeComplete', handleRouteChange)
      setActiveWebAnalyticsTracker(null)
      tracker.destroy()
    }
    // Mount once for the app lifetime; locale/path updates flow through router events.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router])
}
