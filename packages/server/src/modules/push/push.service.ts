import { randomUUID } from 'crypto'
import {
  BadGatewayException,
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { InjectModel } from '@nestjs/mongoose'
import { Model } from 'mongoose'
import type { PushAppConfig, PushConfig } from '../../config/push/push.config'
import { PushNotificationCatalog } from './catalog'
import { ApnsPushProvider } from './providers/apns.provider'
import { PushTokenService } from './push-token.service'
import { PushDevice, PushDeviceDocument } from './schema/push-device.schema'
import type {
  PushDeliveryResult,
  PushMessage,
  PushProviderAdapter,
  SendDirectPushInput,
  SendDirectPushResult,
  SendNotificationInput,
  SendNotificationResult,
  UpsertPushDeviceInput,
} from './types'

interface DisablePushDeviceInput {
  appId: string
  providerToken: string
  environment: string
  reason?: string
}

interface DisablePushDeviceForRecipientInput {
  recipientId: string
  deviceId: string
  reason?: string
}

const CACHED_REGISTRATION_REASONS = new Set([
  'app_open',
  'foreground',
  'sign_in',
])
const PERMANENT_INVALID_TOKEN_REASONS = new Set([
  'BadDeviceToken',
  'DeviceTokenNotForTopic',
])

@Injectable()
export class PushService {
  private readonly adapters: Record<string, PushProviderAdapter>

  constructor(
    @InjectModel(PushDevice.name)
    private readonly pushDeviceModel: Model<PushDeviceDocument>,
    private readonly configService: ConfigService,
    private readonly catalog: PushNotificationCatalog,
    apnsProvider: ApnsPushProvider,
    @Optional() private readonly tokenService?: PushTokenService,
  ) {
    this.adapters = {
      [apnsProvider.provider]: apnsProvider,
    }
  }

  async upsertDeviceRegistration(input: UpsertPushDeviceInput) {
    const app = this.getAppConfig(input.appId)
    if (input.platform !== app.platform) {
      throw new Error(`Push app ${input.appId} only supports ${app.platform}`)
    }
    if (input.environment !== app.environment) {
      throw new Error(
        `Push app ${input.appId} is configured for ${app.environment}`,
      )
    }

    const now = new Date()
    const providerToken = input.providerToken.trim()
    const isCachedReplay = this.isCachedRegistrationReplay(input.metadata)

    if (isCachedReplay) {
      const existingDevices = await this.execQuery(
        this.pushDeviceModel.find({
          appId: app.appId,
          platform: app.platform,
          providerToken,
          environment: app.environment,
        }),
      )
      const knownInvalidDevice = existingDevices.find(
        (item) =>
          item.enabled === false &&
          PERMANENT_INVALID_TOKEN_REASONS.has(item.failureReason || ''),
      )
      if (knownInvalidDevice) {
        return knownInvalidDevice
      }
    }

    const setFields: Partial<PushDevice> = {
      recipientId: input.recipientId,
      appId: app.appId,
      platform: app.platform,
      provider: app.provider,
      providerToken,
      environment: app.environment,
      locale: this.catalog.resolveLocale(app, input.locale),
      appVersion: input.appVersion,
      bundleId: input.bundleId,
      deviceModel: input.deviceModel,
      metadata: input.metadata,
      enabled: true,
      lastRegisteredAt: now,
      failureReason: undefined,
    }

    if (input.deviceId) {
      setFields.deviceId = input.deviceId
    }

    const setOnInsert: Partial<PushDevice> = {}
    if (!input.deviceId) {
      setOnInsert.deviceId = randomUUID()
    }

    const device = await this.execQuery(
      this.pushDeviceModel.findOneAndUpdate(
        {
          appId: app.appId,
          platform: app.platform,
          providerToken,
          environment: app.environment,
        },
        {
          $set: setFields,
          $setOnInsert: setOnInsert,
        },
        {
          new: true,
          upsert: true,
          setDefaultsOnInsert: true,
        },
      ),
    )

    await this.disableSupersededDevices(
      app,
      input,
      providerToken,
      isCachedReplay,
    )

    return device
  }

  private isCachedRegistrationReplay(metadata?: Record<string, unknown>) {
    const reason = metadata?.reason
    return typeof reason === 'string' && CACHED_REGISTRATION_REASONS.has(reason)
  }

  private async disableSupersededDevices(
    app: PushAppConfig,
    input: UpsertPushDeviceInput,
    providerToken: string,
    isCachedReplay = false,
  ) {
    const baseQuery = {
      appId: app.appId,
      platform: app.platform,
      recipientId: input.recipientId,
      environment: app.environment,
      enabled: true,
      providerToken: { $ne: providerToken },
    }
    const staleUpdate = {
      $set: {
        enabled: false,
        lastFailureAt: new Date(),
      },
    }

    if (input.deviceId) {
      if (isCachedReplay) {
        const candidates = await this.execQuery(
          this.pushDeviceModel.find({
            ...baseQuery,
            deviceId: input.deviceId,
          }),
        )
        const unverifiedIds = candidates
          .filter((item) => !item.lastSuccessAt)
          .map((item) => (item as any)._id)
        for (const id of unverifiedIds) {
          await this.execQuery(
            this.pushDeviceModel.updateOne(
              { _id: id },
              {
                $set: {
                  ...staleUpdate.$set,
                  failureReason: 'ReplacedByNewToken',
                },
              },
            ),
          )
        }
      } else {
        await this.execQuery(
          this.pushDeviceModel.updateMany(
            {
              ...baseQuery,
              deviceId: input.deviceId,
            },
            {
              $set: {
                ...staleUpdate.$set,
                failureReason: 'ReplacedByNewToken',
              },
            },
          ),
        )
      }
    }

    if (input.bundleId) {
      await this.execQuery(
        this.pushDeviceModel.updateMany(
          {
            ...baseQuery,
            bundleId: { $ne: input.bundleId },
          },
          {
            $set: {
              ...staleUpdate.$set,
              failureReason: 'ReplacedByBundleId',
            },
          },
        ),
      )
    }
  }

  async disableDeviceRegistration(input: DisablePushDeviceInput) {
    return this.execQuery(
      this.pushDeviceModel.updateOne(
        {
          appId: input.appId,
          providerToken: input.providerToken,
          environment: input.environment,
        },
        {
          $set: {
            enabled: false,
            lastFailureAt: new Date(),
            failureReason: input.reason,
          },
        },
      ),
    )
  }

  async disableDeviceForRecipient(input: DisablePushDeviceForRecipientInput) {
    return this.execQuery(
      this.pushDeviceModel.updateOne(
        {
          recipientId: input.recipientId,
          deviceId: input.deviceId,
        },
        {
          $set: {
            enabled: false,
            lastFailureAt: new Date(),
            failureReason: input.reason,
          },
        },
      ),
    )
  }

  async sendNotification(
    input: SendNotificationInput,
  ): Promise<SendNotificationResult> {
    const app = this.getAppConfig(input.appId)
    const entry = this.catalog.get(input.type)
    if (!entry) {
      throw new Error(`Unknown push notification type: ${input.type}`)
    }
    this.catalog.validatePayload(entry, input.payload)

    const devices = await this.execQuery(
      this.pushDeviceModel.find({
        appId: app.appId,
        recipientId: input.recipientId,
        enabled: true,
        environment: app.environment,
      }),
    )

    if (!devices.length) {
      return {
        appId: app.appId,
        recipientId: input.recipientId,
        type: input.type,
        results: [
          {
            code: 'no-destination',
            appId: app.appId,
            recipientId: input.recipientId,
          },
        ],
      }
    }

    const results = await Promise.all(
      devices.map((device) => this.sendToDevice(app, device, entry, input)),
    )

    return {
      appId: app.appId,
      recipientId: input.recipientId,
      type: input.type,
      results,
    }
  }

  async sendDirectPush(
    input: SendDirectPushInput,
    senderUserId = 'direct-relay',
  ): Promise<SendDirectPushResult> {
    if (!this.tokenService) {
      throw new BadGatewayException('Push relay token service is unavailable')
    }

    const title = input.title?.trim() || ''
    const subtitle = input.subtitle?.trim() || ''
    const body = input.body?.trim() || ''
    if (!title && !body) {
      throw new BadRequestException('Either title or body is required')
    }

    const unsealed = this.tokenService.unseal(input.token)
    const relayAppId = this.configService.get<PushConfig>('push')?.relay?.appId
    if (!relayAppId) {
      throw new ServiceUnavailableException(
        'Push relay app is not configured on this server',
      )
    }
    const app = this.findAppConfig(relayAppId)
    if (!app) {
      throw new ServiceUnavailableException(
        `Configured push relay app not found: ${relayAppId}`,
      )
    }

    const adapter = this.adapters[app.provider]
    if (!adapter) {
      throw new BadGatewayException(
        `Unsupported push provider: ${app.provider}`,
      )
    }

    const messageId = randomUUID()
    const { aps: _ignoredAps, ...safeExtra } = input.extra || {}
    const customData: Record<string, unknown> = {
      ...safeExtra,
      message_id: messageId,
    }
    if (input.group?.trim()) {
      customData.group = input.group.trim()
    }
    if (input.url?.trim()) {
      customData.url = input.url.trim()
    }
    if (input.icon?.trim()) {
      customData.icon = input.icon.trim()
    }
    if (input.image?.trim()) {
      customData.image = input.image.trim()
    }
    if (input.copy?.trim()) {
      customData.copy = input.copy.trim()
    }
    if (input.level) {
      customData.level = input.level
    }

    const message: PushMessage = {
      app,
      type: 'direct.relay',
      mode: 'alert',
      environment: unsealed.environment,
      alert: {
        ...(title ? { title } : {}),
        ...(subtitle ? { subtitle } : {}),
        ...(body ? { body } : {}),
      },
      badge: input.badge,
      sound: input.sound === undefined ? 'default' : input.sound || undefined,
      data: customData,
      apns: {
        pushType: 'alert',
        priority: input.level === 'passive' ? '5' : '10',
        collapseId: input.collapseId?.trim() || undefined,
        threadId: input.group?.trim() || undefined,
        mutableContent: input.mutableContent ?? true,
        interruptionLevel: input.level,
      },
    }

    const delivery = await adapter.send(
      {
        appId: app.appId,
        recipientId: senderUserId,
        providerToken: unsealed.providerToken,
      },
      message,
    )

    if (delivery.code === 'accepted') {
      return {
        accepted: true,
        code: delivery.code,
        appId: app.appId,
        environment: unsealed.environment,
        apnsId: delivery.apnsId,
        providerStatus: delivery.providerStatus,
      }
    }

    const reason = delivery.providerReason || delivery.code
    if (delivery.code === 'invalid-token' || delivery.code === 'bad-request') {
      throw new BadRequestException(`APNs rejected push: ${reason}`)
    }
    if (delivery.code === 'rate-limited') {
      throw new HttpException(
        `APNs rate limited: ${reason}`,
        HttpStatus.TOO_MANY_REQUESTS,
      )
    }
    throw new BadGatewayException(`APNs delivery failed: ${reason}`)
  }

  private async sendToDevice(
    app: PushAppConfig,
    device: PushDeviceDocument,
    entry: NonNullable<ReturnType<PushNotificationCatalog['get']>>,
    input: SendNotificationInput,
  ): Promise<PushDeliveryResult> {
    const adapter = this.adapters[device.provider]
    if (!adapter) {
      return this.providerFailureResult(
        device,
        'unknown-error',
        'unknown-provider',
      )
    }

    try {
      const message = this.catalog.renderMessage(
        app,
        device,
        entry,
        input.payload,
      )
      const result = await adapter.send(device, message)
      await this.recordDeliveryResult(device, result)
      return result
    } catch (error) {
      const result = this.providerFailureResult(
        device,
        'provider-unavailable',
        (error as Error).message,
      )
      await this.recordDeliveryResult(device, result)
      return result
    }
  }

  private async recordDeliveryResult(
    device: PushDeviceDocument,
    result: PushDeliveryResult,
  ) {
    const deviceQuery = { _id: (device as any)._id }
    if (result.code === 'accepted') {
      await this.execQuery(
        this.pushDeviceModel.updateOne(deviceQuery, {
          $set: {
            lastSuccessAt: new Date(),
          },
          $unset: {
            lastFailureAt: '',
            failureReason: '',
          },
        }),
      )
      return
    }

    await this.execQuery(
      this.pushDeviceModel.updateOne(deviceQuery, {
        $set: {
          enabled: result.code === 'invalid-token' ? false : device.enabled,
          lastFailureAt: new Date(),
          failureReason: result.providerReason || result.code,
        },
      }),
    )

    if (
      result.code === 'invalid-token' &&
      device.deviceId &&
      PERMANENT_INVALID_TOKEN_REASONS.has(result.providerReason || '')
    ) {
      await this.restoreSupersededVerifiedDevice(device)
    }
  }

  private async restoreSupersededVerifiedDevice(device: PushDeviceDocument) {
    const candidates = await this.execQuery(
      this.pushDeviceModel.find({
        appId: device.appId,
        platform: device.platform,
        recipientId: device.recipientId,
        environment: device.environment,
        deviceId: device.deviceId,
        enabled: false,
        failureReason: 'ReplacedByNewToken',
      }),
    )
    const verified = candidates
      .filter((item) => Boolean(item.lastSuccessAt))
      .sort(
        (a, b) =>
          new Date(b.lastSuccessAt as Date).getTime() -
          new Date(a.lastSuccessAt as Date).getTime(),
      )[0]
    if (!verified) {
      return
    }

    await this.execQuery(
      this.pushDeviceModel.updateOne(
        { _id: (verified as any)._id },
        {
          $set: {
            enabled: true,
          },
          $unset: {
            failureReason: '',
            lastFailureAt: '',
          },
        },
      ),
    )
  }

  private providerFailureResult(
    device: PushDeviceDocument,
    code: PushDeliveryResult['code'],
    reason: string,
  ): PushDeliveryResult {
    return {
      code,
      appId: device.appId,
      recipientId: device.recipientId,
      deviceId: device.deviceId,
      provider: device.provider,
      providerToken: device.providerToken,
      providerReason: reason,
    }
  }

  private findAppConfig(appId: string) {
    const pushConfig = this.configService.get<PushConfig>('push')
    return pushConfig?.apps.find((item) => item.appId === appId)
  }

  private getAppConfig(appId: string) {
    const app = this.findAppConfig(appId)
    if (!app) {
      throw new Error(`Unknown push app: ${appId}`)
    }

    return app
  }

  private async execQuery<T>(
    query: T | { exec: () => Promise<T> },
  ): Promise<T> {
    if (query && typeof (query as any).exec === 'function') {
      return (query as any).exec()
    }

    return query as T
  }
}
