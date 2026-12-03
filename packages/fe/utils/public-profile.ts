import type { UserResponseDto } from '@server/modules/user/dto/user.response.dto'
import { normalizeCursorEasterEggValue } from '@utils/cursor-easter-egg'

const MAX_PROFILE_UID_LENGTH = 128
const VALID_PROFILE_UID_PATTERN = /^[^\s/\\?#%]{1,128}$/

/**
 * Extracts and validates a single `uid` route parameter for public profile pages.
 */
export function parseProfileUidParam(
  rawUid: string | string[] | undefined,
): string | null {
  let candidate: string | undefined

  if (typeof rawUid === 'string') {
    candidate = rawUid
  } else if (Array.isArray(rawUid)) {
    if (rawUid.length !== 1) {
      return null
    }
    candidate = rawUid[0]
  } else {
    return null
  }

  if (typeof candidate !== 'string') {
    return null
  }

  const trimmed = candidate.trim()
  if (
    !trimmed ||
    trimmed.length > MAX_PROFILE_UID_LENGTH ||
    trimmed === '.' ||
    trimmed === '..' ||
    !VALID_PROFILE_UID_PATTERN.test(trimmed)
  ) {
    return null
  }

  return trimmed
}

/**
 * Builds the fallback redirect destination to the user's own profile route.
 */
export function buildOwnProfileRedirectDestination(
  locale: string | undefined,
  query: Record<string, string | string[] | undefined> = {},
): string {
  const basePath = locale === 'cn' ? '/cn/sso/profile' : '/sso/profile'
  const params = new URLSearchParams()

  const rawSource = Array.isArray(query.source) ? query.source[0] : query.source
  if (typeof rawSource === 'string' && rawSource.trim()) {
    params.set('source', rawSource.trim())
  }

  const rawCursor = Array.isArray(query.cursor) ? query.cursor[0] : query.cursor
  if (typeof rawCursor === 'string') {
    const normalizedCursor = normalizeCursorEasterEggValue(rawCursor)
    if (normalizedCursor) {
      params.set('cursor', normalizedCursor)
    }
  }

  const search = params.toString()
  return search ? `${basePath}?${search}` : basePath
}

/**
 * Computes ownership, editing permissions, displayed user data, and login redirect behavior.
 */
export function resolveProfileViewState({
  currentUser,
  targetProfile,
}: {
  currentUser?: UserResponseDto | null
  targetProfile?: UserResponseDto | null
}) {
  const isPublicUidRoute = Boolean(targetProfile)
  const isOwnProfile = isPublicUidRoute
    ? Boolean(
        currentUser &&
          targetProfile &&
          currentUser.userId === targetProfile.userId,
      )
    : Boolean(currentUser)
  const canEdit = isOwnProfile && Boolean(currentUser)
  const displayedUser = isOwnProfile
    ? currentUser ?? null
    : targetProfile ?? null
  const shouldRedirectToLogin = !isPublicUidRoute

  return {
    isPublicUidRoute,
    isOwnProfile,
    canEdit,
    displayedUser,
    shouldRedirectToLogin,
  }
}

/**
 * Builds the public profile path for a valid user ID under the active locale.
 */
export function buildPublicProfileHref(
  userId: string | undefined,
  locale?: string,
): string | null {
  const validUid = parseProfileUidParam(userId)
  if (!validUid) {
    return null
  }
  const encodedUid = encodeURIComponent(validUid)
  return locale === 'cn'
    ? `/cn/sso/profile/${encodedUid}`
    : `/sso/profile/${encodedUid}`
}

/**
 * Resolves the target user ID when opening a profile card is permitted.
 */
export function resolveProfileCardUserId({
  userId,
  user,
  anonymous,
  disableProfileCard,
}: {
  userId?: string
  user?: Pick<UserResponseDto, 'userId'> | null
  anonymous?: boolean
  disableProfileCard?: boolean
}): string | null {
  if (disableProfileCard || anonymous) {
    return null
  }
  return parseProfileUidParam(userId ?? user?.userId)
}
