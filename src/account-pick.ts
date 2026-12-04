// Which cswap account an agent starts on, and the launch command that pins it there with `cswap run`.
import type { Account, UsageWindow } from './cswap-json'

/** Room an account keeps in every window it is picked on: a pinned agent does not move when it hits a limit mid-run. */
const MARGIN_PCT = 10
/** The room each running agent already handed an account counts as taking. */
const AGENT_COST_PCT = 10

/** What identifies an account across readings: `number` is a slot `cswap move` changes. */
export function accountKey(account: Account): string {
  return `${account.email}:${account.organizationUuid}`
}

/** The model a launch names with `--model X` or `--model=X`, quotes stripped; null without one. */
export function launchModel(command: string): string | null {
  const match = /(?:^|\s)--model(?:=|\s+)(['"]?)([^\s'"]+)\1(?=\s|$)/.exec(command)
  return match?.[2] ?? null
}

/** The launch through `cswap run <number>`; null when the command does not start with the claude executable. */
export function pinnedCommand(command: string, number: number): string | null {
  const match = /^\s*(?:[^\s'"`;&|()$]*\/)?claude(?=\s|$)(.*)$/s.exec(command)
  if (match === null) return null
  const rest = (match[1] ?? '').trim()
  return rest === '' ? `cswap run ${number}` : `cswap run ${number} -- ${rest}`
}

/** The name of the model group whose own weekly window the model counts against, such as `Fable` for `claude-fable-5-2`. */
function modelGroup(accounts: readonly Account[], model: string | null): string | null {
  if (model === null) return null
  const lower = model.toLowerCase()
  return accounts.flatMap((account) => account.scoped).find((window) => lower.includes(window.name.toLowerCase()))?.name ?? null
}

/** The least room left in the windows the launch counts against; null when the account cannot take it or has no reading. */
function roomOf(account: Account, group: string | null): number | null {
  if (account.disabled || account.loginExpired || account.usageStatus !== 'ok') return null
  const windows: (UsageWindow | undefined)[] = [account.fiveHour, account.sevenDay]
  if (group !== null) windows.push(account.scoped.find((window) => window.name === group))
  // A window without a reading has unknown room: the account is skipped.
  const used = windows.map((window) => window?.pct ?? null)
  if (used.includes(null)) return null
  return 100 - Math.max(...used.map(Number))
}

/**
 * The account with the most room left, less `AGENT_COST_PCT` per running agent already handed it;
 * `handedOut` counts those agents by `accountKey`. Ties keep cswap's order. Null when no account keeps more than the margin.
 */
export function pickAccount(accounts: readonly Account[], model: string | null, handedOut: ReadonlyMap<string, number>): Account | null {
  const group = modelGroup(accounts, model)
  let best: { account: Account; score: number } | null = null
  for (const account of accounts) {
    const room = roomOf(account, group)
    if (room === null) continue
    const score = room - AGENT_COST_PCT * (handedOut.get(accountKey(account)) ?? 0)
    if (score <= MARGIN_PCT) continue
    if (best === null || score > best.score) best = { account, score }
  }
  return best?.account ?? null
}
