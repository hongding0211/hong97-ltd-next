/**
 * Normalizes a persisted or incoming birthday value into a finite epoch timestamp.
 */
export function normalizeBirthdayTimestamp(value: unknown): number | undefined {
  if (value === null || value === undefined || value === '') {
    return undefined
  }

  let timestamp: number
  if (value instanceof Date) {
    timestamp = value.getTime()
  } else if (typeof value === 'number') {
    timestamp = value
  } else {
    timestamp = new Date(String(value)).getTime()
  }

  if (!Number.isFinite(timestamp)) {
    return undefined
  }

  const parsed = new Date(timestamp)
  return Number.isNaN(parsed.getTime()) ? undefined : timestamp
}

/**
 * Converts a normalized birthday timestamp into a valid Date, or undefined.
 */
export function toValidBirthdayDate(
  birthday: number | undefined,
): Date | undefined {
  if (typeof birthday !== 'number' || !Number.isFinite(birthday)) {
    return undefined
  }

  const date = new Date(birthday)
  return Number.isNaN(date.getTime()) ? undefined : date
}

/**
 * Resolves the next birthday timestamp after a single-day selection event.
 */
export function resolveSelectedBirthdayTimestamp(
  selected: Date | undefined,
  fallback?: number,
): number | undefined {
  if (selected instanceof Date && !Number.isNaN(selected.getTime())) {
    return selected.valueOf()
  }

  return normalizeBirthdayTimestamp(fallback)
}
