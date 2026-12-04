import { ConfigModule, ConfigService } from '@nestjs/config'
import { JwtService } from '@nestjs/jwt'
import { Test } from '@nestjs/testing'
import type { Request } from 'express'
import type { RedisClientType } from 'redis'
import analyticsConfig, {
  type AnalyticsConfig,
} from '../../config/analytics/analytics.config'
import authConfig from '../../config/auth/auth.config'
import { AnalyticsController } from './analytics.controller'
import { AnalyticsModule } from './analytics.module'
import {
  AnalyticsService,
  type EnrichedAnalyticsEvent,
  classifyUserAgent,
  extractReferrerHost,
  sanitizeAnalyticsPath,
} from './analytics.service'

class FakeRedisListClient {
  isOpen = false
  list: string[] = []
  errorHandler?: (err: Error) => void

  on(event: string, handler: (err: Error) => void) {
    if (event === 'error') {
      this.errorHandler = handler
    }
    return this
  }

  async connect() {
    this.isOpen = true
    return this
  }

  async quit() {
    this.isOpen = false
  }

  async rPush(_key: string, items: string | string[]) {
    const arr = Array.isArray(items) ? items : [items]
    this.list.push(...arr)
    return this.list.length
  }

  async lRange(_key: string, start: number, stop: number) {
    const end = stop < 0 ? this.list.length + stop + 1 : stop + 1
    return this.list.slice(start, end)
  }

  async lTrim(_key: string, start: number, stop: number) {
    const len = this.list.length
    const s = start < 0 ? Math.max(len + start, 0) : start
    const e = stop < 0 ? len + stop + 1 : stop + 1
    this.list = s >= len || s >= e ? [] : this.list.slice(s, e)
    return 'OK'
  }
}

function makeConfigService(overrides: Partial<AnalyticsConfig> = {}) {
  const cfg: AnalyticsConfig = {
    enabled: true,
    redisUrl: 'redis://127.0.0.1:6379',
    redisKey: 'hong97:analytics:queue:test',
    maxQueueLen: 100,
    flushIntervalMs: 60000,
    flushBatchSize: 2,
    ingestUrl: 'http://127.0.0.1:33024/mucaa/api/web-analytics/ingest',
    ingestToken: 'test-ingest-token',
    ingestTimeoutMs: 5000,
    defaultSite: 'hong97.ltd',
    rateLimitMax: 60,
    rateLimitTtlMs: 60000,
    ...overrides,
  }
  return {
    get: jest.fn((key: string) => (key === 'analytics' ? cfg : undefined)),
  } as unknown as ConfigService
}

describe('AnalyticsService helpers', () => {
  it('classifies browsers, OS, devices, and bots', () => {
    expect(
      classifyUserAgent(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
      ),
    ).toEqual({ client: 'Safari', os: 'iOS', device: 'mobile', isBot: false })

    expect(
      classifyUserAgent(
        'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
      ),
    ).toEqual({ client: 'Bot', os: 'Other', device: 'bot', isBot: true })
  })

  it('extracts external referrer host and drops same-site referrer', () => {
    expect(
      extractReferrerHost(
        'https://www.google.com/search?q=hong97',
        'hong97.ltd',
      ),
    ).toBe('google.com')
    expect(extractReferrerHost('https://hong97.ltd/blog', 'hong97.ltd')).toBe(
      '',
    )
    expect(extractReferrerHost('not-a-url', 'hong97.ltd')).toBe('')
  })

  it('sanitizes paths by removing query/hash and trailing slash', () => {
    expect(sanitizeAnalyticsPath('/blog/post/?a=1#top')).toBe('/blog/post')
    expect(sanitizeAnalyticsPath('/')).toBe('/')
    expect(sanitizeAnalyticsPath('projects/')).toBe('/projects')
  })
})

describe('AnalyticsService queue and flush', () => {
  it('buffers in Redis and trims only after NAS ingest succeeds', async () => {
    const fakeRedis = new FakeRedisListClient()
    const postedBatches: EnrichedAnalyticsEvent[][] = []
    let shouldFail = true

    const service = new AnalyticsService(
      makeConfigService({ flushBatchSize: 2 }),
      () => fakeRedis as unknown as RedisClientType,
      async (_url, payload, token) => {
        expect(token).toBe('test-ingest-token')
        if (shouldFail) {
          throw new Error('tunnel down')
        }
        postedBatches.push(payload.events)
      },
    )

    const queued = await service.enqueueBatch(
      {
        vid: 'v_1',
        sid: 's_1',
        locale: 'cn',
        referrer: 'https://news.ycombinator.com/item?id=1',
        events: [
          { id: 'e1', t: 'pv', ts: 1796390000000, path: '/blog' },
          {
            id: 'e2',
            t: 'click',
            ts: 1796390001000,
            path: '/blog',
            target: 'blog_card',
            props: { slug: 'hello' },
          },
          {
            id: 'e3',
            t: 'click',
            ts: 1796390002000,
            path: '/blog',
            // missing target -> filtered out
          },
          {
            id: 'e4',
            t: 'imp',
            ts: 1796390003000,
            path: '/projects',
            target: 'project_walkcalc',
          },
        ],
      },
      {
        ip: '203.0.113.10',
        userAgent:
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/128.0.0.0 Safari/537.36',
        host: 'hong97.ltd',
        userId: '8bf87a9b-982d-4a86-83ed-fd7254329293',
      },
      1796390005000,
    )

    expect(queued).toBe(3)
    expect(fakeRedis.list).toHaveLength(3)

    // Failed flush must keep all 3 events queued for retry.
    const sentWhenDown = await service.flushOnce()
    expect(sentWhenDown).toBe(0)
    expect(fakeRedis.list).toHaveLength(3)

    // Once NAS recovers, all 3 events flush in batches of 2 + 1 and Redis empties.
    shouldFail = false
    const sentWhenUp = await service.flushOnce()
    expect(sentWhenUp).toBe(3)
    expect(fakeRedis.list).toHaveLength(0)
    expect(postedBatches).toHaveLength(2)
    expect(postedBatches[0]).toHaveLength(2)
    expect(postedBatches[1]).toHaveLength(1)
    expect(postedBatches[0][0].referrer_host).toBe('news.ycombinator.com')
    expect(postedBatches[0][0].ip_hash).toHaveLength(12)
    expect(postedBatches[0][0].device).toBe('desktop')
    expect(postedBatches[0][0].client).toBe('Chrome')
    expect(postedBatches[0][0].user_id).toBe(
      '8bf87a9b-982d-4a86-83ed-fd7254329293',
    )

    await service.onApplicationShutdown()
  })

  it('caps Redis queue length to maxQueueLen when NAS is down', async () => {
    const fakeRedis = new FakeRedisListClient()
    const service = new AnalyticsService(
      makeConfigService({ maxQueueLen: 2 }),
      () => fakeRedis as unknown as RedisClientType,
      async () => undefined,
    )

    await service.enqueueBatch(
      {
        events: [
          { id: 'e1', t: 'pv', path: '/1' },
          { id: 'e2', t: 'pv', path: '/2' },
          { id: 'e3', t: 'pv', path: '/3' },
        ],
      },
      { ip: '127.0.0.1', userAgent: 'Mozilla/5.0 Chrome/128.0.0.0' },
    )

    expect(fakeRedis.list).toHaveLength(2)
    const ids = fakeRedis.list.map((raw) => JSON.parse(raw).event_id)
    expect(ids).toEqual(['e2', 'e3'])
  })
})

describe('AnalyticsController SSO attribution', () => {
  it('attributes user_id from valid HttpOnly accessToken cookie and ignores invalid tokens', async () => {
    const secret = 'test-jwt-secret'
    const jwtService = new JwtService({ secret })
    const validToken = await jwtService.signAsync(
      { sub: 'user-sso-42' },
      { secret, expiresIn: '-10s' },
    )
    const enqueueBatch = jest.fn().mockResolvedValue(1)
    const configService = {
      get: jest.fn((key: string) => {
        if (key === 'auth.jwt.secret') return secret
        if (key === 'auth.cookies.accessTokenName') return 'accessToken'
        return undefined
      }),
    } as unknown as ConfigService

    const controller = new AnalyticsController(
      { enqueueBatch } as unknown as AnalyticsService,
      jwtService,
      configService,
    )

    await controller.collect(
      { events: [{ id: 'e1', t: 'pv', path: '/blog' }] },
      {
        headers: { 'user-agent': 'Safari', host: 'hong97.ltd' },
        cookies: { accessToken: validToken },
        ip: '127.0.0.1',
      } as unknown as Request,
    )
    expect(enqueueBatch).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ userId: 'user-sso-42' }),
    )

    await controller.collect(
      { events: [{ id: 'e2', t: 'pv', path: '/blog' }] },
      {
        headers: { 'user-agent': 'Safari', host: 'hong97.ltd' },
        cookies: { accessToken: 'tampered.jwt.token' },
        ip: '127.0.0.1',
      } as unknown as Request,
    )
    expect(enqueueBatch).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ userId: undefined }),
    )
  })
})

describe('AnalyticsModule Nest DI wiring', () => {
  it('compiles AnalyticsModule cleanly with Nest dependency injection', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [analyticsConfig, authConfig],
        }),
        AnalyticsModule,
      ],
    }).compile()

    expect(moduleRef.get(AnalyticsService)).toBeInstanceOf(AnalyticsService)
    expect(moduleRef.get(AnalyticsController)).toBeInstanceOf(
      AnalyticsController,
    )
    await moduleRef.close()
  })
})
