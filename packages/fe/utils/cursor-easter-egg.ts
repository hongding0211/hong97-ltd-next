export type CursorEasterEggTheme = 'naiwa'

const CURSOR_STATES = ['normal', 'link', 'text'] as const

/**
 * Normalizes a `cursor` query parameter value into a supported cursor theme.
 */
export function normalizeCursorEasterEggValue(
  value: string,
): CursorEasterEggTheme | null {
  return value.trim().toLowerCase() === 'naiwa' ? 'naiwa' : null
}

/**
 * Resolves the active cursor easter-egg theme strictly from the current URL query (`?cursor=naiwa`).
 */
export function resolveCursorEasterEggTheme(
  search: string,
): CursorEasterEggTheme | null {
  return normalizeCursorEasterEggValue(
    new URLSearchParams(search).get('cursor') ?? '',
  )
}

/**
 * Returns the DPR-matched PNG asset paths to preload for an active cursor theme.
 */
export function getCursorPreloadUrls(
  theme: CursorEasterEggTheme,
  devicePixelRatio: number,
): string[] {
  const size = devicePixelRatio > 1 ? '128' : '64'
  return CURSOR_STATES.map((state) => `/cursors/${theme}/${state}-${size}.png`)
}
