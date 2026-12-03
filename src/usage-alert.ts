// Decides when a usage window's alert fires: once per crossing of the threshold, not on every refresh,
// at a point taken from cswap's auto-switch lines unless the usageThreshold setting overrides it.
import type { SwitchLines } from './usage-windows'

/** Points past cswap's line at which auto-switch counts as not having switched: cswap moves at its line on its own poll. */
const MARGIN_PCT = 5

function past(line: number): number {
  return Math.min(line + MARGIN_PCT, 100)
}

/**
 * Alert points in percent, and cswap's lines they come from. `autoSwitch`: the 5-hour point comes from
 * cswap's line, not from the usageThreshold setting.
 */
export type AlertThresholds = { fiveHour: number; weekly: number; autoSwitch: boolean; lines: SwitchLines }

/** `override`: the usageThreshold setting, null when unset. */
export function alertThresholds(lines: SwitchLines, override: number | null): AlertThresholds {
  return { fiveHour: override ?? past(lines.fiveHour), weekly: past(lines.weekly), autoSwitch: override === null, lines }
}

/** `wasAbove`: the window's usage was at or above the threshold at its last reading. */
export function nextAlert(wasAbove: boolean, pct: number, threshold: number): { above: boolean; notify: boolean } {
  const above = pct >= threshold
  return { above, notify: above && !wasAbove }
}
