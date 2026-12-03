import {
  Avatar as AvatarComponent,
  AvatarFallback,
} from '@/components/ui/avatar'
import { cn } from '@/lib/utils'
import type { UserResponseDto } from '@server/modules/user/dto/user.response.dto'
import { getImageUrlMeta } from '@utils/image-core.cjs'
import { resolveProfileCardUserId } from '@utils/public-profile'
import { UserRound } from 'lucide-react'
import React, { useMemo, useState } from 'react'
import { PhotoSwipeImageTrigger } from './PhotoSwipeImageTrigger'
import { SiteImage } from './SiteImage'
import { UserProfileLink } from './UserProfileLink'

export interface IAvatar {
  user?: InstanceType<typeof UserResponseDto>
  borderWidth?: number
  className?: string
  width?: number
  disableProfileCard?: boolean
  previewOnClick?: boolean
}

const COLOR_PALLETTE = [
  '#ffc800',
  '#f6992d',
  '#ed6a5a',
  '#a75a5a',
  '#60495a',
  '#4c7680',
  '#38a3a5',
  '#7dba60',
  '#c2d11b',
]

function AvatarPhoto({
  src,
  width,
  onDimensions,
}: {
  src: string
  width: number
  onDimensions?: (dimensions: {
    src: string
    width: number
    height: number
  }) => void
}) {
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null)
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  return (
    <>
      <SiteImage
        src={src}
        alt=""
        fill
        sizes={`${width}px`}
        className="object-cover !m-0"
        onLoad={(event) => {
          setLoadedSrc(src)
          const { naturalWidth, naturalHeight } = event.currentTarget
          if (naturalWidth > 0 && naturalHeight > 0) {
            onDimensions?.({
              src,
              width: naturalWidth,
              height: naturalHeight,
            })
          }
        }}
        onError={() => setFailedSrc(src)}
      />
      {(failedSrc === src || (loadedSrc !== src && !getImageUrlMeta(src))) && (
        <AvatarFallback delayMs={300} className="animate-pulse">
          <div className="w-full h-full bg-neutral-200 dark:bg-neutral-800" />
        </AvatarFallback>
      )}
    </>
  )
}

const getIdxFromString = (str: string) => {
  return (
    str.split('').reduce((acc, char) => {
      return acc + char.charCodeAt(0)
    }, 0) % COLOR_PALLETTE.length
  )
}

const Avatar: React.FC<IAvatar> = (props) => {
  const {
    user,
    className,
    borderWidth = 2,
    width = 36,
    disableProfileCard = false,
    previewOnClick = false,
  } = props

  const [naturalDimensions, setNaturalDimensions] = useState<{
    src: string
    width: number
    height: number
  } | null>(null)

  const avatarSrc = user?.profile.avatar
  const matchedDims =
    avatarSrc && naturalDimensions?.src === avatarSrc
      ? naturalDimensions
      : undefined

  const subComponent = useMemo(() => {
    if (avatarSrc) {
      return (
        <AvatarPhoto
          src={avatarSrc}
          width={width}
          onDimensions={setNaturalDimensions}
        />
      )
    }

    if (user && !avatarSrc) {
      return (
        <div
          className={
            'w-full h-full flex items-center justify-center text-neutral-100 '
          }
          style={{
            fontSize: `${width * 0.5}px`,
            backgroundColor:
              COLOR_PALLETTE[getIdxFromString(user.profile.name)],
          }}
        >
          {user.profile.name.slice(0, 1).toUpperCase()}
        </div>
      )
    }

    return (
      <AvatarFallback delayMs={500}>
        <UserRound className="w-[60%] h-[60%]" />
      </AvatarFallback>
    )
  }, [avatarSrc, user, width])

  const avatarElement = (
    <AvatarComponent
      className={cn(className, 'border-neutral-200 dark:border-neutral-800')}
      style={{
        width: `${width}px`,
        height: `${width}px`,
        borderWidth: `${borderWidth}px`,
      }}
    >
      {subComponent}
    </AvatarComponent>
  )

  if (previewOnClick && avatarSrc) {
    return (
      <PhotoSwipeImageTrigger
        src={avatarSrc}
        width={matchedDims?.width}
        height={matchedDims?.height}
        className="inline-flex shrink-0 rounded-full"
      >
        {avatarElement}
      </PhotoSwipeImageTrigger>
    )
  }

  if (
    !previewOnClick &&
    !disableProfileCard &&
    resolveProfileCardUserId({ user })
  ) {
    return (
      <UserProfileLink
        user={user}
        className="inline-flex shrink-0 rounded-full"
      >
        {avatarElement}
      </UserProfileLink>
    )
  }

  return avatarElement
}

export default Avatar
