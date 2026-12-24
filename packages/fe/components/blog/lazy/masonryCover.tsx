import { SiteImage } from '@components/common/SiteImage'
import { getImageUrlMeta } from '@utils/image-core.cjs'
import { motion } from 'framer-motion'
import type React from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { BlogCoverSlot, useBlogRenderSeed } from '../BlogCoverSlotContext'
import type { ReactMdxComponent } from '../react-mdx-types'
import styles from './masonryCover.module.css'

export interface MasonryCoverPhotoInput {
  src: string
  alt?: string
  aspect?: number
}

export interface IMasonryCoverProps {
  /** Array of image URLs or photo objects */
  images?: Array<string | MasonryCoverPhotoInput>
  /** Tilt angle in degrees (default 14) */
  angle?: number
  /** Base scroll cycle duration in seconds; higher = slower (default 210) */
  speed?: number
  /** Optional target column width in px to tune density */
  columnWidth?: number
  /** Optional explicit random seed (defaults to per-request SSR renderSeed) */
  seed?: number
}

interface NormalizedPhoto {
  id: string
  src: string
  alt: string
  /** Clamped aspect ratio used inside the mosaic card */
  cardAspect: number
  /** True natural aspect ratio used in fullscreen */
  naturalAspect: number
}

interface RectBox {
  left: number
  top: number
  width: number
  height: number
}

interface ActiveCardState {
  cardKey: string
  photo: NormalizedPhoto
  /** Already-decoded URL from the clicked tile for instant, blur-free display */
  thumbSrc: string
  sourceEl: HTMLButtonElement
  origin: RectBox
  target: RectBox
  /** Exact viewport clip-path matching the cover container bounds */
  coverClipPath: string
  phase: 'open' | 'closing'
}

const STAGE_WIDTH_RATIO = 1.46
const SPEED_FACTORS = [
  1.0, 1.15, 0.92, 1.22, 1.06, 0.95, 1.13, 1.03, 0.97, 1.18, 0.91, 1.11, 1.04,
  0.94, 1.19, 1.02,
]
const FLIP_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1]
const START_RAMP_SECONDS = 0.9
const STOP_RAMP_SECONDS = 0.55

function easeInOutCubic(t: number) {
  const x = clamp(t, 0, 1)
  return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2
}

interface ColumnMotionState {
  offset: number
  initialized: boolean
  ramp: number
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

function normalizePhotos(
  images?: Array<string | MasonryCoverPhotoInput>,
): NormalizedPhoto[] {
  if (!Array.isArray(images) || images.length === 0) {
    return []
  }

  return images
    .map((item, index) => {
      const src = typeof item === 'string' ? item.trim() : item?.src?.trim()
      if (!src) {
        return null
      }
      const meta = getImageUrlMeta(src)
      const metaAspect =
        meta?.width && meta?.height ? meta.width / meta.height : undefined
      const rawAspect =
        typeof item === 'object' && item?.aspect
          ? item.aspect
          : metaAspect ?? (index % 3 === 0 ? 0.75 : index % 3 === 1 ? 1.33 : 1)
      const naturalAspect = clamp(rawAspect, 0.42, 2.4)
      const cardAspect = clamp(rawAspect, 0.72, 1.46)
      const alt =
        typeof item === 'object' && item?.alt ? item.alt : `Photo ${index + 1}`

      return {
        id: `photo-${index}`,
        src,
        alt,
        cardAspect,
        naturalAspect,
      }
    })
    .filter((item): item is NormalizedPhoto => item !== null)
}

function measureCoverClipPath(el: HTMLElement | null): string {
  if (!el) {
    return 'inset(0px 0px 0px 0px)'
  }
  const rect = el.getBoundingClientRect()
  const top = Math.max(0, rect.top)
  const right = Math.max(0, window.innerWidth - rect.right)
  const bottom = Math.max(0, window.innerHeight - rect.bottom)
  const left = Math.max(0, rect.left)
  return `inset(${top.toFixed(1)}px ${right.toFixed(1)}px ${bottom.toFixed(
    1,
  )}px ${left.toFixed(1)}px)`
}

function measureCardOrigin(el: HTMLElement): RectBox {
  const rect = el.getBoundingClientRect()
  const width = el.offsetWidth || rect.width
  const height = el.offsetHeight || rect.height
  const cx = rect.left + rect.width / 2
  const cy = rect.top + rect.height / 2

  return {
    left: cx - width / 2,
    top: cy - height / 2,
    width,
    height,
  }
}

function computeFullscreenTarget(naturalAspect: number): RectBox {
  const vw = window.innerWidth
  const vh = window.innerHeight
  const padX = vw < 640 ? 20 : 56
  const padY = vh < 640 ? 48 : 56
  const maxW = Math.min(vw - padX * 2, 1120)
  const maxH = vh - padY * 2

  let width: number
  let height: number
  if (maxW / maxH > naturalAspect) {
    height = maxH
    width = height * naturalAspect
  } else {
    width = maxW
    height = width / naturalAspect
  }

  return {
    left: (vw - width) / 2,
    top: (vh - height) / 2,
    width,
    height,
  }
}

interface LayoutPlan {
  columnCount: number
  minItemsPerCol: number
}

function computeDynamicLayout(
  containerWidth: number,
  containerHeight: number,
  photoCount: number,
  avgCardAspect: number,
  customColumnWidth?: number,
): LayoutPlan {
  const safeWidth = Math.max(320, containerWidth)
  const safeHeight = Math.max(160, containerHeight)
  const gap = safeWidth >= 768 ? 8 : 6
  const targetColWidth =
    customColumnWidth && customColumnWidth > 40
      ? customColumnWidth
      : safeWidth < 640
        ? 92
        : safeWidth < 1024
          ? 124
          : 150

  const stageWidth = safeWidth * STAGE_WIDTH_RATIO
  const idealCols = clamp(Math.round(stageWidth / targetColWidth), 4, 15)

  const calcMinItemsPerCol = (cols: number) => {
    const colW = (stageWidth - gap * (cols - 1)) / cols
    const avgCardH = colW / avgCardAspect + gap
    // Ensure one loop half is comfortably taller than the viewport so Copy A & Copy B
    // of the same photo are never simultaneously visible.
    return Math.max(2, Math.ceil((safeHeight * 1.3) / avgCardH))
  }

  if (photoCount <= 0) {
    return { columnCount: idealCols, minItemsPerCol: 3 }
  }

  // Pick the densest column count (<= idealCols) that can fill all visible columns
  // with unique photos (no simultaneous duplicates on screen).
  const minCols = 4
  for (let cols = idealCols; cols >= minCols; cols -= 1) {
    const edgeMargin = cols >= 11 ? 2 : cols >= 7 ? 1 : 0
    const visibleCols = Math.max(1, cols - edgeMargin * 2)
    const minPerCol = calcMinItemsPerCol(cols)
    if (visibleCols * minPerCol <= photoCount) {
      return { columnCount: cols, minItemsPerCol: minPerCol }
    }
  }

  return {
    columnCount: minCols,
    minItemsPerCol: calcMinItemsPerCol(minCols),
  }
}

function useContainerSize(
  containerRef: React.RefObject<HTMLDivElement | null>,
) {
  const [size, setSize] = useState({ width: 1200, height: 320 })

  useEffect(() => {
    const update = (width: number, height: number) => {
      if (width > 0 && height > 0) {
        setSize((prev) =>
          Math.abs(prev.width - width) < 4 && Math.abs(prev.height - height) < 4
            ? prev
            : { width, height },
        )
      }
    }

    const el = containerRef.current
    if (el) {
      update(
        el.clientWidth || window.innerWidth,
        el.clientHeight || Math.round(window.innerWidth / 3),
      )
    } else if (typeof window !== 'undefined') {
      update(window.innerWidth, Math.round(window.innerWidth / 3))
    }

    if (!el || typeof ResizeObserver === 'undefined') {
      return
    }

    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect
      if (rect?.width && rect?.height) {
        update(rect.width, rect.height)
      }
    })

    observer.observe(el)
    return () => observer.disconnect()
  }, [containerRef])

  return size
}

function createSeededRng(seed: number) {
  let state = seed >>> 0 || 0x9e3779b9
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function shuffleWithRng<T>(items: T[], rng: () => number): T[] {
  const result = items.slice()
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1))
    const tmp = result[i]
    result[i] = result[j]
    result[j] = tmp
  }
  return result
}

function buildColumns(
  photos: NormalizedPhoto[],
  layout: LayoutPlan,
  seed: number,
) {
  const { columnCount, minItemsPerCol } = layout
  if (photos.length === 0) {
    return []
  }

  const rng = createSeededRng(seed ^ (columnCount * 2654435761))
  const shuffled = shuffleWithRng(photos, rng)

  const cols: Array<{
    id: string
    photos: NormalizedPhoto[]
    initialPhase: number
    speedFactor: number
    direction: -1 | 1
  }> = Array.from({ length: columnCount }, (_, idx) => ({
    id: `masonry-col-${columnCount}-${idx}`,
    photos: [],
    initialPhase: rng(),
    speedFactor:
      SPEED_FACTORS[idx % SPEED_FACTORS.length] * (0.94 + rng() * 0.12),
    direction: ((idx + (seed & 1)) % 2 === 0 ? -1 : 1) as -1 | 1,
  }))

  // Identify columns that pass through the main visible viewport (excluding
  // only the outermost tilted corner-fill columns when columnCount >= 7).
  const edgeMargin = columnCount >= 11 ? 2 : columnCount >= 7 ? 1 : 0
  const visibleColIndices: number[] = []
  const leftEdgeIndices: number[] = []
  const rightEdgeIndices: number[] = []
  for (let i = 0; i < columnCount; i += 1) {
    if (i < edgeMargin) {
      leftEdgeIndices.push(i)
    } else if (i >= columnCount - edgeMargin) {
      rightEdgeIndices.push(i)
    } else {
      visibleColIndices.push(i)
    }
  }

  const targetVisibleCols =
    visibleColIndices.length > 0 ? visibleColIndices : cols.map((_, idx) => idx)

  // Step 1: Deal ALL N unique photos across visible columns strictly once first.
  // Because layout.columnCount was solved for visibleCols * minItemsPerCol <= N
  // whenever possible, this guarantees zero simultaneous duplicates in the viewport!
  shuffled.forEach((photo, idx) => {
    const colIdx = targetVisibleCols[idx % targetVisibleCols.length]
    cols[colIdx].photos.push(photo)
  })

  // Step 2: Only if a visible column still has fewer items than minItemsPerCol
  // (e.g. very small photo sets), pad from the farthest column's photos.
  for (let vIdx = 0; vIdx < targetVisibleCols.length; vIdx += 1) {
    const colIdx = targetVisibleCols[vIdx]
    const farColIdx =
      targetVisibleCols[
        (vIdx + Math.floor(targetVisibleCols.length / 2)) %
          targetVisibleCols.length
      ]
    const fallbackPool =
      cols[farColIdx].photos.length > 0 ? cols[farColIdx].photos : shuffled
    let padCursor = 0
    while (cols[colIdx].photos.length < minItemsPerCol) {
      cols[colIdx].photos.push(fallbackPool[padCursor % fallbackPool.length])
      padCursor += 1
    }
  }

  // Step 3: Fill outer corner-fill columns using photos from the OPPOSITE side
  // of the viewport so edge columns never duplicate their immediate neighbors.
  const targetEdgeItems = Math.max(
    minItemsPerCol,
    cols[targetVisibleCols[0]]?.photos.length ?? minItemsPerCol,
  )
  const rightHalfPhotos = targetVisibleCols
    .slice(Math.floor(targetVisibleCols.length / 2))
    .flatMap((idx) => cols[idx].photos)
  const leftHalfPhotos = targetVisibleCols
    .slice(0, Math.max(1, Math.ceil(targetVisibleCols.length / 2)))
    .flatMap((idx) => cols[idx].photos)

  for (const colIdx of leftEdgeIndices) {
    const pool = shuffleWithRng(
      rightHalfPhotos.length > 0 ? rightHalfPhotos : shuffled,
      rng,
    )
    for (let row = 0; row < targetEdgeItems; row += 1) {
      cols[colIdx].photos.push(pool[row % pool.length])
    }
  }

  for (const colIdx of rightEdgeIndices) {
    const pool = shuffleWithRng(
      leftHalfPhotos.length > 0 ? leftHalfPhotos : shuffled,
      rng,
    )
    for (let row = 0; row < targetEdgeItems; row += 1) {
      cols[colIdx].photos.push(pool[row % pool.length])
    }
  }

  return cols
}

const FullscreenFlipCard: React.FC<{
  activeCard: ActiveCardState
  angle: number
  onClose: () => void
  onCloseComplete: () => void
}> = ({ activeCard, angle, onClose, onCloseComplete }) => {
  const [hiResLoaded, setHiResLoaded] = useState(false)

  return (
    <div
      className="fixed inset-0 z-50"
      role="dialog"
      aria-modal="true"
      aria-label={activeCard.photo.alt}
      onClick={onClose}
    >
      <motion.div
        className="fixed inset-0 bg-black/80 backdrop-blur-md"
        initial={{ opacity: 0 }}
        animate={{ opacity: activeCard.phase === 'closing' ? 0 : 1 }}
        transition={{ duration: 0.42, ease: FLIP_EASE }}
      />

      <motion.div
        className="fixed inset-0 pointer-events-none"
        style={{ perspective: 1400 }}
        initial={{ clipPath: activeCard.coverClipPath }}
        animate={{
          clipPath:
            activeCard.phase === 'closing'
              ? activeCard.coverClipPath
              : 'inset(0px 0px 0px 0px)',
        }}
        transition={{
          duration: activeCard.phase === 'closing' ? 0.54 : 0.42,
          ease: FLIP_EASE,
        }}
      >
        <motion.div
          className="pointer-events-auto fixed cursor-pointer shadow-2xl"
          style={{
            transformStyle: 'preserve-3d',
            transformOrigin: 'center center',
          }}
          initial={{
            left: activeCard.origin.left,
            top: activeCard.origin.top,
            width: activeCard.origin.width,
            height: activeCard.origin.height,
            rotate: angle,
            rotateY: 0,
            borderRadius: 8,
          }}
          animate={
            activeCard.phase === 'closing'
              ? {
                  left: activeCard.origin.left,
                  top: activeCard.origin.top,
                  width: activeCard.origin.width,
                  height: activeCard.origin.height,
                  rotate: angle,
                  rotateY: 0,
                  borderRadius: 8,
                }
              : {
                  left: activeCard.target.left,
                  top: activeCard.target.top,
                  width: activeCard.target.width,
                  height: activeCard.target.height,
                  rotate: 0,
                  rotateY: 180,
                  borderRadius: 14,
                }
          }
          transition={{
            duration: 0.58,
            ease: FLIP_EASE,
          }}
          onAnimationComplete={() => {
            if (activeCard.phase === 'closing') {
              onCloseComplete()
            }
          }}
        >
          {/* Front face: uses the already-decoded tile src directly so there is zero flash */}
          <div
            className="absolute inset-0 overflow-hidden rounded-[inherit] bg-neutral-900"
            style={{
              backfaceVisibility: 'hidden',
              WebkitBackfaceVisibility: 'hidden',
              transform: 'rotateY(0deg) translateZ(1px)',
            }}
          >
            <img
              src={activeCard.thumbSrc}
              alt={activeCard.photo.alt}
              className="h-full w-full object-cover"
            />
          </div>

          {/* Back face: instant decoded tile underneath + progressive full-res on top (no ThumbHash) */}
          <div
            className="absolute inset-0 overflow-hidden rounded-[inherit] bg-neutral-950 ring-1 ring-white/15"
            style={{
              backfaceVisibility: 'hidden',
              WebkitBackfaceVisibility: 'hidden',
              transform: 'rotateY(180deg) translateZ(1px)',
            }}
          >
            <img
              src={activeCard.thumbSrc}
              alt=""
              aria-hidden="true"
              className="absolute inset-0 h-full w-full object-cover"
            />
            <SiteImage
              src={activeCard.photo.src}
              alt={activeCard.photo.alt}
              fill
              showPlaceholder={false}
              sizes="92vw"
              loading="eager"
              onLoad={() => setHiResLoaded(true)}
              className="h-full w-full object-cover transition-opacity duration-200 ease-out"
              style={{ opacity: hiResLoaded ? 1 : 0 }}
            />
          </div>
        </motion.div>
      </motion.div>
    </div>
  )
}

export const MasonryCoverView: React.FC<IMasonryCoverProps> = ({
  images,
  angle = 14,
  speed = 210,
  columnWidth,
  seed,
}) => {
  const containerRef = useRef<HTMLDivElement>(null)
  const trackRefs = useRef<Array<HTMLDivElement | null>>([])
  const motionStatesRef = useRef<ColumnMotionState[]>([])
  const hoveredColRef = useRef<number | null>(null)
  const isPausedRef = useRef(false)
  const canHoverRef = useRef(false)

  const renderSeed = useBlogRenderSeed()
  const effectiveSeed = seed ?? renderSeed ?? 20261224

  const containerSize = useContainerSize(containerRef)
  const photos = useMemo(() => normalizePhotos(images), [images])
  const avgCardAspect = useMemo(() => {
    if (photos.length === 0) {
      return 1.05
    }
    const sum = photos.reduce((acc, p) => acc + p.cardAspect, 0)
    return sum / photos.length
  }, [photos])

  const layout = useMemo(
    () =>
      computeDynamicLayout(
        containerSize.width,
        containerSize.height,
        photos.length,
        avgCardAspect,
        columnWidth,
      ),
    [
      containerSize.width,
      containerSize.height,
      photos.length,
      avgCardAspect,
      columnWidth,
    ],
  )

  const [activeCard, setActiveCard] = useState<ActiveCardState | null>(null)
  const [mounted, setMounted] = useState(false)

  useEffect(() => {
    setMounted(true)
    canHoverRef.current = window.matchMedia(
      '(hover: hover) and (pointer: fine)',
    ).matches
  }, [])

  const columns = useMemo(
    () => buildColumns(photos, layout, effectiveSeed),
    [photos, layout, effectiveSeed],
  )

  const isPaused = Boolean(activeCard)
  isPausedRef.current = isPaused
  const clampedSpeed = clamp(speed, 20, 600)

  // Drive smooth rAF vertical scrolling with cubic ease-in/ease-out on start and stop.
  useEffect(() => {
    if (columns.length === 0) {
      return
    }

    const reducedMotion = window.matchMedia(
      '(prefers-reduced-motion: reduce)',
    ).matches

    // Ensure per-column motion state array matches current column count.
    motionStatesRef.current = columns.map((_, colIndex) => {
      const existing = motionStatesRef.current[colIndex]
      return (
        existing ?? {
          offset: 0,
          initialized: false,
          ramp: 0,
        }
      )
    })

    let rafId = 0
    let lastTime = performance.now()

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0, (now - lastTime) / 1000))
      lastTime = now

      columns.forEach((col, colIndex) => {
        const trackEl = trackRefs.current[colIndex]
        const state = motionStatesRef.current[colIndex]
        if (!trackEl || !state) {
          return
        }

        const halfHeight = trackEl.scrollHeight / 2
        if (halfHeight <= 0) {
          return
        }

        if (!state.initialized) {
          state.offset = -halfHeight * col.initialPhase
          state.initialized = true
          state.ramp = 0
        }

        if (!reducedMotion) {
          const shouldPause =
            isPausedRef.current || hoveredColRef.current === colIndex
          if (shouldPause) {
            state.ramp = Math.max(0, state.ramp - dt / STOP_RAMP_SECONDS)
          } else {
            state.ramp = Math.min(1, state.ramp + dt / START_RAMP_SECONDS)
          }

          const easedSpeedFactor = easeInOutCubic(state.ramp)
          if (easedSpeedFactor > 0.0001) {
            const duration = clampedSpeed * col.speedFactor
            const pxPerSec = halfHeight / duration
            state.offset += col.direction * pxPerSec * easedSpeedFactor * dt

            // Seamless wrap inside [-halfHeight, 0)
            while (state.offset <= -halfHeight) {
              state.offset += halfHeight
            }
            while (state.offset > 0) {
              state.offset -= halfHeight
            }
          }
        }

        trackEl.style.transform = `translate3d(0, ${state.offset.toFixed(
          2,
        )}px, 0)`
      })

      rafId = window.requestAnimationFrame(tick)
    }

    rafId = window.requestAnimationFrame(tick)
    return () => {
      window.cancelAnimationFrame(rafId)
    }
  }, [columns, clampedSpeed])

  const handleOpenCard = useCallback(
    (
      event: React.MouseEvent<HTMLButtonElement>,
      cardKey: string,
      photo: NormalizedPhoto,
    ) => {
      if (activeCard) {
        return
      }
      const sourceEl = event.currentTarget
      const imgEl = sourceEl.querySelector<HTMLImageElement>(
        'img:not([data-image-placeholder])',
      )
      const resolvedAspect =
        imgEl && imgEl.naturalWidth > 0 && imgEl.naturalHeight > 0
          ? imgEl.naturalWidth / imgEl.naturalHeight
          : photo.naturalAspect
      const thumbSrc = imgEl?.currentSrc || imgEl?.src || photo.src

      const origin = measureCardOrigin(sourceEl)
      const target = computeFullscreenTarget(resolvedAspect)
      const coverClipPath = measureCoverClipPath(containerRef.current)

      setActiveCard({
        cardKey,
        photo: { ...photo, naturalAspect: resolvedAspect },
        thumbSrc,
        sourceEl,
        origin,
        target,
        coverClipPath,
        phase: 'open',
      })
    },
    [activeCard],
  )

  const handleCloseCard = useCallback(() => {
    setActiveCard((current) => {
      if (!current || current.phase === 'closing') {
        return current
      }
      const liveOrigin = current.sourceEl.isConnected
        ? measureCardOrigin(current.sourceEl)
        : current.origin
      const liveCoverClipPath = measureCoverClipPath(containerRef.current)
      return {
        ...current,
        origin: liveOrigin,
        coverClipPath: liveCoverClipPath,
        phase: 'closing',
      }
    })
  }, [])

  const handleCloseComplete = useCallback(() => {
    setActiveCard(null)
  }, [])

  useEffect(() => {
    if (!activeCard) {
      return
    }

    const originalOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        handleCloseCard()
      }
    }

    const handleResize = () => {
      setActiveCard((current) => {
        if (!current || current.phase === 'closing') {
          return current
        }
        return {
          ...current,
          target: computeFullscreenTarget(current.photo.naturalAspect),
        }
      })
    }

    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('resize', handleResize)

    return () => {
      document.body.style.overflow = originalOverflow
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('resize', handleResize)
    }
  }, [activeCard, handleCloseCard])

  if (photos.length === 0) {
    return (
      <div
        ref={containerRef}
        className="flex h-full w-full items-center justify-center text-xs text-neutral-500 dark:text-neutral-400"
      >
        No cover images configured
      </div>
    )
  }

  return (
    <>
      <div ref={containerRef} className={styles.root}>
        <div
          className={styles.tiltedStage}
          style={{
            transform: `translate(-50%, -50%) rotate(${angle}deg)`,
          }}
        >
          {columns.map((col, colIndex) => (
            <div
              key={col.id}
              className={styles.column}
              onMouseEnter={() => {
                if (canHoverRef.current) {
                  hoveredColRef.current = colIndex
                }
              }}
              onMouseLeave={() => {
                if (hoveredColRef.current === colIndex) {
                  hoveredColRef.current = null
                }
              }}
            >
              <div
                ref={(el) => {
                  trackRefs.current[colIndex] = el
                }}
                className={styles.columnTrack}
              >
                {[0, 1].map((copyIndex) => (
                  <div
                    key={`${col.id}-copy-${copyIndex}`}
                    className={styles.columnHalf}
                    aria-hidden={copyIndex === 1 || undefined}
                  >
                    {col.photos.map((photo, itemIndex) => {
                      const cardKey = `${col.id}-${copyIndex}-${itemIndex}`
                      const isHidden = activeCard?.cardKey === cardKey

                      return (
                        <button
                          key={cardKey}
                          type="button"
                          tabIndex={copyIndex === 1 ? -1 : 0}
                          aria-label={photo.alt}
                          onClick={(e) => handleOpenCard(e, cardKey, photo)}
                          className={`${styles.card} ${
                            isHidden ? styles.cardHidden : ''
                          }`}
                          style={{ aspectRatio: `${photo.cardAspect}` }}
                        >
                          <SiteImage
                            src={photo.src}
                            alt={photo.alt}
                            fill
                            fadeIn
                            sizes="(max-width: 640px) 28vw, (max-width: 1024px) 18vw, 14vw"
                            loading="eager"
                            className={styles.cardImage}
                          />
                        </button>
                      )
                    })}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>

      {mounted &&
        activeCard &&
        createPortal(
          <FullscreenFlipCard
            key={activeCard.cardKey}
            activeCard={activeCard}
            angle={angle}
            onClose={handleCloseCard}
            onCloseComplete={handleCloseComplete}
          />,
          document.body,
        )}
    </>
  )
}

const MasonryCover: ReactMdxComponent<IMasonryCoverProps> = ({ props }) => {
  return (
    <BlogCoverSlot>
      <MasonryCoverView
        images={props?.images}
        angle={props?.angle}
        speed={props?.speed}
        columnWidth={props?.columnWidth}
        seed={props?.seed}
      />
    </BlogCoverSlot>
  )
}

export default MasonryCover
