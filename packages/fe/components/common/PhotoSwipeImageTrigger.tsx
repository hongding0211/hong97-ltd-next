import { cn } from '@/lib/utils'
import { getImageUrlMeta } from '@utils/image-core.cjs'
import photoswipe from 'photoswipe'
import PhotoSwipeLightbox from 'photoswipe/lightbox'
import React, { useEffect, useMemo, useRef } from 'react'

export const SITE_PHOTOSWIPE_OPTIONS = {
  zoom: false,
  close: false,
  arrowPrev: false,
  arrowNext: false,
  bgOpacity: 0.95,
} as const

export interface PhotoSwipeImageTriggerProps {
  src: string
  width?: number
  height?: number
  className?: string
  children: React.ReactNode
}

/**
 * Wraps a single image element with PhotoSwipe lightbox preview on click.
 */
export const PhotoSwipeImageTrigger: React.FC<PhotoSwipeImageTriggerProps> = ({
  src,
  width,
  height,
  className,
  children,
}) => {
  const galleryRef = useRef<HTMLDivElement>(null)
  const imageMeta = useMemo(() => getImageUrlMeta(src), [src])
  const resolvedWidth = imageMeta?.width ?? width ?? 1080
  const resolvedHeight = imageMeta?.height ?? height ?? 1080

  useEffect(() => {
    const gallery = galleryRef.current
    if (!gallery || !src) {
      return
    }

    let lightbox: PhotoSwipeLightbox | null = new PhotoSwipeLightbox({
      gallery,
      children: 'a',
      pswpModule: photoswipe,
      ...SITE_PHOTOSWIPE_OPTIONS,
    })
    lightbox.init()

    return () => {
      lightbox?.destroy()
      lightbox = null
    }
  }, [src])

  return (
    <div ref={galleryRef} className={cn('pswp-gallery', className)}>
      <a
        data-pswp-src={src}
        data-pswp-width={resolvedWidth}
        data-pswp-height={resolvedHeight}
        target="_blank"
        rel="noreferrer"
        className="block cursor-pointer rounded-[inherit]"
      >
        {children}
      </a>
    </div>
  )
}
