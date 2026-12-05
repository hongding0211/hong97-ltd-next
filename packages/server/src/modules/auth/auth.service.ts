import {
  createHash,
  createHmac,
  createPublicKey,
  randomBytes,
  timingSafeEqual,
  verify as verifySignature,
} from 'crypto'
import type { JsonWebKey } from 'crypto'
import { Injectable, UnauthorizedException } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { JwtService } from '@nestjs/jwt'
import { InjectModel } from '@nestjs/mongoose'
import axios from 'axios'
import * as bcrypt from 'bcrypt'
import type { CookieOptions, Request, Response } from 'express'
import { Model } from 'mongoose'
import { v4 as uuidv4 } from 'uuid'
import { GeneralException } from '../../exceptions/general-exceptions'
import { ServiceResponse } from '../../interceptors/response/types'
import { parseJwtExpiresInToMs } from '../../utils/time-parser'
import {
  PushDevice,
  PushDeviceDocument,
} from '../push/schema/push-device.schema'
import { User, UserDocument } from '../user/schema/user.schema'
import { UserService } from '../user/user.service'
import {
  WalkcalcGroup,
  WalkcalcGroupDocument,
  WalkcalcParticipant,
  WalkcalcParticipantDocument,
  WalkcalcParticipantProjection,
  WalkcalcParticipantProjectionDocument,
  WalkcalcRecord,
  WalkcalcRecordDocument,
} from '../walkcalc/schema/walkcalc-group.schema'
import {
  ApiTokenResponseDto,
  CreateApiTokenDto,
  CreateApiTokenResponseDto,
} from './dto/api-token.dto'
import { AppleNativeLoginDto } from './dto/apple-native-login.dto'
import { HasLocalAuthResponseDto } from './dto/hasLocalAuth.dto'
import {
  LocalLoginDto,
  LoginDto,
  OAuthLoginDto,
  PhoneLoginDto,
} from './dto/login.dto'
import { ModifyPasswordDto } from './dto/modify-password.dto'
import {
  RefreshTokenDto,
  RefreshTokenRequestDto,
} from './dto/refresh-token-dto'
import {
  LocalRegisterDto,
  OAuthRegisterDto,
  PhoneRegisterDto,
  RegisterDto,
} from './dto/register.dto'
import { UpdateProfileDto } from './dto/update-profile.dto'
import { ApiToken, ApiTokenDocument } from './schema/api-token.schema'
import {
  RefreshSession,
  RefreshSessionDocument,
} from './schema/refresh-session.schema'

interface GithubOAuthConfig {
  clientId: string
  clientSecret: string
  callbackUrl: string
  frontendUrl: string
}

interface GithubOAuthState {
  redirect: string
  nonce: string
  exp: number
}

interface GithubAccessTokenResponse {
  access_token?: string
  token_type?: string
  scope?: string
  error?: string
  error_description?: string
}

interface GithubUserResponse {
  id: number
  login: string
  name?: string | null
  avatar_url?: string | null
  html_url?: string | null
  email?: string | null
}

interface GithubEmailResponse {
  email: string
  primary: boolean
  verified: boolean
  visibility?: string | null
}

interface GithubProfile {
  githubId: string
  login: string
  name?: string
  avatarUrl?: string
  htmlUrl?: string
  email?: string
}

interface AppleJwk {
  kid: string
  kty: string
  alg: string
  use: string
  n: string
  e: string
}

interface AppleIdentityPayload {
  iss?: string
  aud?: string | string[]
  exp?: number
  sub?: string
  email?: string
  nonce?: string
}

interface AppleProfile {
  subject: string
  email?: string
  name?: string
}

@Injectable()
export class AuthService {
  private appleJwksCache?: { expiresAt: number; keys: AppleJwk[] }

  constructor(
    @InjectModel(ApiToken.name) private apiTokenModel: Model<ApiTokenDocument>,
    @InjectModel(User.name) private userModel: Model<UserDocument>,
    @InjectModel(RefreshSession.name)
    private refreshSessionModel: Model<RefreshSessionDocument>,
    @InjectModel(PushDevice.name)
    private pushDeviceModel: Model<PushDeviceDocument>,
    @InjectModel(WalkcalcGroup.name)
    private walkcalcGroupModel: Model<WalkcalcGroupDocument>,
    @InjectModel(WalkcalcParticipant.name)
    private walkcalcParticipantModel: Model<WalkcalcParticipantDocument>,
    @InjectModel(WalkcalcParticipantProjection.name)
    private walkcalcProjectionModel: Model<WalkcalcParticipantProjectionDocument>,
    @InjectModel(WalkcalcRecord.name)
    private walkcalcRecordModel: Model<WalkcalcRecordDocument>,
    private jwtService: JwtService,
    private configService: ConfigService,
    private userService: UserService,
  ) {}

  async register(registerDto: RegisterDto) {
    const { type, credentials } = registerDto

    switch (type) {
      case 'local':
        return this.registerWithLocal(credentials as LocalRegisterDto)
      case 'phone':
        return this.registerWithPhone(credentials as PhoneRegisterDto)
      case 'github':
        return this.registerWithOAuth(credentials as OAuthRegisterDto)
      default:
        throw new GeneralException('auth.invalidRegisterType')
    }
  }

  private async registerWithLocal(credentials: LocalRegisterDto) {
    const { email, phoneNumber, password, profile } = credentials

    if (!email && !phoneNumber) {
      throw new GeneralException('auth.emailOrPhoneRequired')
    }

    if (password.length < 6) {
      throw new GeneralException('auth.passwordTooShort')
    }

    // 检查邮箱是否已存在
    if (email) {
      const existingEmail = await this.userModel.findOne({
        'authData.local.email': email,
      })
      if (existingEmail) {
        throw new GeneralException('auth.emailExists')
      }
    }

    // 检查手机号是否已存在
    if (phoneNumber) {
      const existingPhone = await this.userModel.findOne({
        'authData.local.phoneNumber': phoneNumber,
      })
      if (existingPhone) {
        throw new GeneralException('auth.phoneExists')
      }
    }

    const hashedPassword = await bcrypt.hash(password, 10)
    const user = new this.userModel({
      userId: uuidv4(),
      profile,
      authProviders: ['local'],
      authData: {
        local: {
          email,
          phoneNumber,
          passwordHash: hashedPassword,
        },
      },
      isActive: true,
    })

    await user.save()
    return this.userService.mapUserToResponse(user)
  }

  private async registerWithPhone(_credentials: PhoneRegisterDto) {
    throw new GeneralException('auth.phoneRegistrationNotImplemented')
  }

  private async registerWithOAuth(_credentials: OAuthRegisterDto) {
    throw new GeneralException('auth.oauthRegistrationNotImplemented')
  }

  async login(loginDto: LoginDto, res?: Response) {
    const { type, credentials } = loginDto

    switch (type) {
      case 'local':
        return this.loginWithLocal(credentials as LocalLoginDto, res)
      case 'phone':
        return this.loginWithPhone(credentials as PhoneLoginDto, res)
      case 'github':
        return this.loginWithOAuth(credentials as OAuthLoginDto, res)
      default:
        throw new GeneralException('auth.invalidLoginType')
    }
  }

  async loginWithAppleNative(
    appleLoginDto: AppleNativeLoginDto,
    res?: Response,
  ) {
    const appleProfile = await this.verifyAppleNativeCredential(appleLoginDto)
    const user = await this.upsertAppleUser(appleProfile)
    return this.issueLoginSession(user, res)
  }

  getGithubAuthorizationRedirect(redirect?: string): string {
    const config = this.getGithubOAuthConfig()
    if (!this.isGithubOAuthConfigured(config)) {
      return this.getOAuthFailureRedirect('config')
    }

    const url = new URL('https://github.com/login/oauth/authorize')
    url.searchParams.set('client_id', config.clientId)
    url.searchParams.set('redirect_uri', config.callbackUrl)
    url.searchParams.set('scope', 'read:user user:email')
    url.searchParams.set('state', this.createOAuthState(redirect))
    return url.toString()
  }

  async handleGithubCallback(
    params: { code?: string; state?: string; error?: string },
    res?: Response,
  ): Promise<string> {
    if (params.error || !params.code || !params.state) {
      return this.getOAuthFailureRedirect(params.error || 'invalid_callback')
    }

    const state = this.verifyOAuthState(params.state)
    if (!state) {
      return this.getOAuthFailureRedirect('invalid_state')
    }

    const config = this.getGithubOAuthConfig()
    if (!this.isGithubOAuthConfigured(config)) {
      return this.getOAuthFailureRedirect('config')
    }

    try {
      const githubAccessToken = await this.exchangeGithubCode(
        params.code,
        config,
      )
      const githubProfile = await this.fetchGithubProfile(githubAccessToken)
      const user = await this.upsertGithubUser(githubProfile)
      const session = await this.issueLoginSession(user, res)
      return this.getLoginDestination(state.redirect, session)
    } catch {
      return this.getOAuthFailureRedirect('github')
    }
  }

  private getAccessTokenExpiresIn(): string {
    return (
      this.configService.get<string>('auth.jwt.accessExpiresIn') ||
      this.configService.get<string>('auth.jwt.expiresIn') ||
      '15m'
    )
  }

  private getRefreshTokenExpiresIn(): string {
    return this.configService.get<string>('auth.jwt.refreshExpiresIn') || '30d'
  }

  private getAccessCookieName(): string {
    return (
      this.configService.get<string>('auth.cookies.accessTokenName') ||
      'accessToken'
    )
  }

  private getRefreshCookieName(): string {
    return (
      this.configService.get<string>('auth.cookies.refreshTokenName') ||
      'refreshToken'
    )
  }

  private getLegacyCookieName(): string {
    return (
      this.configService.get<string>('auth.cookies.legacyTokenName') || 'token'
    )
  }

  private getGithubOAuthConfig(): GithubOAuthConfig {
    return {
      clientId: this.configService.get<string>('auth.github.clientId') || '',
      clientSecret:
        this.configService.get<string>('auth.github.clientSecret') || '',
      callbackUrl:
        this.configService.get<string>('auth.github.callbackUrl') || '',
      frontendUrl: this.getFrontendUrl(),
    }
  }

  private getAppleAudiences(): string[] {
    const configured =
      this.configService.get<string[]>('auth.apple.audiences') || []
    return configured.length
      ? configured
      : ['ltd.hong97.walkcalc', 'ltd.hong97.canieat']
  }

  private getFrontendUrl(): string {
    const frontendUrl =
      this.configService.get<string>('auth.frontendUrl') ||
      process.env.FRONTEND_URL ||
      'http://localhost:3000'
    return frontendUrl.replace(/\/+$/, '')
  }

  private isGithubOAuthConfigured(config: GithubOAuthConfig): boolean {
    return Boolean(config.clientId && config.clientSecret && config.callbackUrl)
  }

  private getOAuthStateSecret(): string {
    return (
      this.configService.get<string>('auth.jwt.secret') ||
      process.env.JWT_SECRET ||
      'your-secret-key'
    )
  }

  private createOAuthState(redirect?: string): string {
    const payload: GithubOAuthState = {
      redirect: this.resolveFrontendRedirect(redirect),
      nonce: randomBytes(16).toString('base64url'),
      exp: Date.now() + 10 * 60 * 1000,
    }
    const payloadPart = Buffer.from(JSON.stringify(payload)).toString(
      'base64url',
    )
    const signaturePart = this.signOAuthState(payloadPart)
    return `${payloadPart}.${signaturePart}`
  }

  private verifyOAuthState(state: string): GithubOAuthState | null {
    const [payloadPart, signaturePart] = state.split('.')
    if (!payloadPart || !signaturePart) {
      return null
    }

    const expectedSignature = this.signOAuthState(payloadPart)
    const signatureBuffer = Buffer.from(signaturePart)
    const expectedSignatureBuffer = Buffer.from(expectedSignature)
    if (
      signatureBuffer.length !== expectedSignatureBuffer.length ||
      !timingSafeEqual(signatureBuffer, expectedSignatureBuffer)
    ) {
      return null
    }

    try {
      const payload = JSON.parse(
        Buffer.from(payloadPart, 'base64url').toString('utf8'),
      ) as GithubOAuthState
      if (!payload.exp || payload.exp < Date.now()) {
        return null
      }
      return payload
    } catch {
      return null
    }
  }

  private signOAuthState(payloadPart: string): string {
    return createHmac('sha256', this.getOAuthStateSecret())
      .update(payloadPart)
      .digest('base64url')
  }

  private resolveFrontendRedirect(redirect?: string): string {
    const frontendUrl = this.getFrontendUrl()
    if (!redirect) {
      return frontendUrl
    }

    try {
      const targetUrl = new URL(redirect, frontendUrl)
      if (
        !this.isAllowedFrontendRedirect(targetUrl) &&
        !this.isAllowedAppRedirect(targetUrl)
      ) {
        return frontendUrl
      }
      return targetUrl.toString()
    } catch {
      return frontendUrl
    }
  }

  private isAllowedFrontendRedirect(url: URL): boolean {
    const frontendUrl = new URL(this.getFrontendUrl())
    const allowedOrigins = new Set([
      frontendUrl.origin,
      ...this.getLoopbackOriginAliases(frontendUrl),
      ...this.getConfiguredRedirectOrigins(),
    ])

    return allowedOrigins.has(url.origin)
  }

  private getLoopbackOriginAliases(url: URL): string[] {
    if (url.protocol !== 'http:') {
      return []
    }
    if (url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') {
      return []
    }

    const aliasHost = url.hostname === 'localhost' ? '127.0.0.1' : 'localhost'
    const alias = new URL(url.toString())
    alias.hostname = aliasHost
    return [alias.origin]
  }

  private getConfiguredRedirectOrigins(): string[] {
    const configuredOrigins =
      this.configService.get<string>('auth.allowedRedirectOrigins') ||
      process.env.AUTH_ALLOWED_REDIRECT_ORIGINS

    return configuredOrigins
      ? configuredOrigins
          .split(',')
          .map((origin) => origin.trim())
          .filter(Boolean)
          .flatMap((origin) => {
            try {
              return [new URL(origin).origin]
            } catch {
              return []
            }
          })
      : []
  }

  private isAllowedAppRedirect(url: URL): boolean {
    const defaultSchemes = ['walkingcalc:', 'exp:']
    const configuredSchemes =
      this.configService.get<string>('auth.allowedRedirectSchemes') ||
      process.env.AUTH_ALLOWED_REDIRECT_SCHEMES
    const allowedSchemes = configuredSchemes
      ? configuredSchemes
          .split(',')
          .map((scheme) => scheme.trim())
          .filter(Boolean)
          .map((scheme) => (scheme.endsWith(':') ? scheme : `${scheme}:`))
      : defaultSchemes

    return allowedSchemes.includes(url.protocol)
  }

  private shouldPassTokensToRedirect(url: URL): boolean {
    const isInternalCallback =
      this.isAllowedFrontendRedirect(url) && url.pathname === '/auth/callback'

    return this.isAllowedAppRedirect(url) || isInternalCallback
  }

  getLoginDestination(
    requestedRedirect: string,
    session: { accessToken: string; refreshToken: string },
  ) {
    const redirect = this.resolveFrontendRedirect(requestedRedirect)
    const redirectUrl = new URL(redirect)
    if (!this.shouldPassTokensToRedirect(redirectUrl)) {
      return redirect
    }
    redirectUrl.hash = new URLSearchParams({
      accessToken: session.accessToken,
      refreshToken: session.refreshToken,
    }).toString()
    return redirectUrl.toString()
  }

  private getOAuthFailureRedirect(reason: string): string {
    const url = new URL('/sso/login', this.getFrontendUrl())
    url.searchParams.set('github_error', reason)
    return url.toString()
  }

  private async verifyAppleNativeCredential(
    dto: AppleNativeLoginDto,
  ): Promise<AppleProfile> {
    const payload = await this.verifyAppleIdentityToken(dto.identityToken)
    const audiences = this.getAppleAudiences()
    const tokenAudiences = Array.isArray(payload.aud)
      ? payload.aud
      : payload.aud
        ? [payload.aud]
        : []

    if (
      payload.iss !== 'https://appleid.apple.com' ||
      !payload.sub ||
      !payload.exp ||
      payload.exp * 1000 <= Date.now() ||
      !tokenAudiences.some((audience) => audiences.includes(audience))
    ) {
      throw new UnauthorizedException('Invalid Apple identity token')
    }

    if (dto.nonce) {
      const expectedNonce = createHash('sha256').update(dto.nonce).digest('hex')
      if (payload.nonce !== expectedNonce) {
        throw new UnauthorizedException('Invalid Apple nonce')
      }
    }

    return {
      subject: payload.sub,
      email: payload.email,
      name: dto.fullName?.trim() || undefined,
    }
  }

  private async verifyAppleIdentityToken(
    identityToken: string,
  ): Promise<AppleIdentityPayload> {
    const parts = identityToken.split('.')
    if (parts.length !== 3) {
      throw new UnauthorizedException('Invalid Apple identity token')
    }

    const [encodedHeader, encodedPayload, encodedSignature] = parts
    const header = this.decodeJwtPart<{ kid?: string; alg?: string }>(
      encodedHeader,
    )
    if (header.alg !== 'RS256' || !header.kid) {
      throw new UnauthorizedException('Invalid Apple identity token')
    }

    const jwk = (await this.getAppleJwks()).find(
      (candidate) => candidate.kid === header.kid,
    )
    if (!jwk) {
      throw new UnauthorizedException('Unknown Apple signing key')
    }

    const publicKey = createPublicKey({
      key: jwk as unknown as JsonWebKey,
      format: 'jwk',
    })
    const signature = Buffer.from(encodedSignature, 'base64url')
    const signingInput = Buffer.from(`${encodedHeader}.${encodedPayload}`)
    const verified = verifySignature(
      'RSA-SHA256',
      signingInput,
      publicKey,
      signature,
    )
    if (!verified) {
      throw new UnauthorizedException('Invalid Apple identity token')
    }

    return this.decodeJwtPart<AppleIdentityPayload>(encodedPayload)
  }

  private decodeJwtPart<T>(encoded: string): T {
    try {
      return JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as T
    } catch {
      throw new UnauthorizedException('Invalid Apple identity token')
    }
  }

  private async getAppleJwks(): Promise<AppleJwk[]> {
    if (this.appleJwksCache && this.appleJwksCache.expiresAt > Date.now()) {
      return this.appleJwksCache.keys
    }

    const response = await axios.get<{ keys: AppleJwk[] }>(
      'https://appleid.apple.com/auth/keys',
    )
    this.appleJwksCache = {
      keys: response.data.keys,
      expiresAt: Date.now() + 60 * 60 * 1000,
    }
    return response.data.keys
  }

  private generateAccessToken(user: UserDocument): string {
    if (!user.userId) {
      throw new UnauthorizedException('User ID not found')
    }

    const payload = { sub: user.userId }
    return this.jwtService.sign(payload, {
      expiresIn: this.getAccessTokenExpiresIn() as any,
    })
  }

  private getCookieOptions(expiresIn: string, path = '/'): CookieOptions {
    const sameSite =
      this.configService.get<'strict' | 'lax' | 'none'>(
        'auth.cookies.sameSite',
      ) || 'lax'

    return {
      httpOnly: true,
      secure:
        this.configService.get<boolean>('auth.cookies.secure') ||
        process.env.NODE_ENV === 'production',
      sameSite,
      maxAge: parseJwtExpiresInToMs(expiresIn),
      path,
    }
  }

  private getClearCookieOptions(path = '/'): CookieOptions {
    const sameSite =
      this.configService.get<'strict' | 'lax' | 'none'>(
        'auth.cookies.sameSite',
      ) || 'lax'

    return {
      httpOnly: true,
      secure:
        this.configService.get<boolean>('auth.cookies.secure') ||
        process.env.NODE_ENV === 'production',
      sameSite,
      path,
    }
  }

  private setAccessTokenCookie(res: Response, accessToken: string): void {
    res.cookie(
      this.getAccessCookieName(),
      accessToken,
      this.getCookieOptions(this.getAccessTokenExpiresIn()),
    )
  }

  private setRefreshTokenCookie(res: Response, refreshToken: string): void {
    res.cookie(
      this.getRefreshCookieName(),
      refreshToken,
      this.getCookieOptions(this.getRefreshTokenExpiresIn()),
    )
  }

  private clearAuthCookies(res: Response): void {
    res.clearCookie(this.getAccessCookieName(), this.getClearCookieOptions())
    res.clearCookie(this.getRefreshCookieName(), this.getClearCookieOptions())
    res.clearCookie(this.getLegacyCookieName(), this.getClearCookieOptions())
  }

  private generateRefreshToken(sessionId = uuidv4()): string {
    return `${sessionId}.${randomBytes(32).toString('base64url')}`
  }

  private generateApiToken(): string {
    return `h97_${randomBytes(32).toString('base64url')}`
  }

  private hashRefreshToken(refreshToken: string): string {
    return createHash('sha256').update(refreshToken).digest('hex')
  }

  private hashApiToken(apiToken: string): string {
    return createHash('sha256').update(apiToken).digest('hex')
  }

  private safeHashEquals(a: string, b: string): boolean {
    const aBuffer = Buffer.from(a)
    const bBuffer = Buffer.from(b)
    if (aBuffer.length !== bBuffer.length) {
      return false
    }
    return timingSafeEqual(aBuffer, bBuffer)
  }

  private mapApiTokenToResponse(
    apiToken: ApiTokenDocument,
  ): ApiTokenResponseDto {
    return {
      tokenId: apiToken.tokenId,
      name: apiToken.name,
      tokenPrefix: apiToken.tokenPrefix,
      lastUsedAt: apiToken.lastUsedAt,
      createdAt: (apiToken as any).createdAt,
      updatedAt: (apiToken as any).updatedAt,
    }
  }

  private getRefreshSessionId(refreshToken: string): string {
    const [sessionId, tokenPart] = refreshToken.split('.')
    if (!sessionId || !tokenPart) {
      throw new UnauthorizedException('Invalid refresh token')
    }
    return sessionId
  }

  private getRefreshExpiresAt(): Date {
    return new Date(
      Date.now() + parseJwtExpiresInToMs(this.getRefreshTokenExpiresIn()),
    )
  }

  private async createRefreshSession(userId: string): Promise<string> {
    const refreshToken = this.generateRefreshToken()
    await this.refreshSessionModel.create({
      sessionId: this.getRefreshSessionId(refreshToken),
      userId,
      tokenHash: this.hashRefreshToken(refreshToken),
      expiresAt: this.getRefreshExpiresAt(),
      revokedAt: null,
      rotatedAt: null,
    })
    return refreshToken
  }

  private async extendRefreshSession(
    session: RefreshSessionDocument,
  ): Promise<void> {
    session.expiresAt = this.getRefreshExpiresAt()
    session.revokedAt = null
    await session.save()
  }

  private async revokeRefreshSession(
    session: RefreshSessionDocument,
  ): Promise<void> {
    if (!session.revokedAt) {
      session.revokedAt = new Date()
      await session.save()
    }
  }

  private extractRefreshToken(
    req?: Request,
    refreshTokenDto?: RefreshTokenRequestDto,
  ): string | undefined {
    return this.extractRefreshTokenCandidates(req, refreshTokenDto)[0]
  }

  private extractRefreshTokenCandidates(
    req?: Request,
    refreshTokenDto?: RefreshTokenRequestDto,
  ): string[] {
    const headerToken = req?.headers?.['x-refresh-token']
    return [
      refreshTokenDto?.refreshToken,
      Array.isArray(headerToken) ? headerToken[0] : headerToken,
      req?.cookies?.[this.getRefreshCookieName()],
    ].reduce<string[]>((tokens, token) => {
      if (token && !tokens.includes(token)) {
        tokens.push(token)
      }
      return tokens
    }, [])
  }

  private async validateRefreshSession(
    refreshToken?: string,
    opts: { revokeOnMismatch?: boolean } = {},
  ): Promise<RefreshSessionDocument> {
    if (!refreshToken) {
      throw new UnauthorizedException('No refresh token provided')
    }

    const sessionId = this.getRefreshSessionId(refreshToken)
    const session = await this.refreshSessionModel.findOne({ sessionId })

    if (!session || session.revokedAt || session.expiresAt <= new Date()) {
      throw new UnauthorizedException('Invalid or expired refresh token')
    }

    if (
      !this.safeHashEquals(
        session.tokenHash,
        this.hashRefreshToken(refreshToken),
      )
    ) {
      if (opts.revokeOnMismatch ?? true) {
        await this.revokeRefreshSession(session)
      }
      throw new UnauthorizedException('Invalid refresh token')
    }

    return session
  }

  private async validateRefreshSessionFromCandidates(
    refreshTokens: string[],
  ): Promise<{
    session: RefreshSessionDocument
    refreshToken: string
  }> {
    if (refreshTokens.length <= 1) {
      return {
        session: await this.validateRefreshSession(refreshTokens[0]),
        refreshToken: refreshTokens[0],
      }
    }

    for (const refreshToken of refreshTokens) {
      try {
        return {
          session: await this.validateRefreshSession(refreshToken, {
            revokeOnMismatch: false,
          }),
          refreshToken,
        }
      } catch {
        // A native client can carry a stale body token while its cookie jar has
        // the valid token. Try every presented credential before treating the
        // request as invalid.
      }
    }

    return {
      session: await this.validateRefreshSession(refreshTokens[0]),
      refreshToken: refreshTokens[0],
    }
  }

  async issueLoginSession(user: UserDocument, res?: Response) {
    user.lastLoginAt = new Date()
    await user.save()

    const accessToken = this.generateAccessToken(user)
    const refreshToken = await this.createRefreshSession(user.userId)

    if (res) {
      res.clearCookie(this.getLegacyCookieName(), this.getClearCookieOptions())
      this.setAccessTokenCookie(res, accessToken)
      this.setRefreshTokenCookie(res, refreshToken)
    }

    return {
      accessToken,
      refreshToken,
      accessTokenExpiresIn: this.getAccessTokenExpiresIn(),
      refreshTokenExpiresIn: this.getRefreshTokenExpiresIn(),
      user: this.userService.mapUserToResponse(user),
    }
  }

  private async loginWithLocal(credentials: LocalLoginDto, res?: Response) {
    const { email, phoneNumber, password } = credentials

    if (!email && !phoneNumber) {
      throw new GeneralException('auth.emailOrPhoneRequired')
    }

    // 构建查询条件
    const query = email
      ? { 'authData.local.email': email }
      : { 'authData.local.phoneNumber': phoneNumber }

    const user = await this.userModel.findOne(query)

    if (!user || !user.authData?.local?.passwordHash) {
      throw new GeneralException('auth.userNotFound')
    }

    const isPasswordValid = await bcrypt.compare(
      password,
      user.authData.local.passwordHash,
    )

    if (!isPasswordValid) {
      throw new GeneralException('auth.wrongPassword')
    }

    return this.issueLoginSession(user, res)
  }

  private async loginWithPhone(_: PhoneLoginDto, _res?: Response) {
    throw new GeneralException('auth.phoneLoginNotImplemented')
  }

  private async loginWithOAuth(_: OAuthLoginDto, _res?: Response) {
    throw new GeneralException('auth.oauthLoginNotImplemented')
  }

  private async exchangeGithubCode(
    code: string,
    config: GithubOAuthConfig,
  ): Promise<string> {
    const response = await axios.post<GithubAccessTokenResponse>(
      'https://github.com/login/oauth/access_token',
      {
        client_id: config.clientId,
        client_secret: config.clientSecret,
        code,
        redirect_uri: config.callbackUrl,
      },
      {
        headers: {
          Accept: 'application/json',
        },
      },
    )

    if (response.data.error || !response.data.access_token) {
      throw new UnauthorizedException(
        response.data.error_description || 'GitHub OAuth token exchange failed',
      )
    }

    return response.data.access_token
  }

  private async fetchGithubProfile(
    accessToken: string,
  ): Promise<GithubProfile> {
    const headers = {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    }
    const [userResponse, emailsResponse] = await Promise.all([
      axios.get<GithubUserResponse>('https://api.github.com/user', {
        headers,
      }),
      axios
        .get<GithubEmailResponse[]>('https://api.github.com/user/emails', {
          headers,
        })
        .catch(() => ({ data: [] as GithubEmailResponse[] })),
    ])

    const primaryEmail = emailsResponse.data.find(
      (email) => email.primary && email.verified,
    )

    return {
      githubId: String(userResponse.data.id),
      login: userResponse.data.login,
      name: userResponse.data.name || undefined,
      avatarUrl: userResponse.data.avatar_url || undefined,
      htmlUrl: userResponse.data.html_url || undefined,
      email: primaryEmail?.email || userResponse.data.email || undefined,
    }
  }

  private async upsertGithubUser(
    profile: GithubProfile,
  ): Promise<UserDocument> {
    const githubAuthData = {
      githubId: profile.githubId,
      login: profile.login,
      name: profile.name,
      avatarUrl: profile.avatarUrl,
      htmlUrl: profile.htmlUrl,
      email: profile.email,
      lastSyncedAt: new Date(),
    }
    const existingUser = await this.userModel.findOne({
      'authData.github.githubId': profile.githubId,
    })

    if (existingUser) {
      existingUser.authData = {
        ...(existingUser.authData || {}),
        github: githubAuthData,
      }
      existingUser.authProviders = existingUser.authProviders || []
      if (!existingUser.authProviders.includes('github')) {
        existingUser.authProviders.push('github')
      }
      return existingUser
    }

    const user = new this.userModel({
      userId: uuidv4(),
      profile: {
        name: profile.name || profile.login,
        avatar: profile.avatarUrl,
      },
      authProviders: ['github'],
      authData: {
        github: githubAuthData,
      },
      isActive: true,
    })

    return user
  }

  private async upsertAppleUser(profile: AppleProfile): Promise<UserDocument> {
    const appleAuthData = {
      subject: profile.subject,
      email: profile.email,
      name: profile.name,
      lastSyncedAt: new Date(),
    }
    const existingUser = await this.userModel.findOne({
      'authData.apple.subject': profile.subject,
    })

    if (existingUser) {
      existingUser.authData = {
        ...(existingUser.authData || {}),
        apple: appleAuthData,
      }
      existingUser.authProviders = existingUser.authProviders || []
      if (!existingUser.authProviders.includes('apple')) {
        existingUser.authProviders.push('apple')
      }
      if (profile.name && !existingUser.profile?.name) {
        existingUser.profile = {
          ...(existingUser.profile || {}),
          name: profile.name,
        } as any
      }
      return existingUser
    }

    const fallbackName =
      profile.name || profile.email?.split('@')[0] || 'Apple User'
    const user = new this.userModel({
      userId: uuidv4(),
      profile: {
        name: fallbackName,
      },
      authProviders: ['apple'],
      authData: {
        apple: appleAuthData,
      },
      isActive: true,
    })

    return user
  }

  async info(userId: string) {
    const user = await this.userModel.findOne({ userId })
    if (!user) {
      throw new GeneralException('auth.userNotFound')
    }
    return {
      ...this.userService.mapUserToResponse(user),
      isAdmin: (await this.isAdmin(userId)).isAdmin || false,
    }
  }

  async publicProfile(userId: string) {
    const user = await this.userService.findPublicProfileById(userId)
    if (!user) {
      throw new GeneralException('auth.userNotFound')
    }
    return user
  }

  async refreshToken(
    req?: Request,
    res?: Response,
    refreshTokenDto?: RefreshTokenRequestDto,
  ): Promise<RefreshTokenDto> {
    const { session, refreshToken } =
      await this.validateRefreshSessionFromCandidates(
        this.extractRefreshTokenCandidates(req, refreshTokenDto),
      )
    const user = await this.userModel.findOne({ userId: session.userId })
    if (!user) {
      throw new UnauthorizedException('User not found')
    }

    const accessToken = this.generateAccessToken(user)
    await this.extendRefreshSession(session)

    if (res) {
      res.clearCookie(this.getLegacyCookieName(), this.getClearCookieOptions())
      this.setAccessTokenCookie(res, accessToken)
      this.setRefreshTokenCookie(res, refreshToken)
    }

    return {
      accessToken,
      refreshToken,
      accessTokenExpiresIn: this.getAccessTokenExpiresIn(),
      refreshTokenExpiresIn: this.getRefreshTokenExpiresIn(),
    }
  }

  async logout(req?: Request, res?: Response): Promise<Record<string, never>> {
    const refreshToken = this.extractRefreshToken(req)
    if (refreshToken) {
      try {
        const session = await this.validateRefreshSession(refreshToken)
        await this.revokeRefreshSession(session)
      } catch {
        // Logout is best-effort; stale refresh credentials should still be cleared.
      }
    }

    if (res) {
      this.clearAuthCookies(res)
    }

    return {}
  }

  async deleteAccount(
    userId: string,
    req?: Request,
    res?: Response,
  ): Promise<Record<string, never>> {
    const user = await this.userModel.findOne({ userId })
    if (!user) {
      throw new GeneralException('auth.userNotFound')
    }

    const deletedAccountId = '__deleted_account__'
    const deletedAccountName = 'Deleted account'
    const now = Date.now()
    const linkedParticipants = await this.walkcalcParticipantModel
      .find({ kind: 'user', userId })
      .exec()

    await Promise.all(
      linkedParticipants.map((participant) =>
        this.anonymizeWalkcalcParticipant(participant, deletedAccountName, now),
      ),
    )

    await Promise.all([
      this.refreshSessionModel.deleteMany({ userId }).exec(),
      this.apiTokenModel.deleteMany({ userId }).exec(),
      this.pushDeviceModel.deleteMany({ recipientId: userId }).exec(),
      this.walkcalcGroupModel
        .updateMany(
          { archivedUserIds: userId },
          { $pull: { archivedUserIds: userId } },
        )
        .exec(),
      this.walkcalcGroupModel
        .updateMany(
          { ownerUserId: userId },
          { $set: { ownerUserId: deletedAccountId, modifiedAt: now } },
        )
        .exec(),
      this.walkcalcGroupModel
        .updateMany(
          { deletedBy: userId },
          { $set: { deletedBy: deletedAccountId } },
        )
        .exec(),
      this.walkcalcRecordModel
        .updateMany(
          { createdBy: userId },
          { $set: { createdBy: deletedAccountId } },
        )
        .exec(),
      this.walkcalcRecordModel
        .updateMany(
          { updatedBy: userId },
          { $set: { updatedBy: deletedAccountId } },
        )
        .exec(),
      this.userModel.deleteOne({ userId }).exec(),
    ])

    if (req) {
      await this.logout(req, res)
    } else if (res) {
      this.clearAuthCookies(res)
    }

    return {}
  }

  private async anonymizeWalkcalcParticipant(
    participant: WalkcalcParticipantDocument,
    deletedAccountName: string,
    now: number,
  ): Promise<void> {
    const oldParticipantId = participant.participantId
    const replacementParticipantId = uuidv4()
    const groupCode = participant.groupCode
    const replaceArrayItem = (fieldName: string) => ({
      $map: {
        input: `$${fieldName}`,
        as: 'id',
        in: {
          $cond: [
            { $eq: ['$$id', oldParticipantId] },
            replacementParticipantId,
            '$$id',
          ],
        },
      },
    })

    await Promise.all([
      this.walkcalcParticipantModel
        .updateOne(
          { _id: participant._id },
          {
            $set: {
              participantId: replacementParticipantId,
              kind: 'tempUser',
              tempName: deletedAccountName,
              modifiedAt: now,
            },
            $unset: { userId: '' },
          },
        )
        .exec(),
      this.walkcalcProjectionModel
        .updateOne(
          { groupCode, participantId: oldParticipantId },
          {
            $set: {
              participantId: replacementParticipantId,
              kind: 'tempUser',
              modifiedAt: now,
            },
            $unset: { userId: '' },
          },
        )
        .exec(),
      this.walkcalcRecordModel
        .updateMany({ groupCode, involvedParticipantIds: oldParticipantId }, [
          {
            $set: {
              payerId: {
                $cond: [
                  { $eq: ['$payerId', oldParticipantId] },
                  replacementParticipantId,
                  '$payerId',
                ],
              },
              fromId: {
                $cond: [
                  { $eq: ['$fromId', oldParticipantId] },
                  replacementParticipantId,
                  '$fromId',
                ],
              },
              toId: {
                $cond: [
                  { $eq: ['$toId', oldParticipantId] },
                  replacementParticipantId,
                  '$toId',
                ],
              },
              participantIds: replaceArrayItem('participantIds'),
              involvedParticipantIds: replaceArrayItem(
                'involvedParticipantIds',
              ),
            },
          },
        ] as any)
        .exec(),
    ])
  }

  async createApiToken(
    userId: string,
    createApiTokenDto: CreateApiTokenDto,
  ): Promise<CreateApiTokenResponseDto> {
    const user = await this.userModel.findOne({ userId })
    if (!user) {
      throw new GeneralException('auth.userNotFound')
    }

    const tokenName = createApiTokenDto.name.trim()
    if (!tokenName) {
      throw new GeneralException('auth.apiTokenNameRequired')
    }

    const apiToken = this.generateApiToken()
    const token = await this.apiTokenModel.create({
      tokenId: uuidv4(),
      userId,
      name: tokenName,
      tokenHash: this.hashApiToken(apiToken),
      tokenPrefix: apiToken.slice(0, 12),
      lastUsedAt: null,
    })

    return {
      ...this.mapApiTokenToResponse(token),
      apiToken,
    }
  }

  async listApiTokens(userId: string): Promise<ApiTokenResponseDto[]> {
    const tokens = await this.apiTokenModel
      .find({ userId })
      .sort({ createdAt: -1 })
    return tokens.map((token) => this.mapApiTokenToResponse(token))
  }

  async deleteApiToken(
    userId: string,
    tokenId: string,
  ): Promise<Record<string, never>> {
    await this.apiTokenModel.deleteOne({ userId, tokenId })
    return {}
  }

  async validateApiToken(apiToken: string): Promise<string | undefined> {
    if (!apiToken.startsWith('h97_')) {
      return undefined
    }

    const tokenHash = this.hashApiToken(apiToken)
    const token = await this.apiTokenModel.findOne({ tokenHash })
    if (!token || !this.safeHashEquals(token.tokenHash, tokenHash)) {
      return undefined
    }

    token.lastUsedAt = new Date()
    await token.save()
    return token.userId
  }

  async updateProfile(userId: string, updateProfileDto: UpdateProfileDto) {
    const user = await this.userModel.findOne({ userId })
    if (!user) {
      throw new GeneralException('auth.userNotFound')
    }

    // Update profile fields
    if (updateProfileDto.name) {
      user.profile.name = updateProfileDto.name
    }
    if (updateProfileDto.avatar) {
      user.profile.avatar = updateProfileDto.avatar
    }
    if (updateProfileDto.birthday) {
      user.profile.birthday = updateProfileDto.birthday
    }
    if (updateProfileDto.gender) {
      user.profile.gender = updateProfileDto.gender
    }
    if (updateProfileDto.bio !== undefined && updateProfileDto.bio !== null) {
      user.profile.bio = updateProfileDto.bio
    }
    if (updateProfileDto.metadata) {
      user.profile.metadata = updateProfileDto.metadata
    }

    await user.save()
    return this.userService.mapUserToResponse(user)
  }

  async modifyPassword(userId: string, modifyPasswordDto: ModifyPasswordDto) {
    const { originalPassword, newPassword } = modifyPasswordDto

    if (newPassword.length < 6) {
      throw new GeneralException('auth.passwordTooShort')
    }

    if (!originalPassword || originalPassword === newPassword) {
      throw new GeneralException('auth.passwordCannotBeSameAsOriginalPassword')
    }

    const user = await this.userModel.findOne({ userId })

    if (!user || !user.authData?.local?.passwordHash) {
      throw new GeneralException('auth.userNotFound')
    }

    if (user.authProviders.indexOf('local') === -1) {
      throw new GeneralException('auth.userHasNoLocalAuth')
    }

    const isPasswordValid = await bcrypt.compare(
      originalPassword,
      user.authData.local.passwordHash,
    )

    if (!isPasswordValid) {
      throw new GeneralException('auth.wrongOldPassword')
    }

    await user.updateOne({
      'authData.local.passwordHash': await bcrypt.hash(newPassword, 10),
    })

    return this.userService.mapUserToResponse(user)
  }

  async hasLocalAuth(userId: string): ServiceResponse<HasLocalAuthResponseDto> {
    const user = await this.userModel.findOne({ userId })
    if (!user) {
      throw new GeneralException('auth.userNotFound')
    }
    return {
      hasLocalAuth: user.authProviders.includes('local'),
    }
  }

  async isAdmin(userId: string): ServiceResponse<{ isAdmin: boolean }> {
    const rootUsers = this.configService.get<string[]>('auth.rootUsers') || []
    return {
      isAdmin: rootUsers.includes(userId),
    }
  }
}
