'use client'

import { Button, buttonVariants } from '@/components/ui/button'
import {
  type DisplayYears,
  createSafeMonthDate,
  getDisplayYearsRange,
  getSafeYearRange,
  isValidCalendarDate,
  isYearAfterEndMonth,
  isYearBeforeStartMonth,
  resolveYearSwitchMonth,
  sanitizeCalendarDateProps,
  shiftDisplayYears,
} from '@/components/ui/calendar-helpers'
import { cn } from '@/lib/utils'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import * as React from 'react'
import {
  type ChevronProps,
  type CustomComponents,
  DayPicker,
  type DayPickerProps,
  type NavProps,
  labelNext,
  labelPrevious,
  useDayPicker,
} from 'react-day-picker'

export type CalendarProps = DayPickerProps & {
  /**
   * In the year view, the number of years to display at once.
   * @default 12
   */
  yearRange?: number

  /**
   * Whether to show the year switcher in the caption.
   * @default true
   */
  showYearSwitcher?: boolean

  monthsClassName?: string
  monthCaptionClassName?: string
  weekdaysClassName?: string
  weekdayClassName?: string
  monthClassName?: string
  captionClassName?: string
  captionLabelClassName?: string
  buttonNextClassName?: string
  buttonPreviousClassName?: string
  navClassName?: string
  monthGridClassName?: string
  weekClassName?: string
  dayClassName?: string
  dayButtonClassName?: string
  rangeStartClassName?: string
  rangeEndClassName?: string
  selectedClassName?: string
  todayClassName?: string
  outsideClassName?: string
  disabledClassName?: string
  rangeMiddleClassName?: string
  hiddenClassName?: string
}

type NavView = 'days' | 'years'

type CalendarViewContextValue = {
  navView: NavView
  setNavView: React.Dispatch<React.SetStateAction<NavView>>
  displayYears: DisplayYears
  setDisplayYears: React.Dispatch<React.SetStateAction<DisplayYears>>
  yearRange: number
  showYearSwitcher: boolean
  startMonth?: Date
  endMonth?: Date
  onPrevClick?: (date: Date) => void
  onNextClick?: (date: Date) => void
}

const CalendarViewContext =
  React.createContext<CalendarViewContextValue | null>(null)

function useCalendarViewContext(): CalendarViewContextValue {
  const context = React.useContext(CalendarViewContext)
  if (!context) {
    throw new Error('Calendar subcomponents must be rendered inside Calendar.')
  }
  return context
}

function CalendarChevron({ orientation }: ChevronProps) {
  const Icon = orientation === 'left' ? ChevronLeft : ChevronRight
  return <Icon className="h-4 w-4" />
}

function CalendarNav({
  className,
  onPreviousClick: _onPreviousClick,
  onNextClick: _onNextClick,
  previousMonth: _previousMonth,
  nextMonth: _nextMonth,
  ...props
}: NavProps) {
  const { nextMonth, previousMonth, goToMonth } = useDayPicker()
  const {
    navView,
    startMonth,
    endMonth,
    displayYears,
    setDisplayYears,
    onPrevClick,
    onNextClick,
  } = useCalendarViewContext()

  const isPreviousDisabled =
    navView === 'years'
      ? Boolean(
          displayYears.from <= 1 ||
            isYearBeforeStartMonth(displayYears.from - 1, startMonth) ||
            isYearAfterEndMonth(displayYears.from - 1, endMonth),
        )
      : !previousMonth

  const isNextDisabled =
    navView === 'years'
      ? Boolean(
          isYearBeforeStartMonth(displayYears.to + 1, startMonth) ||
            isYearAfterEndMonth(displayYears.to + 1, endMonth),
        )
      : !nextMonth

  const handlePreviousClick = React.useCallback(() => {
    if (navView === 'years') {
      if (isPreviousDisabled) {
        return
      }
      const nextRange = shiftDisplayYears(displayYears, 'prev')
      setDisplayYears(nextRange)
      onPrevClick?.(createSafeMonthDate(nextRange.from, 0))
      return
    }
    if (!previousMonth) {
      return
    }
    goToMonth(previousMonth)
    onPrevClick?.(previousMonth)
  }, [
    navView,
    isPreviousDisabled,
    displayYears,
    setDisplayYears,
    onPrevClick,
    previousMonth,
    goToMonth,
  ])

  const handleNextClick = React.useCallback(() => {
    if (navView === 'years') {
      if (isNextDisabled) {
        return
      }
      const nextRange = shiftDisplayYears(displayYears, 'next')
      setDisplayYears(nextRange)
      onNextClick?.(createSafeMonthDate(nextRange.from, 0))
      return
    }
    if (!nextMonth) {
      return
    }
    goToMonth(nextMonth)
    onNextClick?.(nextMonth)
  }, [
    navView,
    isNextDisabled,
    displayYears,
    setDisplayYears,
    onNextClick,
    nextMonth,
    goToMonth,
  ])

  return (
    <nav className={cn('flex items-center', className)} {...props}>
      <Button
        variant="outline"
        className="absolute left-0 h-7 w-7 bg-transparent p-0 opacity-80 hover:opacity-100"
        type="button"
        tabIndex={isPreviousDisabled ? undefined : -1}
        disabled={isPreviousDisabled}
        aria-label={
          navView === 'years'
            ? `Go to the previous ${
                displayYears.to - displayYears.from + 1
              } years`
            : labelPrevious(previousMonth)
        }
        onClick={handlePreviousClick}
      >
        <ChevronLeft className="h-4 w-4" />
      </Button>

      <Button
        variant="outline"
        className="absolute right-0 h-7 w-7 bg-transparent p-0 opacity-80 hover:opacity-100"
        type="button"
        tabIndex={isNextDisabled ? undefined : -1}
        disabled={isNextDisabled}
        aria-label={
          navView === 'years'
            ? `Go to the next ${displayYears.to - displayYears.from + 1} years`
            : labelNext(nextMonth)
        }
        onClick={handleNextClick}
      >
        <ChevronRight className="h-4 w-4" />
      </Button>
    </nav>
  )
}

function CalendarCaptionLabel({
  children,
  className,
  ...props
}: React.HTMLAttributes<HTMLSpanElement>) {
  const { months } = useDayPicker()
  const {
    showYearSwitcher,
    navView,
    setNavView,
    displayYears,
    setDisplayYears,
    yearRange,
  } = useCalendarViewContext()

  if (!showYearSwitcher) {
    return (
      <span className={className} {...props}>
        {children}
      </span>
    )
  }

  return (
    <Button
      type="button"
      className={cn('h-7 w-full truncate text-sm font-medium', className)}
      variant="ghost"
      size="sm"
      onClick={() => {
        if (navView === 'days') {
          const displayedDate = months[0]?.date
          if (isValidCalendarDate(displayedDate)) {
            setDisplayYears(
              getDisplayYearsRange(displayedDate.getFullYear(), yearRange),
            )
          }
          setNavView('years')
          return
        }
        setNavView('days')
      }}
    >
      {navView === 'days'
        ? children
        : `${displayYears.from} - ${displayYears.to}`}
    </Button>
  )
}

function CalendarMonthGrid({
  className,
  children,
  ...props
}: React.TableHTMLAttributes<HTMLTableElement>) {
  const { navView } = useCalendarViewContext()

  if (navView === 'years') {
    return (
      <YearGrid
        className={className}
        {...(props as React.HTMLAttributes<HTMLDivElement>)}
      />
    )
  }

  return (
    <table className={className} {...props}>
      {children}
    </table>
  )
}

function YearGrid({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  const { goToMonth, selected, months } = useDayPicker()
  const { displayYears, startMonth, endMonth, setNavView, navView } =
    useCalendarViewContext()
  const currentYear = new Date().getFullYear()
  const yearCount = Math.max(0, displayYears.to - displayYears.from + 1)

  return (
    <div className={cn('grid grid-cols-4 gap-y-2', className)} {...props}>
      {Array.from({ length: yearCount }, (_, i) => {
        const year = displayYears.from + i
        const isDisabled =
          isYearBeforeStartMonth(year, startMonth) ||
          isYearAfterEndMonth(year, endMonth)

        return (
          <Button
            key={year}
            type="button"
            className={cn(
              'h-7 w-full text-sm font-normal text-foreground',
              year === currentYear &&
                'bg-accent font-medium text-accent-foreground',
            )}
            variant="ghost"
            onClick={() => {
              const targetMonth = resolveYearSwitchMonth(
                selected,
                months[0]?.date,
              )
              const targetDate = createSafeMonthDate(year, targetMonth)
              setNavView('days')
              goToMonth(targetDate)
            }}
            disabled={navView === 'years' ? isDisabled : undefined}
          >
            {year}
          </Button>
        )
      })}
    </div>
  )
}

const DEFAULT_CALENDAR_COMPONENTS: Partial<CustomComponents> = {
  Chevron: CalendarChevron,
  Nav: CalendarNav,
  CaptionLabel: CalendarCaptionLabel,
  MonthGrid: CalendarMonthGrid,
}

/**
 * A custom calendar component built on top of react-day-picker.
 * @param props The props for the calendar.
 * @default yearRange 12
 * @returns
 */
function Calendar({
  className,
  classNames,
  components,
  style,
  showOutsideDays = true,
  showYearSwitcher = true,
  yearRange = 12,
  numberOfMonths,
  monthsClassName,
  monthCaptionClassName,
  weekdaysClassName,
  weekdayClassName,
  monthClassName,
  captionClassName,
  captionLabelClassName,
  buttonNextClassName,
  buttonPreviousClassName,
  navClassName,
  monthGridClassName,
  weekClassName,
  dayClassName,
  dayButtonClassName,
  rangeStartClassName,
  rangeEndClassName,
  selectedClassName,
  todayClassName,
  outsideClassName,
  disabledClassName,
  rangeMiddleClassName,
  hiddenClassName,
  ...restProps
}: CalendarProps) {
  const safeYearRange = getSafeYearRange(yearRange)
  const sanitizedProps = sanitizeCalendarDateProps(restProps as DayPickerProps)
  const { onPrevClick, onNextClick, startMonth, endMonth } = sanitizedProps
  const selectedProp =
    'selected' in sanitizedProps ? sanitizedProps.selected : undefined

  const [navView, setNavView] = React.useState<NavView>('days')
  const [displayYears, setDisplayYears] = React.useState<DisplayYears>(() => {
    const anchorDate = isValidCalendarDate(sanitizedProps.month)
      ? sanitizedProps.month
      : isValidCalendarDate(sanitizedProps.defaultMonth)
        ? sanitizedProps.defaultMonth
        : isValidCalendarDate(selectedProp)
          ? selectedProp
          : undefined
    const initialAnchorYear = anchorDate
      ? anchorDate.getFullYear()
      : new Date().getFullYear()
    return getDisplayYearsRange(initialAnchorYear, safeYearRange)
  })

  const columnsDisplayed = navView === 'years' ? 1 : numberOfMonths

  const _monthsClassName = cn('relative flex', monthsClassName)
  const _monthCaptionClassName = cn(
    'relative mx-10 flex h-7 items-center justify-center',
    monthCaptionClassName,
  )
  const _weekdaysClassName = cn('flex flex-row', weekdaysClassName)
  const _weekdayClassName = cn(
    'w-8 text-sm font-normal text-muted-foreground',
    weekdayClassName,
  )
  const _monthClassName = cn('w-full', monthClassName)
  const _captionClassName = cn(
    'relative flex items-center justify-center pt-1',
    captionClassName,
  )
  const _captionLabelClassName = cn(
    'truncate text-sm font-medium',
    captionLabelClassName,
  )
  const buttonNavClassName = buttonVariants({
    variant: 'outline',
    className:
      'absolute h-7 w-7 bg-transparent p-0 opacity-50 hover:opacity-100',
  })
  const _buttonNextClassName = cn(
    buttonNavClassName,
    'right-0',
    buttonNextClassName,
  )
  const _buttonPreviousClassName = cn(
    buttonNavClassName,
    'left-0',
    buttonPreviousClassName,
  )
  const _navClassName = cn('flex items-start', navClassName)
  const _monthGridClassName = cn('mx-auto mt-4', monthGridClassName)
  const _weekClassName = cn('mt-2 flex w-max items-start', weekClassName)
  const _dayClassName = cn(
    'flex size-8 flex-1 items-center justify-center p-0 text-sm',
    dayClassName,
  )
  const _dayButtonClassName = cn(
    buttonVariants({ variant: 'ghost' }),
    'size-8 rounded-md p-0 font-normal transition-none aria-selected:opacity-100',
    dayButtonClassName,
  )
  const buttonRangeClassName =
    'bg-accent [&>button]:bg-primary [&>button]:text-primary-foreground [&>button]:hover:bg-primary [&>button]:hover:text-primary-foreground'
  const _rangeStartClassName = cn(
    buttonRangeClassName,
    'day-range-start rounded-s-md',
    rangeStartClassName,
  )
  const _rangeEndClassName = cn(
    buttonRangeClassName,
    'day-range-end rounded-e-md',
    rangeEndClassName,
  )
  const _rangeMiddleClassName = cn(
    'bg-accent !text-foreground [&>button]:bg-transparent [&>button]:!text-foreground [&>button]:hover:bg-transparent [&>button]:hover:!text-foreground',
    rangeMiddleClassName,
  )
  const _selectedClassName = cn(
    '[&>button]:bg-primary [&>button]:text-primary-foreground [&>button]:hover:bg-primary [&>button]:hover:text-primary-foreground',
    selectedClassName,
  )
  const _todayClassName = cn(
    '[&>button]:bg-accent [&>button]:text-accent-foreground',
    todayClassName,
  )
  const _outsideClassName = cn(
    'day-outside text-muted-foreground opacity-50 aria-selected:bg-accent/50 aria-selected:text-muted-foreground aria-selected:opacity-30',
    outsideClassName,
  )
  const _disabledClassName = cn(
    'text-muted-foreground opacity-50',
    disabledClassName,
  )
  const _hiddenClassName = cn('invisible flex-1', hiddenClassName)

  const mergedComponents = React.useMemo(
    () => ({
      ...DEFAULT_CALENDAR_COMPONENTS,
      ...components,
    }),
    [components],
  )

  const viewContextValue = React.useMemo<CalendarViewContextValue>(
    () => ({
      navView,
      setNavView,
      displayYears,
      setDisplayYears,
      yearRange: safeYearRange,
      showYearSwitcher,
      startMonth,
      endMonth,
      onPrevClick,
      onNextClick,
    }),
    [
      navView,
      displayYears,
      safeYearRange,
      showYearSwitcher,
      startMonth,
      endMonth,
      onPrevClick,
      onNextClick,
    ],
  )

  return (
    <CalendarViewContext.Provider value={viewContextValue}>
      <DayPicker
        {...sanitizedProps}
        showOutsideDays={showOutsideDays}
        className={cn('p-3', className)}
        style={{
          width: `${248.8 * (columnsDisplayed ?? 1)}px`,
          ...style,
        }}
        classNames={{
          months: _monthsClassName,
          month_caption: _monthCaptionClassName,
          weekdays: _weekdaysClassName,
          weekday: _weekdayClassName,
          month: _monthClassName,
          caption: _captionClassName,
          caption_label: _captionLabelClassName,
          button_next: _buttonNextClassName,
          button_previous: _buttonPreviousClassName,
          nav: _navClassName,
          month_grid: _monthGridClassName,
          week: _weekClassName,
          day: _dayClassName,
          day_button: _dayButtonClassName,
          range_start: _rangeStartClassName,
          range_middle: _rangeMiddleClassName,
          range_end: _rangeEndClassName,
          selected: _selectedClassName,
          today: _todayClassName,
          outside: _outsideClassName,
          disabled: _disabledClassName,
          hidden: _hiddenClassName,
          ...classNames,
        }}
        components={mergedComponents}
        numberOfMonths={columnsDisplayed}
      />
    </CalendarViewContext.Provider>
  )
}
Calendar.displayName = 'Calendar'

export { Calendar }
