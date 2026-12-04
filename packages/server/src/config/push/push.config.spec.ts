import { loadPushConfig } from './push.config'

describe('push config', () => {
  const originalEnv = process.env

  beforeEach(() => {
    process.env = { ...originalEnv }
    delete process.env.PUSH_APPS_JSON
    delete process.env.PUSH_APNS_HONG97_TEAM_ID
    delete process.env.PUSH_APNS_HONG97_KEY_ID
    delete process.env.PUSH_APNS_HONG97_PRIVATE_KEY
    delete process.env.PUSH_APNS_HONG97_PRIVATE_KEY_PATH
    delete process.env.PUSH_APNS_HONG97_CERT_PATH
    delete process.env.PUSH_APNS_HONG97_CERT_KEY_PATH
    delete process.env.PUSH_RELAY_APP_ID
    delete process.env.PUSH_RELAY_PRIVATE_KEYS
    delete process.env.PUSH_SEND_RATE_LIMIT_MAX
    delete process.env.PUSH_SEND_RATE_LIMIT_TTL
  })

  afterAll(() => {
    process.env = originalEnv
  })

  it('allows no configured push apps', () => {
    expect(loadPushConfig()).toEqual({
      apps: [],
      apnsCredentials: {},
      relay: {
        privateKeys: {},
        rateLimitMax: 60,
        rateLimitTtlMs: 60000,
      },
    })
  })

  it('loads APNs app registrations and credential references from env', () => {
    process.env.PUSH_APPS_JSON = JSON.stringify([
      {
        appId: 'hong97-ios',
        platform: 'ios',
        provider: 'apns',
        topic: 'com.example.hong97',
        environment: 'sandbox',
        credentialRef: 'hong97',
        supportedLocales: ['en', 'cn'],
        defaultLocale: 'cn',
      },
    ])
    process.env.PUSH_APNS_HONG97_TEAM_ID = 'TEAMID1234'
    process.env.PUSH_APNS_HONG97_KEY_ID = 'KEYID1234'
    process.env.PUSH_APNS_HONG97_PRIVATE_KEY_PATH =
      '/run/secrets/fake-apns-key.p8'

    expect(loadPushConfig()).toEqual({
      apps: [
        {
          appId: 'hong97-ios',
          platform: 'ios',
          provider: 'apns',
          topic: 'com.example.hong97',
          environment: 'sandbox',
          credentialRef: 'hong97',
          supportedLocales: ['en', 'cn'],
          defaultLocale: 'cn',
        },
      ],
      apnsCredentials: {
        hong97: {
          credentialRef: 'hong97',
          authType: 'token',
          teamId: 'TEAMID1234',
          keyId: 'KEYID1234',
          privateKeyPath: '/run/secrets/fake-apns-key.p8',
        },
      },
      relay: {
        privateKeys: {},
        rateLimitMax: 60,
        rateLimitTtlMs: 60000,
      },
    })
  })

  it('loads stateless push relay appId, keys, and rate limit from env', () => {
    process.env.PUSH_APPS_JSON = JSON.stringify([
      {
        appId: 'pocketbuddy',
        platform: 'ios',
        provider: 'apns',
        topic: 'ltd.hong97.pockettelemetry',
        environment: 'production',
        credentialRef: 'hong97',
        defaultLocale: 'cn',
      },
    ])
    process.env.PUSH_APNS_HONG97_TEAM_ID = 'TEAMID1234'
    process.env.PUSH_APNS_HONG97_KEY_ID = 'KEYID1234'
    process.env.PUSH_APNS_HONG97_PRIVATE_KEY_PATH =
      '/run/secrets/fake-apns-key.p8'
    process.env.PUSH_RELAY_APP_ID = 'pocketbuddy'
    process.env.PUSH_RELAY_PRIVATE_KEYS = '1:abc123,2:def456'
    process.env.PUSH_SEND_RATE_LIMIT_MAX = '120'
    process.env.PUSH_SEND_RATE_LIMIT_TTL = '30'

    const loaded = loadPushConfig()
    expect(loaded.relay).toEqual({
      appId: 'pocketbuddy',
      privateKeys: { 1: 'abc123', 2: 'def456' },
      rateLimitMax: 120,
      rateLimitTtlMs: 30000,
    })
  })

  it('rejects configured apps with missing required fields', () => {
    process.env.PUSH_APPS_JSON = JSON.stringify([
      {
        appId: 'hong97-ios',
        platform: 'ios',
        provider: 'apns',
        environment: 'sandbox',
        credentialRef: 'hong97',
        defaultLocale: 'cn',
      },
    ])

    expect(() => loadPushConfig()).toThrow(/topic or bundleId is required/)
  })

  it('rejects missing APNs secret material', () => {
    process.env.PUSH_APPS_JSON = JSON.stringify([
      {
        appId: 'hong97-ios',
        platform: 'ios',
        provider: 'apns',
        topic: 'com.example.hong97',
        environment: 'sandbox',
        credentialRef: 'hong97',
        defaultLocale: 'cn',
      },
    ])
    process.env.PUSH_APNS_HONG97_TEAM_ID = 'TEAMID1234'
    process.env.PUSH_APNS_HONG97_KEY_ID = 'KEYID1234'

    expect(() => loadPushConfig()).toThrow(/private key/)
  })

  it('loads APNs certificate credentials from env', () => {
    process.env.PUSH_APPS_JSON = JSON.stringify([
      {
        appId: 'walkcalc-ios',
        platform: 'ios',
        provider: 'apns',
        topic: 'ltd.hong97.walkcalc',
        environment: 'production',
        credentialRef: 'hong97',
        defaultLocale: 'cn',
      },
    ])
    process.env.PUSH_APNS_HONG97_CERT_PATH =
      '/run/secrets/walkcalc-apns-prod.crt.pem'
    process.env.PUSH_APNS_HONG97_CERT_KEY_PATH =
      '/run/secrets/walkcalc-apns-prod.key'

    expect(loadPushConfig().apnsCredentials.hong97).toEqual({
      credentialRef: 'hong97',
      authType: 'certificate',
      certificatePath: '/run/secrets/walkcalc-apns-prod.crt.pem',
      certificateKeyPath: '/run/secrets/walkcalc-apns-prod.key',
    })
  })
})
