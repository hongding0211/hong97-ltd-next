import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Req,
} from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { JwtService } from '@nestjs/jwt'
import { Throttle } from '@nestjs/throttler'
import type { Request } from 'express'
import { AnalyticsService } from './analytics.service'
import { CollectEventsDto } from './dto/collect-events.dto'

function extractClientIp(req: Request): string {
  const realIp = req.headers['x-real-ip']
  if (typeof realIp === 'string' && realIp.trim()) {
    return realIp.trim()
  }
  const forwardedFor = req.headers['x-forwarded-for']
  if (typeof forwardedFor === 'string' && forwardedFor.trim()) {
    return forwardedFor.split(',')[0].trim()
  }
  return req.ips?.[0] || req.ip || ''
}

@Controller('e')
export class AnalyticsController {
  constructor(
    private readonly analyticsService: AnalyticsService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
  ) {}

  @Post()
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @HttpCode(HttpStatus.NO_CONTENT)
  async collect(@Body() dto: CollectEventsDto, @Req() req: Request) {
    const userAgent =
      typeof req.headers['user-agent'] === 'string'
        ? req.headers['user-agent']
        : ''
    const host =
      typeof req.headers.host === 'string' ? req.headers.host : undefined
    const userId = await this.extractOptionalUserId(req)

    await this.analyticsService.enqueueBatch(dto, {
      ip: extractClientIp(req),
      userAgent,
      host,
      userId,
    })
  }

  private async extractOptionalUserId(
    req: Request,
  ): Promise<string | undefined> {
    const token = this.extractSessionToken(req)
    if (!token) {
      return undefined
    }
    try {
      const payload = await this.jwtService.verifyAsync<{ sub?: unknown }>(
        token,
        {
          secret: this.configService.get<string>('auth.jwt.secret'),
          // Best-effort attribution only (not authZ): keep attributing reads
          // while an HttpOnly SSO cookie is still present before next refresh.
          ignoreExpiration: true,
        },
      )
      if (typeof payload?.sub === 'string' && payload.sub.trim()) {
        return payload.sub.trim().slice(0, 64)
      }
    } catch {
      // Invalid/tampered tokens are silently treated as anonymous.
    }
    return undefined
  }

  private extractSessionToken(req: Request): string | undefined {
    const authHeader = req.headers.authorization
    if (typeof authHeader === 'string') {
      const [type, token] = authHeader.split(' ')
      if (type === 'Bearer' && token) {
        return token
      }
    }
    const accessCookieName =
      this.configService.get<string>('auth.cookies.accessTokenName') ||
      'accessToken'
    const cookieToken = req.cookies?.[accessCookieName]
    if (typeof cookieToken === 'string' && cookieToken.trim()) {
      return cookieToken.trim()
    }
    return undefined
  }
}
