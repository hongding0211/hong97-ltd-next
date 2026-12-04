import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common'
import { Throttle } from '@nestjs/throttler'
import { UserId } from '../../decorators/user-id.decorator'
import { SendDirectPushDto } from './dto/send-direct-push.dto'
import { PushService } from './push.service'

function resolvePushRateLimit(envName: string, fallback: number): number {
  const raw = process.env[envName]
  if (!raw) {
    return fallback
  }
  const parsed = Number.parseInt(raw, 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

@Controller('push')
export class PushSendController {
  constructor(private readonly pushService: PushService) {}

  @Post('send')
  @HttpCode(HttpStatus.OK)
  @Throttle({
    default: {
      limit: () => resolvePushRateLimit('PUSH_SEND_RATE_LIMIT_MAX', 60),
      ttl: () => resolvePushRateLimit('PUSH_SEND_RATE_LIMIT_TTL', 60) * 1000,
    },
  })
  async sendDirectPush(
    @UserId() userId: string,
    @Body() dto: SendDirectPushDto,
  ) {
    return this.pushService.sendDirectPush(dto, userId)
  }
}
