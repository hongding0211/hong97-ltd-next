import { createHash } from 'node:crypto'
import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationShutdown,
  type OnModuleInit,
  Optional,
} from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import axios from 'axios'
import { type RedisClientType, createClient } from 'redis'
import type { AnalyticsConfig } from '../../config/analytics/analytics.config'
import type {
  AnalyticsEventType,
  CollectEventsDto,
} from './dto/collect-events.dto'

const MAX_PROPS_BYTES = 1024
const MAX_FALLBACK_MEMORY_QUEUE = 2000
const MAX_BATCHES_PER_FLUSH = 10
const MAX_CLOCK_SKEW_MS = 24 * 60 * 60 * 1000
const MAX_PAST_EVENT_AGE_MS = 7 * 24 * 60 * 60 * 1000

export interface EnrichedAnalyticsEvent {
  event_id: string
  occurred_at: string
  site: string
  event_type: AnalyticsEventType
  path: string
  target: string
  user_id: string
  vid: string
  sid: string
  locale: string
  referrer_host: string
  ip_hash: string
  device: string
  os: string
  client: string
  is_bot: boolean
  props: Record<string, unknown>
}

export interface AnalyticsRequestMeta {
  ip: string
  userAgent: string
  host?: string
  userId?: string
}

export interface UserAgentClassification {
  client: string
  os: string
  device: string
  isBot: boolean
}

export function shortSha256Hex12(value: string): string {
  if (!value) {
    return ''
  }
  return createHash('sha256').update(value).digest('hex').slice(0, 12)
}

export function sanitizeAnalyticsPath(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) {
    return ''
  }
  const withoutQuery = trimmed.split(/[?#]/, 1)[0] ?? ''
  if (!withoutQuery) {
    return ''
  }
  let normalized = withoutQuery.startsWith('/')
    ? withoutQuery
    : `/${withoutQuery}`
  if (normalized.length > 1) {
    normalized = normalized.replace(/\/+$/, '') || '/'
  }
  return normalized.slice(0, 256)
}

export function extractReferrerHost(
  referrer: string | undefined,
  currentHost?: string,
): string {
  if (!referrer?.trim()) {
    return ''
  }
  try {
    const parsed = new URL(referrer.trim())
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '')
    const selfHost = (currentHost || '')
      .split(':', 1)[0]
      .trim()
      .toLowerCase()
      .replace(/^www\./, '')
    if (!host || (selfHost && host === selfHost)) {
      return ''
    }
    return host.slice(0, 128)
  } catch {
    return ''
  }
}

export function classifyUserAgent(ua: string): UserAgentClassification {
  const lower = (ua || '').toLowerCase()
  const isBot =
    !lower ||
    /bot|crawler|spider|headless|curl\/|wget\/|python-requests|go-http-client|slurp|facebookexternalhit|bingpreview|lighthouse/.test(
      lower,
    )

  if (isBot) {
    return { client: 'Bot', os: 'Other', device: 'bot', isBot: true }
  }

  let os = 'Other'
  if (/iphone|ipad|ipod|cpu iphone os|cpu os/.test(lower)) {
    os = 'iOS'
  } else if (/android/.test(lower)) {
    os = 'Android'
  } else if (/mac os x|macintosh/.test(lower)) {
    os = 'macOS'
  } else if (/windows/.test(lower)) {
    os = 'Windows'
  } else if (/linux/.test(lower)) {
    os = 'Linux'
  }

  let device = 'desktop'
  if (/ipad|tablet/.test(lower)) {
    device = 'tablet'
  } else if (/mobile|iphone|ipod|android/.test(lower)) {
    device = 'mobile'
  }

  let client = 'Other'
  if (/micromessenger/.test(lower)) {
    client = 'WeChat'
  } else if (/edg\//.test(lower)) {
    client = 'Edge'
  } else if (/chrome\/|crios\//.test(lower)) {
    client = 'Chrome'
  } else if (/firefox\/|fxios\//.test(lower)) {
    client = 'Firefox'
  } else if (/safari\//.test(lower)) {
    client = 'Safari'
  }

  return { client, os, device, isBot: false }
}

function sanitizeProps(
  props?: Record<string, unknown>,
): Record<string, unknown> {
  if (!props || typeof props !== 'object' || Array.isArray(props)) {
    return {}
  }
  try {
    const serialized = JSON.stringify(props)
    if (Buffer.byteLength(serialized, 'utf8') > MAX_PROPS_BYTES) {
      return {}
    }
    return props
  } catch {
    return {}
  }
}

function normalizeOccurredAt(ts: number | undefined, nowMs: number): string {
  if (typeof ts !== 'number' || !Number.isFinite(ts)) {
    return new Date(nowMs).toISOString()
  }
  if (ts < nowMs - MAX_PAST_EVENT_AGE_MS || ts > nowMs + MAX_CLOCK_SKEW_MS) {
    return new Date(nowMs).toISOString()
  }
  return new Date(ts).toISOString()
}

export const ANALYTICS_REDIS_CLIENT_FACTORY = 'ANALYTICS_REDIS_CLIENT_FACTORY'
export const ANALYTICS_POST_FN = 'ANALYTICS_POST_FN'

export type AnalyticsRedisClientFactory = (url: string) => RedisClientType
export type AnalyticsPostFn = (
  url: string,
  payload: { events: EnrichedAnalyticsEvent[] },
  token: string,
  timeoutMs: number,
) => Promise<void>

@Injectable()
export class AnalyticsService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(AnalyticsService.name)
  private readonly config: AnalyticsConfig
  private readonly client?: RedisClientType
  private readonly postFn: AnalyticsPostFn
  private readonly memoryFallbackQueue: string[] = []
  private connectPromise?: Promise<RedisClientType>
  private flushTimer?: ReturnType<typeof setInterval>
  private isFlushing = false
  private redisWarningLogged = false
  private missingTokenWarningLogged = false

  constructor(
    configService: ConfigService,
    @Optional()
    @Inject(ANALYTICS_REDIS_CLIENT_FACTORY)
    clientFactory: AnalyticsRedisClientFactory = (url) =>
      createClient({ url }) as RedisClientType,
    @Optional()
    @Inject(ANALYTICS_POST_FN)
    postFn?: AnalyticsPostFn,
  ) {
    this.config = configService.get<AnalyticsConfig>('analytics') ?? {
      enabled: true,
      redisUrl: '',
      redisKey: 'hong97:analytics:queue',
      maxQueueLen: 50000,
      flushIntervalMs: 60000,
      flushBatchSize: 200,
      ingestUrl: 'http://127.0.0.1:33024/mucaa/api/web-analytics/ingest',
      ingestToken: '',
      ingestTimeoutMs: 8000,
      defaultSite: 'hong97.ltd',
      rateLimitMax: 60,
      rateLimitTtlMs: 60000,
    }

    if (this.config.enabled && this.config.redisUrl) {
      this.client = clientFactory(this.config.redisUrl)
      this.client.on('error', (error) => {
        if (!this.redisWarningLogged) {
          this.logger.warn(`Analytics Redis client error: ${error.message}`)
          this.redisWarningLogged = true
        }
      })
    }

    this.postFn =
      postFn ??
      (async (url, payload, token, timeoutMs) => {
        await axios.post(url, payload, {
          timeout: timeoutMs,
          headers: {
            'Content-Type': 'application/json',
            'X-Ingest-Token': token,
          },
          validateStatus: (status) => status >= 200 && status < 300,
        })
      })
  }

  onModuleInit() {
    if (!this.config.enabled) {
      return
    }
    this.flushTimer = setInterval(() => {
      void this.flushOnce()
    }, this.config.flushIntervalMs)
    this.flushTimer.unref?.()
  }

  async onApplicationShutdown() {
    if (this.flushTimer) {
      clearInterval(this.flushTimer)
      this.flushTimer = undefined
    }
    if (this.config.enabled && this.config.ingestToken) {
      await this.flushOnce(1).catch(() => undefined)
    }
    if (this.client?.isOpen) {
      await this.client.quit().catch(() => undefined)
    }
  }

  async enqueueBatch(
    dto: CollectEventsDto,
    meta: AnalyticsRequestMeta,
    nowMs = Date.now(),
  ): Promise<number> {
    if (!this.config.enabled || !dto.events?.length) {
      return 0
    }

    const ua = classifyUserAgent(meta.userAgent)
    const ipHash = shortSha256Hex12(meta.ip)
    const site = (dto.site || this.config.defaultSite).trim().toLowerCase()
    const userId = (meta.userId || '').trim().slice(0, 64)
    const vid = (dto.vid || '').trim().slice(0, 64)
    const sid = (dto.sid || '').trim().slice(0, 64)
    const locale = (dto.locale || '').trim().toLowerCase().slice(0, 16)
    const referrerHost = extractReferrerHost(dto.referrer, meta.host || site)

    const serialized: string[] = []
    for (const item of dto.events) {
      const eventId = (item.id || '').trim().slice(0, 64)
      const path = sanitizeAnalyticsPath(item.path || '')
      const target = (item.target || '').trim().slice(0, 128)
      if (!eventId || !path) {
        continue
      }
      if ((item.t === 'click' || item.t === 'imp') && !target) {
        continue
      }
      const enriched: EnrichedAnalyticsEvent = {
        event_id: eventId,
        occurred_at: normalizeOccurredAt(item.ts, nowMs),
        site: site.slice(0, 64) || this.config.defaultSite,
        event_type: item.t,
        path,
        target,
        user_id: userId,
        vid,
        sid,
        locale,
        referrer_host: referrerHost,
        ip_hash: ipHash,
        device: ua.device,
        os: ua.os,
        client: ua.client,
        is_bot: ua.isBot,
        props: sanitizeProps(item.props),
      }
      serialized.push(JSON.stringify(enriched))
    }

    if (!serialized.length) {
      return 0
    }

    await this.pushSerialized(serialized)
    return serialized.length
  }

  async flushOnce(maxBatches = MAX_BATCHES_PER_FLUSH): Promise<number> {
    if (!this.config.enabled || this.isFlushing) {
      return 0
    }
    if (!this.config.ingestUrl || !this.config.ingestToken) {
      if (!this.missingTokenWarningLogged) {
        this.logger.warn(
          'Analytics NAS ingest token/url not configured; buffered events will remain queued.',
        )
        this.missingTokenWarningLogged = true
      }
      return 0
    }

    this.isFlushing = true
    let totalSent = 0
    try {
      for (let i = 0; i < maxBatches; i++) {
        const peeked = await this.peekBatch(this.config.flushBatchSize)
        if (!peeked.items.length) {
          break
        }
        const events = this.parseRawBatch(peeked.items)
        if (events.length > 0) {
          await this.postFn(
            this.config.ingestUrl,
            { events },
            this.config.ingestToken,
            this.config.ingestTimeoutMs,
          )
        }
        await this.ackBatch(peeked.source, peeked.items.length)
        totalSent += events.length
        if (peeked.items.length < this.config.flushBatchSize) {
          break
        }
      }
    } catch (error) {
      this.logger.warn(
        `Analytics NAS flush failed (will retry next interval): ${
          error instanceof Error ? error.message : String(error)
        }`,
      )
    } finally {
      this.isFlushing = false
    }

    return totalSent
  }

  private async pushSerialized(items: string[]) {
    if (this.client) {
      try {
        const redis = await this.connectRedis()
        const newLength = await redis.rPush(this.config.redisKey, items)
        if (newLength > this.config.maxQueueLen) {
          await redis.lTrim(this.config.redisKey, -this.config.maxQueueLen, -1)
        }
        return
      } catch (error) {
        if (!this.redisWarningLogged) {
          this.logger.warn(
            `Analytics Redis push failed, falling back to memory queue: ${
              error instanceof Error ? error.message : String(error)
            }`,
          )
          this.redisWarningLogged = true
        }
      }
    }

    this.memoryFallbackQueue.push(...items)
    if (this.memoryFallbackQueue.length > MAX_FALLBACK_MEMORY_QUEUE) {
      this.memoryFallbackQueue.splice(
        0,
        this.memoryFallbackQueue.length - MAX_FALLBACK_MEMORY_QUEUE,
      )
    }
  }

  private async peekBatch(
    batchSize: number,
  ): Promise<{ source: 'redis' | 'memory'; items: string[] }> {
    if (this.client) {
      try {
        const redis = await this.connectRedis()
        const items = await redis.lRange(this.config.redisKey, 0, batchSize - 1)
        if (items.length > 0) {
          return { source: 'redis', items }
        }
      } catch (error) {
        if (!this.redisWarningLogged) {
          this.logger.warn(
            `Analytics Redis read failed: ${
              error instanceof Error ? error.message : String(error)
            }`,
          )
          this.redisWarningLogged = true
        }
      }
    }
    return {
      source: 'memory',
      items: this.memoryFallbackQueue.slice(0, batchSize),
    }
  }

  private async ackBatch(
    source: 'redis' | 'memory',
    count: number,
  ): Promise<void> {
    if (count <= 0) {
      return
    }
    if (source === 'redis' && this.client) {
      try {
        const redis = await this.connectRedis()
        await redis.lTrim(this.config.redisKey, count, -1)
        return
      } catch (error) {
        this.logger.warn(
          `Analytics Redis ack failed: ${
            error instanceof Error ? error.message : String(error)
          }`,
        )
        return
      }
    }
    this.memoryFallbackQueue.splice(0, count)
  }

  private parseRawBatch(rawItems: string[]): EnrichedAnalyticsEvent[] {
    const events: EnrichedAnalyticsEvent[] = []
    for (const raw of rawItems) {
      try {
        const parsed = JSON.parse(raw) as EnrichedAnalyticsEvent
        if (parsed && typeof parsed.event_id === 'string') {
          events.push(parsed)
        }
      } catch {
        // Drop malformed entries so poison pills cannot block the queue.
      }
    }
    return events
  }

  private connectRedis(): Promise<RedisClientType> {
    if (!this.client) {
      return Promise.reject(new Error('Redis client not configured'))
    }
    if (this.client.isOpen) {
      return Promise.resolve(this.client)
    }
    this.connectPromise ??= this.client.connect().finally(() => {
      this.connectPromise = undefined
    })
    return this.connectPromise
  }
}
