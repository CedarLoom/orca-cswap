// The plugin's worker: Orca keeps it running while the plugin is enabled, because it has a status
// bar item. It polls `cswap status --json` for the status bar and answers the panel's account list.
import { execFile } from 'node:child_process'
import type { OrcaWorkerApi } from 'orca/worker'
import { createCswapRunner, type RunCswap } from './cswap-command'
import { parseList, parseStatus, type Account, type ActiveAccount } from './cswap-json'
import type { AccountsAnswer } from './protocol'
import { nextAlert } from './usage-alert'
import { highestPct, paceText, percentText, resetText, toneOf, windowsOf, type NamedWindow } from './usage-windows'

const STATUS_ITEM = 'cswap-usage'
const THRESHOLD_SETTING = 'usageThreshold'
const POLL_MS = 60_000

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
  const login = account.loginExpired ? [`Login expired: run cswap login ${account.number}`] : []
  const usage = account.usageStatus === 'ok' ? [] : [`No usage reading: ${account.usageStatus.replaceAll('_', ' ')}`]
  return [`Active Claude account ${account.name}${plan}`, ...login, ...usage, ...windows.map(windowLine)].join('\n')
}

async function showStatus(orca: OrcaWorkerApi, active: ActiveAccount, threshold: number): Promise<void> {
  if (active.kind === 'none') {
    await orca.host.call('statusBar.update', { id: STATUS_ITEM, text: 'No Claude account', tone: 'neutral', tooltip: 'Claude Code is not logged in' })
    return
  }
  if (active.kind === 'unmanaged') {
    await orca.host.call('statusBar.update', { id: STATUS_ITEM, text: active.email, tone: 'neutral', tooltip: 'Active Claude account, not managed by cswap' })
    return
  }
  const windows = windowsOf(active.account)
  const figures = windows.map((window) => `${window.short} ${percentText(window.usage.pct)}`).join(', ')
  await orca.host.call('statusBar.update', {
    id: STATUS_ITEM,
    text: `${active.account.name}: ${figures}`,
    tone: toneOf(highestPct(windows), threshold),
    tooltip: statusTooltip(active.account, windows)
  })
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
    await orca.host.call('statusBar.update', { id: STATUS_ITEM, text: 'cswap: error', tone: 'danger', tooltip: message(error) })
    return
  }
  await showStatus(orca, active, threshold)
  await alertOnCrossing(orca, active, threshold)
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
