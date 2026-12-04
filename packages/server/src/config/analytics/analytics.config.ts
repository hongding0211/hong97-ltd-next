import { registerAs } from '@nestjs/config'

export interface AnalyticsConfig {
  enabled: boolean
  redisUrl: string
  redisKey: string
  maxQueueLen: number
  flushIntervalMs: number
  flushBatchSize: number
  ingestUrl: string
  ingestToken: string
  ingestTimeoutMs: number
  defaultSite: string
  rateLimitMax: number
  rateLimitTtlMs: number
}

function parsePositiveInt(value: string | undefined, fallback: number): number {
  if (!value) {
    return fallback
  }
  const parsed = Number.parseInt(value, 10)
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return fallback
  }
  return parsed
}

export function loadAnalyticsConfig(): AnalyticsConfig {
  return {
    enabled: process.env.ANALYTICS_ENABLED !== 'false',
    redisUrl: (
      process.env.ANALYTICS_REDIS_URL ||
      process.env.REDIS_URL ||
      ''
    ).trim(),
    redisKey: (
      process.env.ANALYTICS_REDIS_KEY || 'hong97:analytics:queue'
    ).trim(),
    maxQueueLen: parsePositiveInt(process.env.ANALYTICS_MAX_QUEUE_LEN, 50000),
    flushIntervalMs: parsePositiveInt(
      process.env.ANALYTICS_FLUSH_INTERVAL_MS,
      60000,
    ),
    flushBatchSize: parsePositiveInt(
      process.env.ANALYTICS_FLUSH_BATCH_SIZE,
      200,
    ),
    ingestUrl: (
      process.env.ANALYTICS_NAS_INGEST_URL ||
      'http://127.0.0.1:33024/mucaa/api/web-analytics/ingest'
    ).trim(),
    ingestToken: (process.env.ANALYTICS_NAS_INGEST_TOKEN || '').trim(),
    ingestTimeoutMs: parsePositiveInt(
      process.env.ANALYTICS_INGEST_TIMEOUT_MS,
      8000,
    ),
    defaultSite: (process.env.ANALYTICS_DEFAULT_SITE || 'hong97.ltd')
      .trim()
      .toLowerCase(),
    rateLimitMax: parsePositiveInt(process.env.ANALYTICS_RATE_LIMIT_MAX, 60),
    rateLimitTtlMs:
      parsePositiveInt(process.env.ANALYTICS_RATE_LIMIT_TTL, 60) * 1000,
  }
}

export default registerAs('analytics', loadAnalyticsConfig)
