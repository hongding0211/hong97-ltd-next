import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react'
import { createPortal } from 'react-dom'

interface BlogCoverSlotContextValue {
  coverSlotEl: HTMLDivElement | null
  registerCustomCover: () => () => void
  renderSeed?: number
}

const BlogCoverSlotContext = createContext<BlogCoverSlotContextValue | null>(
  null,
)

export const useBlogCoverSlotController = (renderSeed?: number) => {
  const [coverSlotEl, setCoverSlotEl] = useState<HTMLDivElement | null>(null)
  const [customCoverCount, setCustomCoverCount] = useState(0)

  const registerCustomCover = useCallback(() => {
    setCustomCoverCount((count) => count + 1)
    return () => {
      setCustomCoverCount((count) => Math.max(0, count - 1))
    }
  }, [])

  const contextValue = useMemo<BlogCoverSlotContextValue>(
    () => ({
      coverSlotEl,
      registerCustomCover,
      renderSeed,
    }),
    [coverSlotEl, registerCustomCover, renderSeed],
  )

  return {
    setCoverSlotEl,
    hasCustomCover: customCoverCount > 0,
    contextValue,
  }
}

export const useBlogRenderSeed = () => {
  const ctx = useContext(BlogCoverSlotContext)
  return ctx?.renderSeed
}

export const BlogCoverSlotProvider: React.FC<{
  value: BlogCoverSlotContextValue
  children: React.ReactNode
}> = ({ value, children }) => (
  <BlogCoverSlotContext.Provider value={value}>
    {children}
  </BlogCoverSlotContext.Provider>
)

interface BlogCoverSlotProps {
  children: React.ReactNode
  /**
   * When rendered outside BlogContainer (e.g. inside the blog editor preview),
   * render inline in a cover-shaped box so the author can still preview it.
   */
  inlineFallbackClassName?: string
}

export const BlogCoverSlot: React.FC<BlogCoverSlotProps> = ({
  children,
  inlineFallbackClassName = 'relative w-full aspect-[2/1] md:aspect-[3/1] overflow-hidden rounded-md',
}) => {
  const ctx = useContext(BlogCoverSlotContext)

  useEffect(() => {
    if (!ctx) {
      return
    }
    return ctx.registerCustomCover()
  }, [ctx])

  if (!ctx) {
    return <div className={inlineFallbackClassName}>{children}</div>
  }

  if (!ctx.coverSlotEl) {
    return null
  }

  return createPortal(children, ctx.coverSlotEl)
}
