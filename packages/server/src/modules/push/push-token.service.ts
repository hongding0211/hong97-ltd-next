import {
  type KeyObject,
  createCipheriv,
  createDecipheriv,
  createHash,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
} from 'crypto'
import { BadRequestException, Injectable } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import type { PushConfig, PushEnvironment } from '../../config/push/push.config'

export const PUSH_TOKEN_PREFIX = 'pb1_'
export const PUSH_TOKEN_VERSION = 1
const PUSH_TOKEN_HKDF_INFO = Buffer.from('hong97-push-token-v1', 'utf8')
const X25519_PKCS8_PREFIX = Buffer.from(
  '302e020100300506032b656e04220420',
  'hex',
)
const X25519_SPKI_PREFIX = Buffer.from('302a300506032b656e032100', 'hex')

const HEADER_LENGTH = 1 + 1 + 32 // version + keyId + ephemeralPublicKey
const APNS_TOKEN_BYTES = 32
const PLAINTEXT_LENGTH = 1 + 1 + APNS_TOKEN_BYTES // env + flags + apnsToken
const AUTH_TAG_LENGTH = 16
const WIRE_LENGTH = HEADER_LENGTH + PLAINTEXT_LENGTH + AUTH_TAG_LENGTH // 84 bytes
const UNSEAL_CACHE_MAX = 1024
const UNSEAL_CACHE_TTL_MS = 10 * 60 * 1000

export interface UnsealedPushToken {
  version: number
  keyId: number
  environment: PushEnvironment
  flags: number
  providerToken: string
}

export interface SealPushTokenInput {
  keyId: number
  serverPublicKeyBase64Url: string
  environment: PushEnvironment
  providerTokenHex: string
  flags?: number
}

interface ParsedServerKey {
  keyId: number
  privateKey: KeyObject
  rawPublicKey: Buffer
}

interface CachedUnsealedToken {
  value: UnsealedPushToken
  expiresAt: number
}

function importX25519PrivateKey(rawBase64Url: string): ParsedServerKey {
  const rawPrivate = Buffer.from(rawBase64Url, 'base64url')
  if (rawPrivate.length !== 32) {
    throw new Error('X25519 private key must be 32 bytes')
  }
  const privateKey = createPrivateKey({
    key: Buffer.concat([X25519_PKCS8_PREFIX, rawPrivate]),
    format: 'der',
    type: 'pkcs8',
  })
  const publicKey = createPublicKey(privateKey)
  const spki = publicKey.export({ format: 'der', type: 'spki' }) as Buffer
  const rawPublicKey = Buffer.from(spki.subarray(spki.length - 32))
  return {
    keyId: 0,
    privateKey,
    rawPublicKey,
  }
}

function importX25519PublicKey(rawPublicKey: Buffer): KeyObject {
  if (rawPublicKey.length !== 32) {
    throw new Error('X25519 public key must be 32 bytes')
  }
  return createPublicKey({
    key: Buffer.concat([X25519_SPKI_PREFIX, rawPublicKey]),
    format: 'der',
    type: 'spki',
  })
}

function deriveAesKeyAndNonce(
  sharedSecret: Buffer,
  ephemeralPublicKey: Buffer,
  serverPublicKey: Buffer,
) {
  const salt = Buffer.concat([ephemeralPublicKey, serverPublicKey])
  const okm = Buffer.from(
    hkdfSync('sha256', sharedSecret, salt, PUSH_TOKEN_HKDF_INFO, 44),
  )
  return {
    aesKey: okm.subarray(0, 32),
    nonce: okm.subarray(32, 44),
  }
}

export function sealPushToken(input: SealPushTokenInput): string {
  if (!Number.isInteger(input.keyId) || input.keyId < 1 || input.keyId > 255) {
    throw new Error('keyId must be an integer between 1 and 255')
  }
  const normalizedHex = input.providerTokenHex.trim().toLowerCase()
  if (!/^[0-9a-f]{64}$/.test(normalizedHex)) {
    throw new Error('providerTokenHex must be a 64-character hex string')
  }

  const serverRawPublic = Buffer.from(
    input.serverPublicKeyBase64Url.trim(),
    'base64url',
  )
  const serverPublicKey = importX25519PublicKey(serverRawPublic)

  const ephemeral = generateKeyPairSync('x25519')
  const ephemeralSpki = ephemeral.publicKey.export({
    format: 'der',
    type: 'spki',
  }) as Buffer
  const ephemeralRawPublic = Buffer.from(
    ephemeralSpki.subarray(ephemeralSpki.length - 32),
  )

  const sharedSecret = diffieHellman({
    privateKey: ephemeral.privateKey,
    publicKey: serverPublicKey,
  })
  const { aesKey, nonce } = deriveAesKeyAndNonce(
    sharedSecret,
    ephemeralRawPublic,
    serverRawPublic,
  )

  const header = Buffer.alloc(HEADER_LENGTH)
  header[0] = PUSH_TOKEN_VERSION
  header[1] = input.keyId
  ephemeralRawPublic.copy(header, 2)

  const envByte = input.environment === 'production' ? 1 : 0
  const flags = (input.flags ?? 0) & 0xff
  const plaintext = Buffer.concat([
    Buffer.from([envByte, flags]),
    Buffer.from(normalizedHex, 'hex'),
  ])

  const cipher = createCipheriv('aes-256-gcm', aesKey, nonce)
  cipher.setAAD(header)
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()])
  const authTag = cipher.getAuthTag()

  const wire = Buffer.concat([header, ciphertext, authTag])
  return `${PUSH_TOKEN_PREFIX}${wire.toString('base64url')}`
}

@Injectable()
export class PushTokenService {
  private readonly keyCache = new Map<number, ParsedServerKey>()
  private readonly unsealCache = new Map<string, CachedUnsealedToken>()

  constructor(private readonly configService: ConfigService) {}

  unseal(rawToken: string): UnsealedPushToken {
    const trimmed = rawToken?.trim()
    if (!trimmed || !trimmed.startsWith(PUSH_TOKEN_PREFIX)) {
      throw new BadRequestException('Invalid push token format')
    }

    const cacheKey = createHash('sha256').update(trimmed).digest('hex')
    const now = Date.now()
    const cached = this.unsealCache.get(cacheKey)
    if (cached && cached.expiresAt > now) {
      this.unsealCache.delete(cacheKey)
      this.unsealCache.set(cacheKey, cached)
      return cached.value
    }
    if (cached) {
      this.unsealCache.delete(cacheKey)
    }

    const encoded = trimmed.slice(PUSH_TOKEN_PREFIX.length)
    if (!/^[A-Za-z0-9_-]+$/.test(encoded)) {
      throw new BadRequestException('Invalid push token encoding')
    }

    const wire = Buffer.from(encoded, 'base64url')
    if (wire.length !== WIRE_LENGTH) {
      throw new BadRequestException('Invalid push token length')
    }

    const version = wire[0]
    if (version !== PUSH_TOKEN_VERSION) {
      throw new BadRequestException(
        `Unsupported push token version: ${version}`,
      )
    }

    const keyId = wire[1]
    const serverKey = this.getServerKey(keyId)
    if (!serverKey) {
      throw new BadRequestException('Unknown push token key')
    }

    const header = wire.subarray(0, HEADER_LENGTH)
    const ephemeralRawPublic = wire.subarray(2, HEADER_LENGTH)
    const ciphertext = wire.subarray(
      HEADER_LENGTH,
      WIRE_LENGTH - AUTH_TAG_LENGTH,
    )
    const authTag = wire.subarray(WIRE_LENGTH - AUTH_TAG_LENGTH)

    let plaintext: Buffer
    try {
      const ephemeralPublicKey = importX25519PublicKey(ephemeralRawPublic)
      const sharedSecret = diffieHellman({
        privateKey: serverKey.privateKey,
        publicKey: ephemeralPublicKey,
      })
      const { aesKey, nonce } = deriveAesKeyAndNonce(
        sharedSecret,
        ephemeralRawPublic,
        serverKey.rawPublicKey,
      )
      const decipher = createDecipheriv('aes-256-gcm', aesKey, nonce)
      decipher.setAAD(header)
      decipher.setAuthTag(authTag)
      plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()])
    } catch {
      throw new BadRequestException('Invalid or tampered push token')
    }

    if (plaintext.length !== PLAINTEXT_LENGTH) {
      throw new BadRequestException('Invalid push token payload')
    }

    const envByte = plaintext[0]
    if (envByte !== 0 && envByte !== 1) {
      throw new BadRequestException('Invalid push token environment')
    }
    const environment: PushEnvironment =
      envByte === 1 ? 'production' : 'sandbox'
    const flags = plaintext[1]
    const providerToken = plaintext
      .subarray(2, 2 + APNS_TOKEN_BYTES)
      .toString('hex')

    const unsealed: UnsealedPushToken = {
      version,
      keyId,
      environment,
      flags,
      providerToken,
    }

    this.putCache(cacheKey, unsealed, now + UNSEAL_CACHE_TTL_MS)
    return unsealed
  }

  private getServerKey(keyId: number): ParsedServerKey | undefined {
    const existing = this.keyCache.get(keyId)
    if (existing) {
      return existing
    }

    const pushConfig = this.configService.get<PushConfig>('push')
    const rawKey = pushConfig?.relay?.privateKeys?.[keyId]
    if (!rawKey) {
      return undefined
    }

    const parsed = importX25519PrivateKey(rawKey)
    parsed.keyId = keyId
    this.keyCache.set(keyId, parsed)
    return parsed
  }

  private putCache(
    cacheKey: string,
    value: UnsealedPushToken,
    expiresAt: number,
  ) {
    if (this.unsealCache.size >= UNSEAL_CACHE_MAX) {
      const oldestKey = this.unsealCache.keys().next().value
      if (oldestKey) {
        this.unsealCache.delete(oldestKey)
      }
    }
    this.unsealCache.set(cacheKey, { value, expiresAt })
  }
}
