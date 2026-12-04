import path from 'path'
import { Module } from '@nestjs/common'
import { ConfigModule, ConfigService } from '@nestjs/config'
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core'
import { JwtModule } from '@nestjs/jwt'
import { MongooseModule } from '@nestjs/mongoose'
import { ThrottlerModule } from '@nestjs/throttler'
import { HeaderResolver, I18nModule } from 'nestjs-i18n'
import { AppController } from './app.controller'
import { AppService } from './app.service'
import config from './config'
import { RedisThrottlerStorage } from './config/rate-limit/redis-throttler.storage'
import { AuthGuard } from './guards/auth.guard'
import { CustomThrottleGuard } from './guards/throttle'
import { StructuredResponseInterceptor } from './interceptors/response/structured-response'
import { AnalyticsModule } from './modules/analytics/analytics.module'
import { AuthModule } from './modules/auth/auth.module'
import { BarkModule } from './modules/bark/bark.module'
import { BlogModule } from './modules/blog/blog.module'
import { OssModule } from './modules/oss/oss.module'
import { PermissionsModule } from './modules/permissions/permissions.module'
import { PushModule } from './modules/push/push.module'
import { ShortLinkModule } from './modules/shortlink/shortlink.module'
import { TrashModule } from './modules/trash/trash.module'
import { UCPModule } from './modules/ucp/ucp.module'
import { UserModule } from './modules/user/user.module'
import { WalkcalcModule } from './modules/walkcalc/walkcalc.module'

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: Object.values(config),
    }),
    MongooseModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: async (configService: ConfigService) => ({
        uri: configService.get<string>('database.uri'),
        ...configService.get('database.options'),
        dbName: configService.get<string>('database.dbName'),
      }),
      inject: [ConfigService],
    }),
    JwtModule.registerAsync({
      imports: [ConfigModule],
      useFactory: async (configService: ConfigService) => ({
        secret: configService.get('auth.jwt.secret'),
        signOptions: {
          expiresIn: configService.get('auth.jwt.accessExpiresIn') as any,
        },
      }),
      inject: [ConfigService],
    }),
    ThrottlerModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const throttlers = [
          {
            ttl: configService.get('rateLimit.ttl') ?? 60000,
            limit: configService.get('rateLimit.limit') ?? 10,
          },
        ]
        const redisUrl = configService.get<string>('rateLimit.redisUrl')
        if (!redisUrl) {
          return throttlers
        }

        return {
          throttlers,
          storage: new RedisThrottlerStorage(redisUrl),
        }
      },
    }),
    I18nModule.forRoot({
      fallbackLanguage: 'cn',
      loaderOptions: {
        path: path.join(__dirname, '/i18n/'),
        watch: true,
      },
      resolvers: [new HeaderResolver(['x-locale'])],
    }),
    /** Global Modules */
    UserModule,
    BarkModule,
    /** General Modules */
    AuthModule,
    PermissionsModule,
    OssModule,
    PushModule,
    BlogModule,
    ShortLinkModule,
    UCPModule,
    TrashModule,
    WalkcalcModule,
    AnalyticsModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    {
      provide: APP_GUARD,
      useClass: AuthGuard,
    },
    {
      provide: APP_GUARD,
      useClass: CustomThrottleGuard,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: StructuredResponseInterceptor,
    },
  ],
})
export class AppModule {}
