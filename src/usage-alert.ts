// Decides when the 5-hour usage alert fires: once per crossing of the threshold, not on every refresh.

/** Whether the account's usage was at or above the threshold at the last reading. */
export type AlertState = { account: number; above: boolean }

export function nextAlert(
  previous: AlertState | null,
  account: number,
  pct: number,
  threshold: number
): { state: AlertState; notify: boolean } {
  const above = pct >= threshold
  const wasAbove = previous !== null && previous.account === account && previous.above
  return { state: { account, above }, notify: above && !wasAbove }
}

/** Reads a stored state back; anything else counts as no earlier reading. */
export function readAlertState(value: unknown): AlertState | null {
  if (typeof value !== 'object' || value === null) return null
  const { account, above } = value as { account?: unknown; above?: unknown }
  return Number.isInteger(account) && typeof above === 'boolean' ? { account: account as number, above } : null
}
