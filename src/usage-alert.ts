// Decides when a usage window's alert fires: once per crossing of the threshold, not on every refresh,
// at a point taken from cswap's auto-switch settings unless the usageThreshold setting overrides it.
import type { AutoSwitchConfig } from './cswap-json'

/** The alert point when cswap's auto-switch line cannot be read. */
const FALLBACK_PCT = 95
/** Points past cswap's 5-hour line at which auto-switch counts as not having switched. */
const MARGIN_PCT = 5

/** Alert points in percent. `autoSwitch`: the 5-hour one comes from cswap's line, not from the usageThreshold setting. */
export type AlertThresholds = { fiveHour: number; weekly: number; autoSwitch: boolean }

/** `config`: null when cswap's settings could not be read; `override`: the usageThreshold setting, null when unset. */
export function alertThresholds(config: AutoSwitchConfig | null, override: number | null): AlertThresholds {
  const switchAt = config?.threshold ?? null
  // cswap's own rule: without a weekly line, its 5-hour line applies to the weekly windows too.
  const weekly = config?.weeklyThreshold ?? switchAt ?? FALLBACK_PCT
  if (override !== null) return { fiveHour: override, weekly, autoSwitch: false }
  return { fiveHour: switchAt === null ? FALLBACK_PCT : Math.min(switchAt + MARGIN_PCT, 100), weekly, autoSwitch: true }
}

/** `wasAbove`: the window's usage was at or above the threshold at its last reading. */
export function nextAlert(wasAbove: boolean, pct: number, threshold: number): { above: boolean; notify: boolean } {
  const above = pct >= threshold
  return { above, notify: above && !wasAbove }
}
