// Decides when the 5-hour usage alert fires: once per crossing of the threshold, not on every refresh.

/** `wasAbove`: the account's usage was at or above the threshold at its last reading. */
export function nextAlert(wasAbove: boolean, pct: number, threshold: number): { above: boolean; notify: boolean } {
  const above = pct >= threshold
  return { above, notify: above && !wasAbove }
}
