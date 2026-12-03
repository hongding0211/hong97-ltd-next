const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createRequire } = require('node:module')
const test = require('node:test')

const root = path.resolve(__dirname, '..')
const req = createRequire(path.join(root, 'package.json'))
const ts = req('typescript')
const React = req('react')
const ReactDOMServer = req('react-dom/server')
const { DayPicker } = req('react-day-picker')
const { zhCN } = req('date-fns/locale')

function makeLoader() {
  const cache = new Map()

  function resolveModuleFile(basePath) {
    for (const candidate of [basePath, `${basePath}.ts`, `${basePath}.tsx`]) {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return path.relative(root, candidate)
      }
    }
    return null
  }

  function load(relativePath) {
    const filename = path.join(root, relativePath)
    if (cache.has(filename)) return cache.get(filename).exports

    const module = { exports: {} }
    cache.set(filename, module)

    const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2020,
        jsx: ts.JsxEmit.React,
        esModuleInterop: true,
      },
    }).outputText

    const localRequire = (name) => {
      if (name.startsWith('@/')) {
        const resolved = resolveModuleFile(
          path.join(root, 'src', name.slice(2)),
        )
        if (resolved) return load(resolved)
      }
      if (name.startsWith('@utils/')) {
        const resolved = resolveModuleFile(
          path.join(root, 'utils', name.slice(7)),
        )
        if (resolved) return load(resolved)
      }
      if (name.startsWith('.')) {
        const resolved = resolveModuleFile(
          path.resolve(path.dirname(filename), name),
        )
        if (resolved) return load(resolved)
      }
      return req(name)
    }

    new Function('require', 'module', 'exports', code)(
      localRequire,
      module,
      module.exports,
    )
    return module.exports
  }

  return load
}

const loadTsModule = makeLoader()

const {
  normalizeBirthdayTimestamp,
  resolveSelectedBirthdayTimestamp,
  toValidBirthdayDate,
} = loadTsModule('utils/profile-birthday.ts')

const {
  createSafeMonthDate,
  getDisplayYearsRange,
  isYearAfterEndMonth,
  isYearBeforeStartMonth,
  resolveYearSwitchMonth,
  sanitizeCalendarDateProps,
  shiftDisplayYears,
} = loadTsModule('src/components/ui/calendar-helpers.ts')

const { Calendar } = loadTsModule('src/components/ui/calendar.tsx')

test('normalizeBirthdayTimestamp rejects empty or invalid values and preserves valid dates', () => {
  assert.equal(normalizeBirthdayTimestamp(undefined), undefined)
  assert.equal(normalizeBirthdayTimestamp(null), undefined)
  assert.equal(normalizeBirthdayTimestamp(''), undefined)
  assert.equal(normalizeBirthdayTimestamp(Number.NaN), undefined)
  assert.equal(normalizeBirthdayTimestamp(Number.POSITIVE_INFINITY), undefined)
  assert.equal(normalizeBirthdayTimestamp('not-a-date'), undefined)
  assert.equal(normalizeBirthdayTimestamp(new Date(Number.NaN)), undefined)

  assert.equal(normalizeBirthdayTimestamp(855590400000), 855590400000)
  assert.equal(normalizeBirthdayTimestamp(0), 0)
  assert.equal(
    normalizeBirthdayTimestamp('1997-02-11T00:00:00.000Z'),
    Date.parse('1997-02-11T00:00:00.000Z'),
  )
  assert.equal(normalizeBirthdayTimestamp(new Date(855590400000)), 855590400000)
})

test('toValidBirthdayDate returns Date only for finite valid timestamps', () => {
  assert.equal(toValidBirthdayDate(undefined), undefined)
  assert.equal(toValidBirthdayDate(Number.NaN), undefined)
  assert.equal(toValidBirthdayDate(Number.POSITIVE_INFINITY), undefined)

  const valid = toValidBirthdayDate(855590400000)
  assert.ok(valid instanceof Date)
  assert.equal(valid.valueOf(), 855590400000)

  const epoch = toValidBirthdayDate(0)
  assert.ok(epoch instanceof Date)
  assert.equal(epoch.valueOf(), 0)
})

test('resolveSelectedBirthdayTimestamp handles valid dates, deselect undefined, and Invalid Date', () => {
  const picked = new Date(1997, 1, 11)
  assert.equal(
    resolveSelectedBirthdayTimestamp(picked, 855590400000),
    picked.valueOf(),
  )
  assert.equal(
    resolveSelectedBirthdayTimestamp(undefined, 855590400000),
    855590400000,
  )
  assert.equal(
    resolveSelectedBirthdayTimestamp(undefined, undefined),
    undefined,
  )
  assert.equal(
    resolveSelectedBirthdayTimestamp(new Date(Number.NaN), 855590400000),
    855590400000,
  )
  assert.equal(
    resolveSelectedBirthdayTimestamp(new Date(Number.NaN), Number.NaN),
    undefined,
  )
})

test('resolveYearSwitchMonth never returns NaN for invalid or non-Date selections', () => {
  const invalidDate = new Date(Number.NaN)
  const displayedAugust = new Date(2026, 7, 1)

  assert.equal(resolveYearSwitchMonth(invalidDate, displayedAugust), 7)
  assert.equal(resolveYearSwitchMonth(invalidDate, undefined), 0)
  assert.equal(resolveYearSwitchMonth(undefined, displayedAugust), 7)
  assert.equal(
    resolveYearSwitchMonth(new Date(1997, 4, 15), displayedAugust),
    4,
  )
  assert.equal(
    resolveYearSwitchMonth(
      { from: new Date(2026, 1, 1), to: new Date(2026, 1, 5) },
      displayedAugust,
    ),
    7,
  )
  assert.equal(
    resolveYearSwitchMonth([new Date(2026, 2, 1)], displayedAugust),
    7,
  )
})

test('createSafeMonthDate preserves actual year including years 1..99 and handles invalid inputs', () => {
  const year50 = createSafeMonthDate(50, 3)
  assert.equal(year50.getFullYear(), 50)
  assert.equal(year50.getMonth(), 3)
  assert.equal(year50.getDate(), 1)

  const normal = createSafeMonthDate(1997, 11)
  assert.equal(normal.getFullYear(), 1997)
  assert.equal(normal.getMonth(), 11)

  const fallback = createSafeMonthDate(Number.NaN, Number.NaN)
  assert.ok(!Number.isNaN(fallback.getTime()))
  assert.equal(fallback.getMonth(), 0)
})

test('getDisplayYearsRange and shiftDisplayYears maintain full span and clamp at year 1', () => {
  assert.deepEqual(getDisplayYearsRange(2026, 12), { from: 2021, to: 2032 })
  assert.deepEqual(getDisplayYearsRange(3, 12), { from: 1, to: 12 })

  assert.deepEqual(shiftDisplayYears({ from: 2021, to: 2032 }, 'prev'), {
    from: 2009,
    to: 2020,
  })
  assert.deepEqual(shiftDisplayYears({ from: 2021, to: 2032 }, 'next'), {
    from: 2033,
    to: 2044,
  })
  assert.deepEqual(shiftDisplayYears({ from: 5, to: 16 }, 'prev'), {
    from: 1,
    to: 12,
  })
})

test('year boundary helpers handle undefined bounds and exact endMonth year boundaries', () => {
  assert.equal(isYearBeforeStartMonth(1990, undefined), false)
  assert.equal(isYearAfterEndMonth(2030, undefined), false)

  const startMonth = new Date(2020, 5, 1)
  assert.equal(isYearBeforeStartMonth(2019, startMonth), true)
  assert.equal(isYearBeforeStartMonth(2020, startMonth), false)

  const endMonth = new Date(2026, 11, 31)
  assert.equal(isYearAfterEndMonth(2026, endMonth), false)
  assert.equal(isYearAfterEndMonth(2027, endMonth), true)
})

test('sanitizeCalendarDateProps strips Invalid Date from single, array, range, and nav props', () => {
  const invalid = new Date(Number.NaN)
  const valid = new Date(1997, 1, 11)

  const sanitizedSingle = sanitizeCalendarDateProps({
    mode: 'single',
    selected: invalid,
    month: invalid,
    defaultMonth: valid,
    startMonth: invalid,
    endMonth: valid,
    today: invalid,
  })
  assert.equal(sanitizedSingle.selected, undefined)
  assert.equal(sanitizedSingle.month, undefined)
  assert.equal(sanitizedSingle.defaultMonth, valid)
  assert.equal(sanitizedSingle.startMonth, undefined)
  assert.equal(sanitizedSingle.endMonth, valid)
  assert.equal(sanitizedSingle.today, undefined)

  const sanitizedMulti = sanitizeCalendarDateProps({
    mode: 'multiple',
    selected: [invalid, valid],
  })
  assert.deepEqual(sanitizedMulti.selected, [valid])

  const sanitizedEmptyRange = sanitizeCalendarDateProps({
    mode: 'range',
    selected: { from: invalid, to: invalid },
  })
  assert.equal(sanitizedEmptyRange.selected, undefined)

  const sanitizedPartialRange = sanitizeCalendarDateProps({
    mode: 'range',
    selected: { from: valid, to: invalid },
  })
  assert.deepEqual(sanitizedPartialRange.selected, {
    from: valid,
    to: undefined,
  })
})

test('Calendar and DayPicker render without crashing across invalid, unset, and year-switched states', () => {
  const originalWarn = console.warn
  console.warn = () => {}
  try {
    const invalidSelectedHtml = ReactDOMServer.renderToStaticMarkup(
      React.createElement(Calendar, {
        mode: 'single',
        selected: new Date(Number.NaN),
        locale: zhCN,
      }),
    )
    assert.ok(invalidSelectedHtml.length > 0)

    const unsetSelectedHtml = ReactDOMServer.renderToStaticMarkup(
      React.createElement(Calendar, {
        mode: 'single',
        selected: undefined,
        locale: zhCN,
      }),
    )
    assert.match(unsetSelectedHtml, /type="button"/)

    const validBirthday = new Date(1997, 1, 11)
    const validHtml = ReactDOMServer.renderToStaticMarkup(
      React.createElement(Calendar, {
        mode: 'single',
        required: true,
        selected: validBirthday,
        defaultMonth: validBirthday,
        locale: zhCN,
      }),
    )
    assert.match(validHtml, /1997/)
    assert.match(validHtml, /type="button"/)

    const yearSwitchMonth = createSafeMonthDate(
      1997,
      resolveYearSwitchMonth(new Date(Number.NaN)),
    )
    const switchedHtml = ReactDOMServer.renderToStaticMarkup(
      React.createElement(DayPicker, {
        mode: 'single',
        selected: undefined,
        month: yearSwitchMonth,
        locale: zhCN,
      }),
    )
    assert.match(switchedHtml, /1997/)
  } finally {
    console.warn = originalWarn
  }
})

test('calendar.tsx and profile.tsx retain structural crash fixes', () => {
  const calendarSrc = fs.readFileSync(
    path.join(root, 'src/components/ui/calendar.tsx'),
    'utf8',
  )
  assert.ok(calendarSrc.includes('CalendarViewContext'))
  assert.ok(calendarSrc.includes('DEFAULT_CALENDAR_COMPONENTS'))
  assert.ok(!calendarSrc.includes('new Date(displayYears.from + i, 0, 0)'))
  assert.ok(!calendarSrc.includes('(selected as Date | undefined)?.getMonth()'))

  const profileSrc = fs.readFileSync(
    path.join(root, 'components/sso/profile-view.tsx'),
    'utf8',
  )
  assert.ok(!profileSrc.includes('new Date(user?.profile.birthday).valueOf()'))
  assert.ok(!profileSrc.includes('new Date(birthday ?? Date.now())'))
  assert.ok(!profileSrc.includes('v.valueOf()'))
  assert.ok(profileSrc.includes('required'))
  assert.ok(profileSrc.includes('defaultMonth={selectedBirthday}'))
  assert.ok(profileSrc.includes('onSelect={handleSelectBirthday}'))

  const editorCalls = profileSrc.match(/renderBirthdayEditor\(\)/g) ?? []
  assert.equal(editorCalls.length, 2)
})
