import { registerAs } from '@nestjs/config'

export default registerAs('auth', () => ({
  jwt: {
    secret: process.env.JWT_SECRET || 'your-secret-key',
    expiresIn: process.env.JWT_EXPIRES_IN || '15m',
    accessExpiresIn:
      process.env.JWT_ACCESS_EXPIRES_IN || process.env.JWT_EXPIRES_IN || '15m',
    refreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '30d',
  },
  cookies: {
    accessTokenName: process.env.AUTH_ACCESS_COOKIE_NAME || 'accessToken',
    refreshTokenName: process.env.AUTH_REFRESH_COOKIE_NAME || 'refreshToken',
    legacyTokenName: 'token',
    sameSite: process.env.AUTH_COOKIE_SAME_SITE || 'lax',
    secure:
      process.env.AUTH_COOKIE_SECURE === 'true' ||
      process.env.NODE_ENV === 'production',
  },
  github: {
    clientId: process.env.GITHUB_CLIENT_ID || '',
    clientSecret: process.env.GITHUB_CLIENT_SECRET || '',
    callbackUrl: process.env.GITHUB_OAUTH_CALLBACK_URL || '',
  },
  apple: {
    audiences: (
      process.env.APPLE_SIGN_IN_AUDIENCES ||
      process.env.APPLE_CLIENT_ID ||
      process.env.IOS_BUNDLE_ID ||
      'ltd.hong97.walkcalc,ltd.hong97.canieat'
    )
      .split(',')
      .map((audience) => audience.trim())
      .filter(Boolean),
  },
  passkeys: {
    origin: process.env.AUTH_PASSKEY_ORIGIN,
    inviteCooldownSeconds: 30 * 24 * 60 * 60,
  },
  frontendUrl: process.env.FRONTEND_URL || 'http://localhost:3000',
  allowedRedirectOrigins: process.env.AUTH_ALLOWED_REDIRECT_ORIGINS,
  allowedRedirectSchemes: process.env.AUTH_ALLOWED_REDIRECT_SCHEMES,
  ignore: [
    '/auth/login',
    '/auth/passkeys/authenticate/options',
    '/auth/passkeys/authenticate/verify',
    '/auth/register',
    '/auth/logout',
    '/auth/refreshToken',
    '/auth/apple/native',
    '/auth/github',
    '/auth/github/callback',
    '/auth/public-profile/*',
    '/trash/detail/*',
    '/shortlink/redirect/*',
    '/e',
  ],
  softIgnore: [
    '/oss/requestUpload',
    '/blog/*',
    '/ucp/config/list',
    '/ucp/config/all',
    '/trash/like',
    '/trash/list',
    '/trash/comment/*',
    '/auth/isAdmin',
  ],
  rootUsers: process.env.ROOT_USERS ? process.env.ROOT_USERS.split(',') : [],
}))
