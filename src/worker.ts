// The plugin's worker: Orca keeps it running while the plugin is enabled, because it has a status
// bar item. It polls `cswap status --json`, `cswap list --json` and `cswap config list --json` for the
// status bar, the alerts and the account each new Claude agent starts on, and answers the panel's account list.
import { execFile } from 'node:child_process'
import type { OrcaWorkerApi } from 'orca/worker'
import { accountKey } from './account-pick'
import { loadHandouts, pruneHandouts, registerLaunchHook, runningAgents, type LaunchState } from './agent-launch'
import { createCswapRunner, type RunCswap } from './cswap-command'
import { parseConfig, parseList, parseStatus, type Account, type ActiveAccount, type AutoSwitchConfig } from './cswap-json'
import type { AccountsAnswer } from './protocol'
import { alertThresholds, nextAlert, type AlertThresholds } from './usage-alert'
import { highestTone, isWatched, linesOf, paceText, percentText, resetText, windowsOf, type NamedWindow, type SwitchLines, type UsageTone } from './usage-windows'

const STATUS_ITEM = 'cswap-usage'
const THRESHOLD_SETTING = 'usageThreshold'
const POLL_MS = 60_000
// The longest status bar text and tooltip Orca accepts (its StatusBarItemContribution schema).
const MAX_TEXT = 64
const MAX_TOOLTIP = 256

export type WorkerDeps = {
  run: RunCswap
  /** Calls `task` every `ms` until the returned function stops it. */
  every: (ms: number, task: () => Promise<void>) => () => void
  /** Milliseconds since the epoch. */
  now: () => number
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** The usageThreshold setting; null while it is unset. */
async function readOverride(orca: OrcaWorkerApi): Promise<number | null> {
  const value = await orca.settings.get(THRESHOLD_SETTING)
  if (value === undefined || value === null) return null
  if (typeof value !== 'number' || !(value >= 1 && value <= 100)) throw new Error(`The ${THRESHOLD_SETTING} setting is not a number from 1 to 100`)
  return value
}

type ConfigReader = () => Promise<AutoSwitchConfig | null>

/** After a failed read it answers the last good one, so a passing failure does not move the alert points. */
function configReader(orca: OrcaWorkerApi, run: RunCswap): ConfigReader {
  let last: AutoSwitchConfig | null = null
  let failing = false
  return async () => {
    try {
      last = parseConfig(await run('config'))
      failing = false
    } catch (error) {
      // Once per run of failures: a cswap without `config list --json` would otherwise log every poll.
      if (!failing) orca.log(`cswap config list failed, ${last === null ? 'alerting at the fallback points' : 'keeping the last lines read'}: ${message(error)}`)
      failing = true
    }
    return last
  }
}

function windowLine(window: NamedWindow): string {
  const pace = paceText(window.usage, undefined)
  return `${window.title}: ${percentText(window.usage.pct)}. ${resetText(window.usage)}${pace === null ? '' : `. ${pace}`}`
}

function statusTooltip(account: Account, windows: readonly NamedWindow[]): string {
  const plan = account.plan === null ? '' : ` (${account.plan})`
  const usage = account.usageStatus === 'ok' ? [] : [`No usage reading: ${account.usageStatus.replaceAll('_', ' ')}`]
  return [`Active Claude account ${account.name}${plan}`, ...usage, ...windows.map(windowLine)].join('\n')
}

type StatusView = { text: string; tone: UsageTone; tooltip: string }

function activeView(active: ActiveAccount, lines: SwitchLines): StatusView {
  if (active.kind === 'none') return { text: 'No Claude account', tone: 'neutral', tooltip: 'Claude Code is not logged in' }
  if (active.kind === 'unmanaged') return { text: active.email, tone: 'neutral', tooltip: 'Active Claude account, not managed by cswap' }
  const windows = windowsOf(active.account)
  const figures = windows.map((window) => `${window.short} ${percentText(window.usage.pct)}`).join(', ')
  return { text: `${active.account.name}: ${figures}`, tone: highestTone(windows, lines), tooltip: statusTooltip(active.account, windows) }
}

/** Orca refuses a longer value, and the item then keeps its old one. */
function clip(value: string, max: number): string {
  return value.length <= max ? value : `${value.slice(0, max - 3)}...`
}

/** The active account's view, led by a warning naming every account, active or not, whose login needs `cswap login`. */
async function showStatus(orca: OrcaWorkerApi, view: StatusView, expired: readonly Account[]): Promise<void> {
  const warned: StatusView =
    expired.length === 0
      ? view
      : {
          text: `Sign in ${expired.map((account) => `#${account.number}`).join(', ')} | ${view.text}`,
          tone: view.tone === 'danger' ? 'danger' : 'warning',
          tooltip: [...expired.map((account) => `Sign-in needed for ${account.name}: run cswap login ${account.number}`), view.tooltip].join('\n')
        }
  await orca.host.call('statusBar.update', {
    id: STATUS_ITEM,
    icon: expired.length === 0 ? 'gauge' : 'warning',
    text: clip(warned.text, MAX_TEXT),
    tone: warned.tone,
    tooltip: clip(warned.tooltip, MAX_TOOLTIP)
  })
}

/** Notifies once when an account's login starts needing `cswap login`, and again only after it was renewed. */
async function notifySignIn(orca: OrcaWorkerApi, account: Account): Promise<void> {
  const key = `signin:${account.email}:${account.organizationUuid}`
  const wasExpired = (await orca.storage.get(key)) === true
  if (account.loginExpired && !wasExpired) {
    await orca.host.call('notifications.show', {
      title: `Sign in again to ${account.name}`,
      body: `The stored login of ${account.name} has expired. Run cswap login ${account.number} in a terminal; until then cswap cannot use it.`
    })
  }
  // Written after the notification, so a failed one is tried again on the next poll.
  if (account.loginExpired !== wasExpired) await orca.storage.set(key, account.loginExpired)
}

/** The alert names auto-switch when it fires past cswap's own line: the account is still active there. */
function alertText(account: Account, window: NamedWindow, pct: number, { threshold, autoSwitch }: { threshold: number; autoSwitch: boolean }) {
  if (autoSwitch) {
    return {
      title: `Auto-switch did not switch: ${window.title} at ${percentText(pct)}`,
      body: `${account.name} is still the active account at ${percentText(pct)} of its ${window.title} usage, past cswap's auto-switch line (alert at ${percentText(threshold)}).`
    }
  }
  return {
    title: `Claude usage at ${percentText(pct)}: ${window.title}`,
    body: `${account.name} has spent ${percentText(pct)} of its ${window.title} usage (alert at ${percentText(threshold)}).`
  }
}

/** Once per window crossing; the usage of a window only falls at its reset, so once per account and reset. */
async function alertWindow(orca: OrcaWorkerApi, account: Account, window: NamedWindow, thresholds: AlertThresholds): Promise<void> {
  const pct = window.usage.pct
  // A model group cswap does not move on cannot be a failed move.
  if (pct === null || !isWatched(window, thresholds.lines)) return
  const session = window.kind === 'session'
  const threshold = session ? thresholds.fiveHour : thresholds.weekly
  const key = `alert:${account.email}:${account.organizationUuid}:${window.id}`
  const wasAbove = (await orca.storage.get(key)) === true
  const { above, notify } = nextAlert(wasAbove, pct, threshold)
  if (notify) {
    await orca.host.call('notifications.show', alertText(account, window, pct, { threshold, autoSwitch: !session || thresholds.autoSwitch }))
  }
  // Written after the notification, so a failed one is tried again on the next poll.
  if (above !== wasAbove) await orca.storage.set(key, above)
}

async function alertOnCrossing(orca: OrcaWorkerApi, active: ActiveAccount, thresholds: AlertThresholds): Promise<void> {
  if (active.kind !== 'managed') return
  const { account } = active
  await Promise.all(windowsOf(account).map((window) => alertWindow(orca, account, window, thresholds)))
}

/**
 * Each account's own cswap line at the last good `cswap list`, by e-mail and organization: `cswap status`
 * does not send it, and a failed list must not move the alert points.
 */
type OwnLines = Map<string, number | null>

/** What one poll leaves for the next and for the launch hook. */
type Memory = { ownLines: OwnLines; launch: LaunchState }

async function refreshStatus(orca: OrcaWorkerApi, { run, now }: WorkerDeps, readConfig: ConfigReader, { ownLines, launch }: Memory): Promise<void> {
  let active: ActiveAccount
  let override: number | null
  let config: AutoSwitchConfig | null
  try {
    active = parseStatus(await run('status'), now())
    override = await readOverride(orca)
    config = await readConfig()
  } catch (error) {
    launch.accounts = null
    const tooltip = clip(message(error), MAX_TOOLTIP)
    await orca.host.call('statusBar.update', { id: STATUS_ITEM, icon: 'gauge', text: 'cswap: error', tone: 'danger', tooltip })
    return
  }
  let listError: string | null = null
  // Without the list, the active account's own `relogin_required` from `cswap status` still warns,
  // and a renewed one still clears its notified marker.
  let accounts: Account[] = active.kind === 'managed' ? [active.account] : []
  let expired = accounts.filter((account) => account.loginExpired)
  // The list covers the accounts that are not active, and only it carries `loginExpiresAt`. It runs
  // after the status so one poll starts one cswap process at a time; a panel refresh may still run
  // beside it.
  try {
    // A disabled account is held out of rotation on purpose: no warning for it unless it is in use.
    // A healthy one stays in, so its notified marker is cleared.
    const listed = parseList(await run('list'), now())
    for (const account of listed) ownLines.set(accountKey(account), account.threshold)
    launch.accounts = listed
    accounts = listed.filter((account) => account.active || !account.disabled || !account.loginExpired)
    expired = accounts.filter((account) => account.loginExpired)
  } catch (error) {
    launch.accounts = null
    listError = message(error)
  }
  // Before the first good list, cswap's global line stands in for the account's own.
  const own = active.kind === 'managed' ? (ownLines.get(accountKey(active.account)) ?? null) : null
  const thresholds = alertThresholds(linesOf(own, config), override)
  let view = activeView(active, thresholds.lines)
  if (listError !== null) view = { ...view, tooltip: `Sign-ins not checked: ${listError}\n${view.tooltip}` }
  await showStatus(orca, view, expired)
  await alertOnCrossing(orca, active, thresholds)
  await Promise.all(accounts.map((account) => notifySignIn(orca, account)))
}

async function listAccounts(orca: OrcaWorkerApi, { run, now }: WorkerDeps, readConfig: ConfigReader, launch: LaunchState): Promise<AccountsAnswer> {
  try {
    const list = await run('list')
    const fetchedAt = now()
    const accounts = parseList(list, fetchedAt)
    const override = await readOverride(orca)
    const config = await readConfig()
    const { fiveHour } = alertThresholds(linesOf(accounts.find((account) => account.active)?.threshold ?? null, config), override)
    await pruneHandouts(orca, launch, fetchedAt)
    return { ok: true, accounts, threshold: fiveHour, config, fetchedAt, agents: runningAgents(launch) }
  } catch (error) {
    return { ok: false, error: message(error) }
  }
}

export function createWorker(deps: WorkerDeps) {
  let stop: (() => void) | undefined
  return {
    activate: async (orca: OrcaWorkerApi): Promise<void> => {
      const readConfig = configReader(orca, deps.run)
      const memory: Memory = { ownLines: new Map(), launch: { accounts: null, handouts: await loadHandouts(orca) } }
      orca.panels.handle('cswap.accounts', () => listAccounts(orca, deps, readConfig, memory.launch))
      registerLaunchHook(orca, memory.launch, deps.now)
      const poll = (): Promise<void> =>
        refreshStatus(orca, deps, readConfig, memory)
          .then(() => pruneHandouts(orca, memory.launch, deps.now()))
          .catch((error: unknown) => orca.log(`Status refresh failed: ${message(error)}`))
      stop = deps.every(POLL_MS, poll)
      await poll()
    },
    deactivate: (): void => {
      stop?.()
    }
  }
}

const worker = createWorker({
  run: createCswapRunner(execFile),
  every: (ms, task) => {
    const timer = setInterval(() => void task(), ms)
    return () => clearInterval(timer)
  },
  now: () => Date.now()
})

export default worker.activate
export const deactivate = worker.deactivate
