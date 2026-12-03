import { differenceInCalendarDays } from 'date-fns'

export type DisplayYears = {
  from: number
  to: number
}

const DATE_PROP_KEYS = [
  'month',
  'defaultMonth',
  'startMonth',
  'endMonth',
  'today',
] as const

export function isValidCalendarDate(value: unknown): value is Date {
  return value instanceof Date && !Number.isNaN(value.getTime())
}

export function sanitizeOptionalCalendarDate(value: unknown): Date | undefined {
  return isValidCalendarDate(value) ? value : undefined
}

export function createSafeMonthDate(year: number, monthIndex: number): Date {
  const safeYear =
    Number.isInteger(year) && year >= 1 ? year : new Date().getFullYear()
  const safeMonth =
    Number.isInteger(monthIndex) && monthIndex >= 0 && monthIndex <= 11
      ? monthIndex
      : 0

  const date = new Date(0)
  date.setFullYear(safeYear, safeMonth, 1)
  date.setHours(0, 0, 0, 0)
  return date
}

export function getSafeYearRange(yearRange?: number): number {
  if (
    typeof yearRange === 'number' &&
    Number.isFinite(yearRange) &&
    yearRange >= 1
  ) {
    return Math.max(1, Math.floor(yearRange))
  }
  return 12
}

export function getDisplayYearsRange(
  anchorYear: number,
  yearRange = 12,
): DisplayYears {
  const safeRange = getSafeYearRange(yearRange)
  const safeAnchor =
    Number.isInteger(anchorYear) && anchorYear >= 1
      ? anchorYear
      : new Date().getFullYear()
  const rawFrom = safeAnchor - Math.floor(safeRange / 2 - 1)
  const from = Math.max(1, rawFrom)
  return {
    from,
    to: from + safeRange - 1,
  }
}

export function shiftDisplayYears(
  current: DisplayYears,
  direction: 'prev' | 'next',
): DisplayYears {
  const span = Math.max(1, current.to - current.from + 1)
  if (direction === 'prev') {
    const from = Math.max(1, current.from - span)
    return {
      from,
      to: from + span - 1,
    }
  }
  return {
    from: current.from + span,
    to: current.to + span,
  }
}

export function resolveYearSwitchMonth(
  selected: unknown,
  displayedMonth?: Date,
): number {
  if (isValidCalendarDate(selected)) {
    return selected.getMonth()
  }
  if (isValidCalendarDate(displayedMonth)) {
    return displayedMonth.getMonth()
  }
  return 0
}

export function isYearBeforeStartMonth(
  year: number,
  startMonth?: Date,
): boolean {
  if (!isValidCalendarDate(startMonth)) {
    return false
  }
  const endOfTargetYear = new Date(0)
  endOfTargetYear.setFullYear(year, 11, 31)
  endOfTargetYear.setHours(0, 0, 0, 0)
  return differenceInCalendarDays(endOfTargetYear, startMonth) < 0
}

export function isYearAfterEndMonth(year: number, endMonth?: Date): boolean {
  if (!isValidCalendarDate(endMonth)) {
    return false
  }
  const startOfTargetYear = createSafeMonthDate(year, 0)
  return differenceInCalendarDays(startOfTargetYear, endMonth) > 0
}

export function sanitizeCalendarDateProps<T extends object>(props: T): T {
  const next: Record<string, unknown> = {
    ...(props as Record<string, unknown>),
  }

  for (const key of DATE_PROP_KEYS) {
    if (key in next) {
      next[key] = sanitizeOptionalCalendarDate(next[key])
    }
  }

  if ('selected' in next) {
    const selected = next.selected
    if (selected instanceof Date) {
      next.selected = sanitizeOptionalCalendarDate(selected)
    } else if (Array.isArray(selected)) {
      next.selected = selected.filter(isValidCalendarDate)
    } else if (
      selected &&
      typeof selected === 'object' &&
      ('from' in selected || 'to' in selected)
    ) {
      const range = selected as { from?: unknown; to?: unknown }
      const from = sanitizeOptionalCalendarDate(range.from)
      const to = sanitizeOptionalCalendarDate(range.to)
      next.selected =
        from === undefined && to === undefined ? undefined : { from, to }
    }
  }

  return next as T
}
