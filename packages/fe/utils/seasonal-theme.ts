export const SITE_TIME_ZONE = 'Asia/Shanghai'

export function getSiteMonth(date: Date = new Date()): number {
  try {
    const formatted = new Intl.DateTimeFormat('en-US', {
      month: 'numeric',
      timeZone: SITE_TIME_ZONE,
    }).format(date)
    const month = Number(formatted)
    if (Number.isInteger(month) && month >= 1 && month <= 12) {
      return month
    }
  } catch {
    // Fall back to runtime local month if Intl timezone formatting fails.
  }

  return date.getMonth() + 1
}

export function isPrideMonth(date: Date = new Date()): boolean {
  return getSiteMonth(date) === 6
}

export function isChristmasMonth(date: Date = new Date()): boolean {
  return getSiteMonth(date) === 12
}
