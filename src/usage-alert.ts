// Decides when a usage window's alert fires: once per crossing of the threshold, not on every refresh,
// at a point taken from cswap's auto-switch settings unless the usageThreshold setting overrides it.
import type { AutoSwitchConfig } from './cswap-json'
import type { SwitchLines } from './usage-windows'

/** cswap's default lines, used when its settings cannot be read. */
const DEFAULT_LINES: SwitchLines = { fiveHour: 90, weekly: 95, models: [] }
/** Points past cswap's 5-hour line at which auto-switch counts as not having switched. */
const MARGIN_PCT = 5

/**
 * Alert points in percent, and cswap's lines they come from. `autoSwitch`: the 5-hour point comes from
 * cswap's line, not from the usageThreshold setting.
 */
export type AlertThresholds = { fiveHour: number; weekly: number; autoSwitch: boolean; lines: SwitchLines }

/** `config`: null when cswap's settings could not be read; `override`: the usageThreshold setting, null when unset. */
export function alertThresholds(config: AutoSwitchConfig | null, override: number | null): AlertThresholds {
  const fiveHour = config?.threshold ?? DEFAULT_LINES.fiveHour
  // cswap's own rule: without a weekly line, its 5-hour line applies to the weekly windows too.
  const weekly = config === null ? DEFAULT_LINES.weekly : (config.weeklyThreshold ?? fiveHour)
  const lines = { fiveHour, weekly, models: config?.models ?? DEFAULT_LINES.models }
  if (override !== null) return { fiveHour: override, weekly, autoSwitch: false, lines }
  return { fiveHour: Math.min(fiveHour + MARGIN_PCT, 100), weekly, autoSwitch: true, lines }
}

/** `wasAbove`: the window's usage was at or above the threshold at its last reading. */
export function nextAlert(wasAbove: boolean, pct: number, threshold: number): { above: boolean; notify: boolean } {
  const above = pct >= threshold
  return { above, notify: above && !wasAbove }
}
