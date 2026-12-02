// The plugin's worker: Orca keeps it running while the plugin is enabled, because it has a status
// bar item. It polls `cswap status --json` and `cswap list --json` for the status bar and answers the
// panel's account list.
import { execFile } from 'node:child_process'
import type { OrcaWorkerApi } from 'orca/worker'
import { createCswapRunner, type RunCswap } from './cswap-command'
import { parseList, parseStatus, type Account, type ActiveAccount } from './cswap-json'
import type { AccountsAnswer } from './protocol'
import { nextAlert } from './usage-alert'
import { highestPct, paceText, percentText, resetText, toneOf, windowsOf, type NamedWindow, type UsageTone } from './usage-windows'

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

async function readThreshold(orca: OrcaWorkerApi): Promise<number> {
  const value = await orca.settings.get(THRESHOLD_SETTING)
  if (typeof value !== 'number') throw new Error(`The ${THRESHOLD_SETTING} setting is not a number`)
  return value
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

function activeView(active: ActiveAccount, threshold: number): StatusView {
  if (active.kind === 'none') return { text: 'No Claude account', tone: 'neutral', tooltip: 'Claude Code is not logged in' }
  if (active.kind === 'unmanaged') return { text: active.email, tone: 'neutral', tooltip: 'Active Claude account, not managed by cswap' }
  const windows = windowsOf(active.account)
  const figures = windows.map((window) => `${window.short} ${percentText(window.usage.pct)}`).join(', ')
  return { text: `${active.account.name}: ${figures}`, tone: toneOf(highestPct(windows), threshold), tooltip: statusTooltip(active.account, windows) }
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

async function alertWindow(orca: OrcaWorkerApi, account: Account, window: NamedWindow, threshold: number): Promise<void> {
  const pct = window.usage.pct
  if (pct === null) return
  const key = `alert:${account.email}:${account.organizationUuid}:${window.id}`
  const wasAbove = (await orca.storage.get(key)) === true
  const { above, notify } = nextAlert(wasAbove, pct, threshold)
  if (notify) {
    await orca.host.call('notifications.show', {
      title: `Claude usage at ${percentText(pct)}: ${window.title}`,
      body: `${account.name} has spent ${percentText(pct)} of its ${window.title} usage (alert at ${percentText(threshold)}).`
    })
  }
  // Written after the notification, so a failed one is tried again on the next poll.
  if (above !== wasAbove) await orca.storage.set(key, above)
}

async function alertOnCrossing(orca: OrcaWorkerApi, active: ActiveAccount, threshold: number): Promise<void> {
  if (active.kind !== 'managed') return
  const { account } = active
  await Promise.all(windowsOf(account).map((window) => alertWindow(orca, account, window, threshold)))
}

async function refreshStatus(orca: OrcaWorkerApi, { run, now }: WorkerDeps): Promise<void> {
  let active: ActiveAccount
  let threshold: number
  try {
    active = parseStatus(await run('status'), now())
    threshold = await readThreshold(orca)
  } catch (error) {
    const tooltip = clip(message(error), MAX_TOOLTIP)
    await orca.host.call('statusBar.update', { id: STATUS_ITEM, icon: 'gauge', text: 'cswap: error', tone: 'danger', tooltip })
    return
  }
  let view = activeView(active, threshold)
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
    accounts = parseList(await run('list'), now()).filter((account) => account.active || !account.disabled || !account.loginExpired)
    expired = accounts.filter((account) => account.loginExpired)
  } catch (error) {
    view = { ...view, tooltip: `Sign-ins not checked: ${message(error)}\n${view.tooltip}` }
  }
  await showStatus(orca, view, expired)
  await alertOnCrossing(orca, active, threshold)
  await Promise.all(accounts.map((account) => notifySignIn(orca, account)))
}

async function listAccounts(orca: OrcaWorkerApi, { run, now }: WorkerDeps): Promise<AccountsAnswer> {
  try {
    const list = await run('list')
    const fetchedAt = now()
    const accounts = parseList(list, fetchedAt)
    return { ok: true, accounts, threshold: await readThreshold(orca), fetchedAt }
  } catch (error) {
    return { ok: false, error: message(error) }
  }
}

export function createWorker(deps: WorkerDeps) {
  let stop: (() => void) | undefined
  return {
    activate: async (orca: OrcaWorkerApi): Promise<void> => {
      orca.panels.handle('cswap.accounts', () => listAccounts(orca, deps))
      const poll = (): Promise<void> =>
        refreshStatus(orca, deps).catch((error: unknown) => orca.log(`Status refresh failed: ${message(error)}`))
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
