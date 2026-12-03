import { cn } from '@/lib/utils'
import type { UserResponseDto } from '@server/modules/user/dto/user.response.dto'
import {
  buildPublicProfileHref,
  resolveProfileCardUserId,
} from '@utils/public-profile'
import { useRouter } from 'next/router'
import React from 'react'

export interface UserProfileLinkProps {
  userId?: string
  user?: Pick<UserResponseDto, 'userId'> | null
  anonymous?: boolean
  disableProfileCard?: boolean
  className?: string
  linkClassName?: string
  stopPropagation?: boolean
  children: React.ReactNode
}

/**
 * Wraps user identity elements with a new-tab public profile link when allowed.
 */
export const UserProfileLink: React.FC<UserProfileLinkProps> = ({
  userId,
  user,
  anonymous,
  disableProfileCard = false,
  className,
  linkClassName,
  stopPropagation = false,
  children,
}) => {
  const router = useRouter()
  const targetUserId = resolveProfileCardUserId({
    userId,
    user,
    anonymous,
    disableProfileCard,
  })
  const href = targetUserId
    ? buildPublicProfileHref(targetUserId, router?.locale)
    : null

  if (!href) {
    return <span className={className}>{children}</span>
  }

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={stopPropagation ? (e) => e.stopPropagation() : undefined}
      className={cn(
        'not-prose cursor-pointer no-underline',
        className,
        linkClassName,
      )}
    >
      {children}
    </a>
  )
}

export default UserProfileLink
