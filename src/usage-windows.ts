// The usage windows of an account as the panel, the status bar and the alert name and color them.
import type { Account, AutoSwitchConfig, UsageWindow } from './cswap-json'

/** At or above this percent a window shows as danger, whatever the alert threshold. */
const DANGER_PCT = 95

export type WindowKind = 'session' | 'week' | 'scoped'

export type NamedWindow = {
  /** Stable across readings: the key of the window's alert state. */
  id: string
  kind: WindowKind
  /** The gauge label, such as `5h` or `Fable`. */
  short: string
  /** The full name, such as `Week, all models`. */
  title: string
  usage: UsageWindow
}

export type UsageTone = 'neutral' | 'warning' | 'danger'

/** The 5-hour window, the weekly window and each scoped window, in that order. */
export function windowsOf(account: Account): NamedWindow[] {
  return [
    { id: 'fiveHour', kind: 'session', short: '5h', title: 'Session, 5 hours', usage: account.fiveHour },
    { id: 'sevenDay', kind: 'week', short: 'Week', title: 'Week, all models', usage: account.sevenDay },
    ...account.scoped.map(
      (scoped): NamedWindow => ({ id: `scoped:${scoped.name}`, kind: 'scoped', short: scoped.name, title: `Week, ${scoped.name}`, usage: scoped })
    )
  ]
}

/**
 * cswap's move-away lines in percent: `autoswitch.threshold` for 5 hours, `autoswitch.weeklyThreshold`
 * for the rest; `models`: `autoswitch.model`, lowercased, the model groups whose window binds the move.
 */
export type SwitchLines = { fiveHour: number; weekly: number; models: readonly string[] }

/** cswap's default `autoswitch.threshold`; `autoswitch.weeklyThreshold` has none and follows it. */
const DEFAULT_LINE = 90

/**
 * cswap's lines for one account, as its engine resolves them: `own` (the account's `cswap threshold`)
 * replaces `autoswitch.threshold`, and the weekly windows follow that line while no weekly line is set.
 * `config`: null when cswap's settings could not be read.
 */
export function linesOf(own: number | null, config: AutoSwitchConfig | null): SwitchLines {
  const fiveHour = own ?? config?.threshold ?? DEFAULT_LINE
  return { fiveHour, weekly: config?.weeklyThreshold ?? fiveHour, models: config?.models ?? [] }
}

/** cswap moves on the 5-hour and weekly windows, and on a model group's only when `autoswitch.model` names it or is `all`. */
export function isWatched(window: NamedWindow, lines: SwitchLines): boolean {
  return window.kind !== 'scoped' || lines.models.includes('all') || lines.models.includes(window.short.toLowerCase())
}

/** Warning from cswap's line on for a window it moves on, danger from 95 on; unknown usage is neutral. */
export function toneOf(window: NamedWindow, lines: SwitchLines): UsageTone {
  const pct = window.usage.pct
  if (pct === null) return 'neutral'
  if (pct >= DANGER_PCT) return 'danger'
  if (!isWatched(window, lines)) return 'neutral'
  return pct >= (window.kind === 'session' ? lines.fiveHour : lines.weekly) ? 'warning' : 'neutral'
}

const TONE_RANK: Record<UsageTone, number> = { neutral: 0, warning: 1, danger: 2 }

/** The strongest tone among `windows`. */
export function highestTone(windows: readonly NamedWindow[], lines: SwitchLines): UsageTone {
  return windows.map((window) => toneOf(window, lines)).reduce<UsageTone>((top, tone) => (TONE_RANK[tone] > TONE_RANK[top] ? tone : top), 'neutral')
}

export function percentText(pct: number | null): string {
  return pct === null ? '-' : `${Math.round(pct)}%`
}

export function resetText(usage: UsageWindow): string {
  if (usage.clock === null) return usage.countdown === null ? 'Reset time unknown' : `Resets in ${usage.countdown}`
  return usage.countdown === null ? `Resets ${usage.clock}` : `Resets ${usage.clock} (in ${usage.countdown})`
}

/** A weekday and time in `locale` and the local time zone, such as `Wed 09:00`; `-` when unreadable. */
export function formatTime(iso: string, locale: string | undefined): string {
  const at = Date.parse(iso)
  if (Number.isNaN(at)) return '-'
  return new Intl.DateTimeFormat(locale, { weekday: 'short', hour: '2-digit', minute: '2-digit' }).format(at)
}

/** When the window runs out before its reset at the current pace, that time; else null. */
export function runsOutAt(usage: UsageWindow, locale: string | undefined): string | null {
  if (usage.willLastToReset !== false || usage.projectedExhaustionAt === null) return null
  return formatTime(usage.projectedExhaustionAt, locale)
}

/** Weekly windows: `Ahead of pace: runs out Wed 09:00` and the like; null without pace data. */
export function paceText(usage: UsageWindow, locale: string | undefined): string | null {
  if (usage.aheadOfPace === null) return null
  const pace = usage.aheadOfPace ? 'Ahead of pace' : 'On pace'
  const runsOut = runsOutAt(usage, locale)
  if (runsOut !== null) return `${pace}: runs out ${runsOut}`
  return usage.willLastToReset === true ? `${pace}: lasts to reset` : pace
}

/** The tooltip of one window: its name, percent used, reset and pace, one per line. */
export function windowDetails(window: NamedWindow, locale: string | undefined): string {
  const used = window.usage.pct === null ? 'No reading' : `${percentText(window.usage.pct)} used`
  const pace = paceText(window.usage, locale)
  return [window.title, used, resetText(window.usage), ...(pace === null ? [] : [pace])].join('\n')
}
