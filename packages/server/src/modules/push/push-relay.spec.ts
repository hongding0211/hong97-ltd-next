import { generateKeyPairSync } from 'crypto'
import {
  BadGatewayException,
  BadRequestException,
  HttpStatus,
  ServiceUnavailableException,
} from '@nestjs/common'
import type { ConfigService } from '@nestjs/config'
import type { PushConfig } from '../../config/push/push.config'
import { PushNotificationCatalog } from './catalog'
import { ApnsPushProvider } from './providers/apns.provider'
import { PushSendController } from './push-send.controller'
import { PushTokenService, sealPushToken } from './push-token.service'
import { PushService } from './push.service'

function makeTestX25519Keypair() {
  const { publicKey, privateKey } = generateKeyPairSync('x25519')
  const pubJwk = publicKey.export({ format: 'jwk' }) as { x: string }
  const privJwk = privateKey.export({ format: 'jwk' }) as { d: string }
  return {
    publicKey: pubJwk.x,
    privateKey: privJwk.d,
  }
}

function makeTestEcPrivateKeyPem() {
  const { privateKey } = generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
  })
  return privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
}

describe('Stateless Push Relay', () => {
  const sampleApnsToken =
    '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'

  it('seals and unseals app-exclusive X25519 push tokens across sandbox and production', () => {
    const kp = makeTestX25519Keypair()
    const configService = {
      get: jest.fn().mockReturnValue({
        apps: [],
        apnsCredentials: {},
        relay: {
          appId: 'pocketbuddy',
          privateKeys: { 1: kp.privateKey },
          rateLimitMax: 60,
          rateLimitTtlMs: 60000,
        },
      } satisfies PushConfig),
    } as unknown as ConfigService

    const tokenService = new PushTokenService(configService)

    const prodToken = sealPushToken({
      keyId: 1,
      serverPublicKeyBase64Url: kp.publicKey,
      environment: 'production',
      providerTokenHex: sampleApnsToken,
    })
    expect(prodToken.startsWith('pb1_')).toBe(true)
    expect(prodToken.length).toBe(116)

    const unsealedProd = tokenService.unseal(prodToken)
    expect(unsealedProd).toEqual({
      version: 1,
      keyId: 1,
      environment: 'production',
      flags: 0,
      providerToken: sampleApnsToken,
    })

    // Second unseal hits the in-memory LRU cache cleanly.
    expect(tokenService.unseal(prodToken)).toEqual(unsealedProd)

    const sandboxToken = sealPushToken({
      keyId: 1,
      serverPublicKeyBase64Url: kp.publicKey,
      environment: 'sandbox',
      providerTokenHex: sampleApnsToken.toUpperCase(),
    })
    expect(tokenService.unseal(sandboxToken).environment).toBe('sandbox')
  })

  it('rejects tampered, malformed, and unknown-key tokens', () => {
    const kp1 = makeTestX25519Keypair()
    const kp2 = makeTestX25519Keypair()
    const configService = {
      get: jest.fn().mockReturnValue({
        apps: [],
        apnsCredentials: {},
        relay: {
          appId: 'pocketbuddy',
          privateKeys: { 1: kp1.privateKey },
          rateLimitMax: 60,
          rateLimitTtlMs: 60000,
        },
      } satisfies PushConfig),
    } as unknown as ConfigService

    const tokenService = new PushTokenService(configService)
    const valid = sealPushToken({
      keyId: 1,
      serverPublicKeyBase64Url: kp1.publicKey,
      environment: 'production',
      providerTokenHex: sampleApnsToken,
    })

    const raw = Buffer.from(valid.slice(4), 'base64url')
    raw[raw.length - 1] ^= 0x01
    const tampered = `pb1_${raw.toString('base64url')}`
    expect(() => tokenService.unseal(tampered)).toThrow(BadRequestException)

    const wrongKeyId = sealPushToken({
      keyId: 2,
      serverPublicKeyBase64Url: kp2.publicKey,
      environment: 'production',
      providerTokenHex: sampleApnsToken,
    })
    expect(() => tokenService.unseal(wrongKeyId)).toThrow(BadRequestException)

    expect(() => tokenService.unseal('bad_prefix')).toThrow(BadRequestException)
  })

  it('sends direct push strictly to PUSH_RELAY_APP_ID without touching MongoDB', async () => {
    const kp = makeTestX25519Keypair()
    const apnsPem = makeTestEcPrivateKeyPem()
    const pushConfig: PushConfig = {
      apps: [
        {
          appId: 'walkcalc',
          platform: 'ios',
          provider: 'apns',
          topic: 'ltd.hong97.walkcalc',
          environment: 'production',
          credentialRef: 'main',
          supportedLocales: ['en', 'cn'],
          defaultLocale: 'en',
        },
        {
          appId: 'pocketbuddy',
          platform: 'ios',
          provider: 'apns',
          topic: 'ltd.hong97.pockettelemetry',
          environment: 'production',
          credentialRef: 'main',
          supportedLocales: ['en', 'cn'],
          defaultLocale: 'en',
        },
      ],
      apnsCredentials: {
        main: {
          credentialRef: 'main',
          authType: 'token',
          teamId: 'Q46TPB6WXW',
          keyId: '8G54LCB74D',
          privateKey: apnsPem,
        },
      },
      relay: {
        appId: 'pocketbuddy',
        privateKeys: { 1: kp.privateKey },
        rateLimitMax: 60,
        rateLimitTtlMs: 60000,
      },
    }

    const configService = {
      get: jest.fn((key: string) => (key === 'push' ? pushConfig : undefined)),
    } as unknown as ConfigService

    const httpClient = {
      post: jest.fn(async () => ({
        status: 200,
        headers: { 'apns-id': 'apns-msg-123' },
      })),
    }

    const model = {
      find: jest.fn(),
      findOneAndUpdate: jest.fn(),
      updateOne: jest.fn(),
      updateMany: jest.fn(),
    }

    const apnsProvider = new ApnsPushProvider(configService, httpClient as any)
    const tokenService = new PushTokenService(configService)
    const pushService = new PushService(
      model as any,
      configService,
      new PushNotificationCatalog(),
      apnsProvider,
      tokenService,
    )

    const sandboxToken = sealPushToken({
      keyId: 1,
      serverPublicKeyBase64Url: kp.publicKey,
      environment: 'sandbox',
      providerTokenHex: sampleApnsToken,
    })

    const result = await pushService.sendDirectPush(
      {
        token: sandboxToken,
        title: 'Hello',
        subtitle: 'Sub',
        body: 'World',
        group: 'alerts',
        url: 'https://hong97.ltd',
        icon: 'https://hong97.ltd/favicon.png',
        image: 'https://hong97.ltd/preview.png',
        level: 'time-sensitive',
        extra: { custom: 1, aps: { hacked: true } },
      },
      'any-authed-user',
    )

    expect(result).toEqual({
      accepted: true,
      code: 'accepted',
      appId: 'pocketbuddy',
      environment: 'sandbox',
      apnsId: 'apns-msg-123',
      providerStatus: 200,
    })

    expect(model.find).not.toHaveBeenCalled()
    expect(model.findOneAndUpdate).not.toHaveBeenCalled()
    expect(model.updateOne).not.toHaveBeenCalled()

    expect(httpClient.post).toHaveBeenCalledTimes(1)
    const sentReq = (httpClient.post.mock.calls as any[][])[0][0]
    expect(sentReq.host).toBe('api.sandbox.push.apple.com')
    expect(sentReq.path).toBe(`/3/device/${sampleApnsToken}`)
    expect(sentReq.headers['apns-topic']).toBe('ltd.hong97.pockettelemetry')
    expect(sentReq.body.aps).toMatchObject({
      alert: { title: 'Hello', subtitle: 'Sub', body: 'World' },
      sound: 'default',
      'thread-id': 'alerts',
      'mutable-content': 1,
      'interruption-level': 'time-sensitive',
    })
    expect(sentReq.body.custom).toBe(1)
    expect(sentReq.body.url).toBe('https://hong97.ltd')
    expect(sentReq.body.icon).toBe('https://hong97.ltd/favicon.png')
    expect(sentReq.body.image).toBe('https://hong97.ltd/preview.png')

    // Missing PUSH_RELAY_APP_ID returns 503.
    pushConfig.relay.appId = undefined
    await expect(
      pushService.sendDirectPush({ token: sandboxToken, body: 'no app' }),
    ).rejects.toThrow(ServiceUnavailableException)
    pushConfig.relay.appId = 'pocketbuddy'

    // APNs error mapping.
    httpClient.post.mockResolvedValueOnce({
      status: 400,
      headers: {},
      body: { reason: 'BadDeviceToken' },
    } as any)
    await expect(
      pushService.sendDirectPush({ token: sandboxToken, body: 'bad' }),
    ).rejects.toThrow(BadRequestException)

    httpClient.post.mockResolvedValueOnce({
      status: 429,
      headers: {},
      body: { reason: 'TooManyRequests' },
    } as any)
    await expect(
      pushService.sendDirectPush({ token: sandboxToken, body: 'rl' }),
    ).rejects.toMatchObject({
      status: HttpStatus.TOO_MANY_REQUESTS,
    })

    httpClient.post.mockResolvedValueOnce({
      status: 503,
      headers: {},
      body: { reason: 'ServiceUnavailable' },
    } as any)
    await expect(
      pushService.sendDirectPush({ token: sandboxToken, body: 'down' }),
    ).rejects.toThrow(BadGatewayException)
  })

  it('delegates controller POST /push/send without requiring root-only guard', async () => {
    const guards = Reflect.getMetadata(
      '__guards__',
      PushSendController.prototype.sendDirectPush,
    )
    expect(guards).toBeUndefined()

    const pushService = {
      sendDirectPush: jest.fn(async () => ({
        accepted: true,
        code: 'accepted',
        appId: 'pocketbuddy',
        environment: 'production',
      })),
    }
    const controller = new PushSendController(pushService as any)
    const result = await controller.sendDirectPush('regular-user', {
      token: 'pb1_demo',
      title: 'Test',
      body: 'Body',
    })
    expect(pushService.sendDirectPush).toHaveBeenCalledWith(
      { token: 'pb1_demo', title: 'Test', body: 'Body' },
      'regular-user',
    )
    expect(result.accepted).toBe(true)
  })
})
