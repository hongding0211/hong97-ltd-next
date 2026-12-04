import { Module } from '@nestjs/common'
import { MongooseModule } from '@nestjs/mongoose'
import { PushNotificationCatalog } from './catalog'
import { ApnsHttpClient } from './providers/apns-http-client'
import { ApnsPushProvider } from './providers/apns.provider'
import { PushSendController } from './push-send.controller'
import { PushTokenService } from './push-token.service'
import { PushController } from './push.controller'
import { PushService } from './push.service'
import { PushDevice, PushDeviceSchema } from './schema/push-device.schema'

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: PushDevice.name, schema: PushDeviceSchema },
    ]),
  ],
  controllers: [PushController, PushSendController],
  providers: [
    PushNotificationCatalog,
    ApnsHttpClient,
    ApnsPushProvider,
    PushTokenService,
    PushService,
  ],
  exports: [PushNotificationCatalog, PushTokenService, PushService],
})
export class PushModule {}
