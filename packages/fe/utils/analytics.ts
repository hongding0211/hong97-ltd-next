export type WebAnalyticsEventType = 'pv' | 'click' | 'imp'

export interface QueuedAnalyticsEvent {
  id: string
  t: WebAnalyticsEventType
  ts: number
  path: string
  target?: string
  props?: Record<string, unknown>
}

export interface AnalyticsBatchPayload {
  vid?: string
  sid?: string
  locale?: string
  referrer?: string
  events: QueuedAnalyticsEvent[]
}

const COLLECT_ENDPOINT = '/api/e'
const VID_STORAGE_KEY = 'h97_vid'
const SID_STORAGE_KEY = 'h97_sid'
const SID_TS_STORAGE_KEY = 'h97_sid_ts'
const IGNORE_STORAGE_KEY = 'h97_analytics_ignore'
const DEBUG_STORAGE_KEY = 'h97_analytics_debug'

const SESSION_IDLE_MS = 30 * 60 * 1000
const FLUSH_INTERVAL_MS = 8000
const FLUSH_THRESHOLD = 15
const MAX_BATCH_SIZE = 50
const MAX_QUEUE_SIZE = 100
const IMPRESSION_THRESHOLD = 0.5
const IMPRESSION_DWELL_MS = 300
const MUTATION_SCAN_DELAY_MS = 120

export function normalizeTrackedPath(rawPath: string): string {
  const trimmed = (rawPath || '').trim()
  if (!trimmed) {
    return '/'
  }
  const withoutQuery = trimmed.split(/[?#]/, 1)[0] || '/'
  let normalized = withoutQuery.startsWith('/')
    ? withoutQuery
    : `/${withoutQuery}`
  // Strip Next.js i18n locale prefix so cn/en pages share the same canonical path.
  normalized = normalized.replace(/^\/(cn|en)(?=\/|$)/, '') || '/'
  if (normalized.length > 1) {
    normalized = normalized.replace(/\/+$/, '') || '/'
  }
  return normalized.slice(0, 256)
}

export function parseTrackProps(
  raw: string | null | undefined,
): Record<string, unknown> | undefined {
  if (!raw?.trim()) {
    return undefined
  }
  try {
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
  } catch {
    // Malformed data-track-props must never disrupt page interactions.
  }
  return undefined
}

export function shouldEnableWebAnalytics(): boolean {
  if (typeof window === 'undefined') {
    return false
  }
  try {
    if (window.localStorage?.getItem(IGNORE_STORAGE_KEY) === '1') {
      return false
    }
    if (window.localStorage?.getItem(DEBUG_STORAGE_KEY) === '1') {
      return true
    }
  } catch {
    // Ignore storage access errors in restricted/private browsers.
  }
  if (process.env.NEXT_PUBLIC_ANALYTICS_ENABLED === 'false') {
    return false
  }
  if (process.env.NEXT_PUBLIC_ANALYTICS_ENABLED === 'true') {
    return true
  }
  return process.env.NODE_ENV === 'production'
}

function generateId(prefix: string): string {
  try {
    if (
      typeof crypto !== 'undefined' &&
      typeof crypto.randomUUID === 'function'
    ) {
      return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`
    }
  } catch {
    // Fall back to Math.random below.
  }
  const rand = Math.random().toString(36).slice(2, 12)
  return `${prefix}_${Date.now().toString(36)}${rand}`
}

function getOrCreateVisitorId(fallbackRef: { vid: string }): string {
  try {
    const existing = window.localStorage?.getItem(VID_STORAGE_KEY)
    if (existing && existing.length <= 64) {
      return existing
    }
    const created = generateId('v')
    window.localStorage?.setItem(VID_STORAGE_KEY, created)
    return created
  } catch {
    if (!fallbackRef.vid) {
      fallbackRef.vid = generateId('v')
    }
    return fallbackRef.vid
  }
}

function getOrCreateSessionId(
  fallbackRef: { sid: string; sidTs: number },
  nowMs: number,
): string {
  try {
    const existing = window.sessionStorage?.getItem(SID_STORAGE_KEY)
    const lastTs = Number(
      window.sessionStorage?.getItem(SID_TS_STORAGE_KEY) || '0',
    )
    if (
      existing &&
      existing.length <= 64 &&
      Number.isFinite(lastTs) &&
      nowMs - lastTs < SESSION_IDLE_MS
    ) {
      window.sessionStorage?.setItem(SID_TS_STORAGE_KEY, String(nowMs))
      return existing
    }
    const created = generateId('s')
    window.sessionStorage?.setItem(SID_STORAGE_KEY, created)
    window.sessionStorage?.setItem(SID_TS_STORAGE_KEY, String(nowMs))
    return created
  } catch {
    if (!fallbackRef.sid || nowMs - fallbackRef.sidTs >= SESSION_IDLE_MS) {
      fallbackRef.sid = generateId('s')
    }
    fallbackRef.sidTs = nowMs
    return fallbackRef.sid
  }
}

export interface WebAnalyticsTracker {
  trackPageView: (asPath: string, locale?: string) => void
  trackEvent: (
    type: WebAnalyticsEventType,
    target: string,
    props?: Record<string, unknown>,
  ) => void
  flush: (useBeacon?: boolean) => void
  destroy: () => void
}

export interface CreateTrackerOptions {
  endpoint?: string
  flushIntervalMs?: number
  flushThreshold?: number
  impressionDwellMs?: number
  sendFn?: (
    url: string,
    payload: AnalyticsBatchPayload,
    useBeacon: boolean,
  ) => void
}

export function createWebAnalyticsTracker(
  options: CreateTrackerOptions = {},
): WebAnalyticsTracker {
  const endpoint = options.endpoint || COLLECT_ENDPOINT
  const flushIntervalMs = options.flushIntervalMs ?? FLUSH_INTERVAL_MS
  const flushThreshold = options.flushThreshold ?? FLUSH_THRESHOLD
  const impressionDwellMs = options.impressionDwellMs ?? IMPRESSION_DWELL_MS

  const queue: QueuedAnalyticsEvent[] = []
  const fallbackIds = { vid: '', sid: '', sidTs: 0 }

  let flushTimer: ReturnType<typeof setTimeout> | undefined
  let currentPath =
    typeof window !== 'undefined'
      ? normalizeTrackedPath(window.location.pathname)
      : '/'
  let currentLocale = ''
  let lastTrackedRouteKey = ''
  let initialReferrerSent = false
  let destroyed = false

  // Impression state (gracefully absent when IntersectionObserver is unsupported).
  let seenElements = new WeakSet<Element>()
  let observedElements = new WeakSet<Element>()
  const dwellTimers = new Map<Element, ReturnType<typeof setTimeout>>()
  let intersectionObserver: IntersectionObserver | null = null
  let mutationObserver: MutationObserver | null = null
  const pendingScanNodes = new Set<Element>()
  let scanScheduled = false
  let scanTimer: ReturnType<typeof setTimeout> | undefined

  const defaultSend = (
    url: string,
    payload: AnalyticsBatchPayload,
    useBeacon: boolean,
  ) => {
    try {
      const body = JSON.stringify(payload)
      if (
        useBeacon &&
        typeof navigator !== 'undefined' &&
        typeof navigator.sendBeacon === 'function'
      ) {
        const blob = new Blob([body], { type: 'application/json' })
        if (navigator.sendBeacon(url, blob)) {
          return
        }
      }
      if (typeof fetch === 'function') {
        void fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body,
          keepalive: true,
          credentials: 'same-origin',
        }).catch(() => undefined)
      }
    } catch {
      // Never throw from analytics transport.
    }
  }

  const sendFn = options.sendFn ?? defaultSend

  const scheduleFlush = () => {
    if (destroyed || flushTimer || queue.length === 0) {
      return
    }
    flushTimer = setTimeout(() => {
      flushTimer = undefined
      flush(false)
    }, flushIntervalMs)
  }

  const enqueue = (event: Omit<QueuedAnalyticsEvent, 'id' | 'ts'>) => {
    if (destroyed) {
      return
    }
    queue.push({
      id: generateId('e'),
      ts: Date.now(),
      ...event,
    })
    if (queue.length > MAX_QUEUE_SIZE) {
      queue.splice(0, queue.length - MAX_QUEUE_SIZE)
    }
    if (queue.length >= flushThreshold) {
      flush(false)
    } else {
      scheduleFlush()
    }
  }

  const flush = (useBeacon = false) => {
    if (flushTimer) {
      clearTimeout(flushTimer)
      flushTimer = undefined
    }
    if (queue.length === 0) {
      return
    }
    const batch = queue.splice(0, MAX_BATCH_SIZE)
    const nowMs = Date.now()
    const payload: AnalyticsBatchPayload = {
      vid:
        typeof window !== 'undefined'
          ? getOrCreateVisitorId(fallbackIds)
          : undefined,
      sid:
        typeof window !== 'undefined'
          ? getOrCreateSessionId(fallbackIds, nowMs)
          : undefined,
      locale: currentLocale || undefined,
      events: batch,
    }
    if (
      !initialReferrerSent &&
      typeof document !== 'undefined' &&
      document.referrer
    ) {
      payload.referrer = document.referrer.slice(0, 512)
      initialReferrerSent = true
    }
    sendFn(endpoint, payload, useBeacon)
    if (queue.length > 0 && !destroyed) {
      scheduleFlush()
    }
  }

  const clearDwellTimers = () => {
    dwellTimers.forEach((timer) => {
      clearTimeout(timer)
    })
    dwellTimers.clear()
  }

  const observeElement = (el: Element) => {
    if (
      !intersectionObserver ||
      seenElements.has(el) ||
      observedElements.has(el)
    ) {
      return
    }
    const target = el.getAttribute('data-track-imp')?.trim()
    if (!target) {
      return
    }
    observedElements.add(el)
    try {
      intersectionObserver.observe(el)
    } catch {
      // Ignore observer errors on detached/invalid nodes.
    }
  }

  const scanRootForImpressions = (root: ParentNode) => {
    if (!intersectionObserver) {
      return
    }
    try {
      if (root instanceof Element && root.hasAttribute('data-track-imp')) {
        observeElement(root)
      }
      const nodes = root.querySelectorAll('[data-track-imp]')
      for (let i = 0; i < nodes.length; i++) {
        observeElement(nodes[i])
      }
    } catch {
      // Ignore DOM scan failures.
    }
  }

  const flushPendingScan = () => {
    scanScheduled = false
    scanTimer = undefined
    if (destroyed || !intersectionObserver) {
      pendingScanNodes.clear()
      return
    }
    const nodes = Array.from(pendingScanNodes)
    pendingScanNodes.clear()
    for (const node of nodes) {
      if (node.isConnected) {
        scanRootForImpressions(node)
      }
    }
  }

  const schedulePendingScan = () => {
    if (scanScheduled || destroyed) {
      return
    }
    scanScheduled = true
    if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
      ;(
        window as Window & {
          requestIdleCallback: (
            cb: () => void,
            opts?: { timeout: number },
          ) => number
        }
      ).requestIdleCallback(flushPendingScan, { timeout: 500 })
      return
    }
    scanTimer = setTimeout(flushPendingScan, MUTATION_SCAN_DELAY_MS)
  }

  const initObservers = () => {
    if (
      typeof window === 'undefined' ||
      typeof document === 'undefined' ||
      typeof window.IntersectionObserver !== 'function'
    ) {
      return
    }

    try {
      intersectionObserver = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            const el = entry.target
            if (seenElements.has(el)) {
              intersectionObserver?.unobserve(el)
              continue
            }
            if (
              entry.isIntersecting &&
              entry.intersectionRatio >= IMPRESSION_THRESHOLD
            ) {
              if (dwellTimers.has(el)) {
                continue
              }
              const timer = setTimeout(() => {
                dwellTimers.delete(el)
                if (destroyed || seenElements.has(el) || !el.isConnected) {
                  return
                }
                const target = el.getAttribute('data-track-imp')?.trim()
                if (!target) {
                  return
                }
                seenElements.add(el)
                intersectionObserver?.unobserve(el)
                const props = parseTrackProps(
                  el.getAttribute('data-track-props'),
                )
                enqueue({
                  t: 'imp',
                  path: currentPath,
                  target: target.slice(0, 128),
                  ...(props ? { props } : {}),
                })
              }, impressionDwellMs)
              dwellTimers.set(el, timer)
            } else {
              const existing = dwellTimers.get(el)
              if (existing) {
                clearTimeout(existing)
                dwellTimers.delete(el)
              }
            }
          }
        },
        { threshold: IMPRESSION_THRESHOLD },
      )

      scanRootForImpressions(document)

      if (typeof window.MutationObserver === 'function' && document.body) {
        mutationObserver = new MutationObserver((mutations) => {
          for (const mutation of mutations) {
            for (let i = 0; i < mutation.addedNodes.length; i++) {
              const node = mutation.addedNodes[i]
              if (node instanceof Element) {
                pendingScanNodes.add(node)
              }
            }
          }
          if (pendingScanNodes.size > 0) {
            schedulePendingScan()
          }
        })
        mutationObserver.observe(document.body, {
          childList: true,
          subtree: true,
        })
      }
    } catch {
      // Strictly skip impression tracking if observers fail to initialize.
      intersectionObserver = null
      mutationObserver = null
    }
  }

  const handleClick = (event: MouseEvent) => {
    try {
      const targetNode = event.target
      if (!(targetNode instanceof Element)) {
        return
      }
      const trackedEl = targetNode.closest('[data-track-click]')
      if (!trackedEl) {
        return
      }
      const target = trackedEl.getAttribute('data-track-click')?.trim()
      if (!target) {
        return
      }
      const props = parseTrackProps(trackedEl.getAttribute('data-track-props'))
      enqueue({
        t: 'click',
        path: currentPath,
        target: target.slice(0, 128),
        ...(props ? { props } : {}),
      })
    } catch {
      // Never block user clicks.
    }
  }

  const handleVisibilityChange = () => {
    if (
      typeof document !== 'undefined' &&
      document.visibilityState === 'hidden'
    ) {
      flush(true)
    }
  }

  const handlePageHide = () => {
    flush(true)
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('click', handleClick, {
      capture: true,
      passive: true,
    })
    document.addEventListener('visibilitychange', handleVisibilityChange)
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', handlePageHide)
  }
  initObservers()

  return {
    trackPageView(asPath: string, locale?: string) {
      if (destroyed) {
        return
      }
      const nextPath = normalizeTrackedPath(asPath)
      const nextLocale = (locale || '').trim().toLowerCase()
      const routeKey = `${nextLocale}:${nextPath}`
      if (routeKey === lastTrackedRouteKey) {
        return
      }
      lastTrackedRouteKey = routeKey
      currentPath = nextPath
      currentLocale = nextLocale

      // Reset impression deduplication for the newly navigated page.
      clearDwellTimers()
      seenElements = new WeakSet<Element>()
      observedElements = new WeakSet<Element>()
      if (intersectionObserver && typeof document !== 'undefined') {
        intersectionObserver.disconnect()
        setTimeout(() => {
          if (!destroyed) {
            scanRootForImpressions(document)
          }
        }, 80)
      }

      enqueue({
        t: 'pv',
        path: nextPath,
      })
    },

    trackEvent(
      type: WebAnalyticsEventType,
      target: string,
      props?: Record<string, unknown>,
    ) {
      if (destroyed) {
        return
      }
      const cleanTarget = target.trim().slice(0, 128)
      if ((type === 'click' || type === 'imp') && !cleanTarget) {
        return
      }
      enqueue({
        t: type,
        path: currentPath,
        ...(cleanTarget ? { target: cleanTarget } : {}),
        ...(props ? { props } : {}),
      })
    },

    flush,

    destroy() {
      if (destroyed) {
        return
      }
      flush(true)
      destroyed = true
      clearDwellTimers()
      if (scanTimer) {
        clearTimeout(scanTimer)
        scanTimer = undefined
      }
      pendingScanNodes.clear()
      intersectionObserver?.disconnect()
      mutationObserver?.disconnect()
      if (typeof document !== 'undefined') {
        document.removeEventListener('click', handleClick, { capture: true })
        document.removeEventListener('visibilitychange', handleVisibilityChange)
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('pagehide', handlePageHide)
      }
    },
  }
}

let activeTracker: WebAnalyticsTracker | null = null

export function setActiveWebAnalyticsTracker(
  tracker: WebAnalyticsTracker | null,
) {
  activeTracker = tracker
}

export function trackEvent(
  type: WebAnalyticsEventType,
  target: string,
  props?: Record<string, unknown>,
) {
  activeTracker?.trackEvent(type, target, props)
}
