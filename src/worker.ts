// The plugin's worker: Orca keeps it running while the plugin is enabled, because it has a status
// bar item. It polls `cswap status --json` for the status bar and answers the panel's account list.
import { execFile } from 'node:child_process'
import type { OrcaWorkerApi } from 'orca/worker'
import { createCswapRunner, type RunCswap } from './cswap-command'
import { parseList, parseStatus, type ActiveAccount } from './cswap-json'
import type { AccountsAnswer } from './protocol'
import { nextAlert } from './usage-alert'

const STATUS_ITEM = 'cswap-usage'
const THRESHOLD_SETTING = 'usageThreshold'
const POLL_MS = 60_000

export type WorkerDeps = {
  run: RunCswap
  /** Calls `task` every `ms` until the returned function stops it. */
  every: (ms: number, task: () => Promise<void>) => () => void
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function percent(pct: number): string {
  return `${Math.round(pct)}%`
}

async function readThreshold(orca: OrcaWorkerApi): Promise<number> {
  const value = await orca.settings.get(THRESHOLD_SETTING)
  if (typeof value !== 'number') throw new Error(`The ${THRESHOLD_SETTING} setting is not a number`)
  return value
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
  const { name, fiveHourPct, usageStatus } = active.account
  if (fiveHourPct === null) {
    await orca.host.call('statusBar.update', { id: STATUS_ITEM, text: `${name}: 5h -`, tone: 'neutral', tooltip: `5-hour usage unknown (${usageStatus})` })
    return
  }
  await orca.host.call('statusBar.update', {
    id: STATUS_ITEM,
    text: `${name}: 5h ${percent(fiveHourPct)}`,
    tone: fiveHourPct >= threshold ? 'warning' : 'neutral',
    tooltip: `Active Claude account, ${percent(fiveHourPct)} of its 5-hour usage spent`
  })
}

async function alertOnCrossing(orca: OrcaWorkerApi, active: ActiveAccount, threshold: number): Promise<void> {
  if (active.kind !== 'managed' || active.account.fiveHourPct === null) return
  const { email, organizationUuid, name, fiveHourPct } = active.account
  const key = `alert:${email}:${organizationUuid}`
  const wasAbove = (await orca.storage.get(key)) === true
  const { above, notify } = nextAlert(wasAbove, fiveHourPct, threshold)
  if (notify) {
    await orca.host.call('notifications.show', {
      title: `Claude usage at ${percent(fiveHourPct)}`,
      body: `${name} has spent ${percent(fiveHourPct)} of its 5-hour usage (alert at ${percent(threshold)}).`
    })
  }
  // Written after the notification, so a failed one is tried again on the next poll.
  if (above !== wasAbove) await orca.storage.set(key, above)
}

async function refreshStatus(orca: OrcaWorkerApi, run: RunCswap): Promise<void> {
  let active: ActiveAccount
  let threshold: number
  try {
    active = parseStatus(await run('status'))
    threshold = await readThreshold(orca)
  } catch (error) {
    await orca.host.call('statusBar.update', { id: STATUS_ITEM, text: 'cswap: error', tone: 'danger', tooltip: message(error) })
    return
  }
  await showStatus(orca, active, threshold)
  await alertOnCrossing(orca, active, threshold)
}

async function listAccounts(run: RunCswap): Promise<AccountsAnswer> {
  try {
    return { ok: true, accounts: parseList(await run('list')) }
  } catch (error) {
    return { ok: false, error: message(error) }
  }
}

export function createWorker({ run, every }: WorkerDeps) {
  let stop: (() => void) | undefined
  return {
    activate: async (orca: OrcaWorkerApi): Promise<void> => {
      orca.panels.handle('cswap.accounts', () => listAccounts(run))
      const poll = (): Promise<void> =>
        refreshStatus(orca, run).catch((error: unknown) => orca.log(`Status refresh failed: ${message(error)}`))
      stop = every(POLL_MS, poll)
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
  }
})

export default worker.activate
export const deactivate = worker.deactivate
