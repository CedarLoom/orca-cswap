// The plugin's worker: Orca keeps it running while the plugin is enabled, because it has a status
// bar item. It polls `cswap status --json`, `cswap list --json` and `cswap config list --json` for the
// status bar and the alerts and posts each list to open panels, answers the panel's account list,
// switches an account on or off or to the active one, sets cswap's global and per-account switch lines,
// runs `cswap login N` and `cswap login` for the panel's sign-in buttons, adds accounts with `cswap add`
// and `cswap add-token -`, and removes one with `cswap remove N --yes`.
import { execFile, spawn } from 'node:child_process'
import type { OrcaWorkerApi } from 'orca/worker'
import { addCswapToken, createCswapRunner, startCswapLogin, type CswapLogin, type RunCswap } from './cswap-command'
import { parseConfig, parseList, parseStatus, parseSwitch, type Account, type ActiveAccount, type AutoSwitchConfig } from './cswap-json'
import {
  accountKey,
  isLimit,
  MODEL_CHOICES,
  type AccountLimitInput,
  type AccountRef,
  type AccountsAnswer,
  type ChangeAnswer,
  type LimitInput,
  type LoginAnswer,
  type LoginCodeInput,
  type ModelsInput,
  type Outcome,
  type SetOnInput,
  type SignInTarget,
  type TokenInput,
  signInTargetKey
} from './protocol'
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
  /** Starts `cswap login N`, or `cswap login` for a new account when null. */
  login: (number: number | null) => CswapLogin
  /** Runs `cswap add-token -` with the key on its stdin. */
  addToken: (token: string) => Promise<void>
  /** Calls `task` every `ms` until the returned function stops it. */
  every: (ms: number, task: () => Promise<void>) => () => void
  /** Milliseconds since the epoch. */
  now: () => number
}

/** Orca refuses a post over 256 KiB, and cswap may print a stderr line of up to 1 MiB. */
const MAX_ERROR = 500

function message(error: unknown): string {
  return clip(error instanceof Error ? error.message : String(error), MAX_ERROR)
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

function signInKey(key: string): string {
  return `signin:${key}`
}

/** Notifies once when an account's login starts needing `cswap login`, and again only after it was renewed. */
async function notifySignIn(orca: OrcaWorkerApi, account: Account): Promise<void> {
  const key = signInKey(accountKey(account))
  const wasExpired = (await orca.storage.get(key)) === true
  if (account.loginExpired && !wasExpired) {
    await orca.host.call('notifications.show', {
      title: `Sign in again to ${account.name}`,
      body: `The stored login of ${account.name} has expired. Sign in again from the cswap panel, or run cswap login ${account.number} in a terminal; until then cswap cannot use it.`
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
  if (pct === null) return
  // A model group cswap does not move on cannot be a failed move.
  const watched = isWatched(window, thresholds.lines)
  const session = window.kind === 'session'
  const threshold = session ? thresholds.fiveHour : thresholds.weekly
  const key = `alert:${accountKey(account)}:${window.id}`
  const wasAbove = (await orca.storage.get(key)) === true
  const { above, notify } = nextAlert(wasAbove, pct, threshold)
  // An inactive account or an unwatched window only clears its marker, so it alerts once active and watched again above its point.
  const alerting = watched && account.active
  if (notify && alerting) {
    await orca.host.call('notifications.show', alertText(account, window, pct, { threshold, autoSwitch: !session || thresholds.autoSwitch }))
  }
  // Written after the notification, so a failed one is tried again on the next poll.
  if (above !== wasAbove && (alerting || !above)) await orca.storage.set(key, above)
}

/** Waits for every notification, so one that fails keeps none of the others from showing or writing its marker. */
async function settleNotices(orca: OrcaWorkerApi, notices: Promise<void>[]): Promise<void> {
  for (const result of await Promise.allSettled(notices)) {
    if (result.status === 'rejected') orca.log(`Notification failed: ${message(result.reason)}`)
  }
}

/** `inactive`: the listed accounts that are not active, each with its own alert points. */
async function alertOnCrossing(orca: OrcaWorkerApi, active: ActiveAccount, thresholds: AlertThresholds, inactive: [Account, AlertThresholds][]): Promise<void> {
  const accounts: [Account, AlertThresholds][] = active.kind === 'managed' ? [[active.account, thresholds], ...inactive] : inactive
  await settleNotices(orca, accounts.flatMap(([account, points]) => windowsOf(account).map((window) => alertWindow(orca, account, window, points))))
}

/**
 * Each account's own cswap line at the last good `cswap list`, and whether its sign-in had expired by
 * `loginExpiresAt` alone, by e-mail and organization: `cswap status` sends neither, and a failed list must not move
 * the alert points or clear a sign-in marker only the list could set.
 */
type Listed = Map<string, { threshold: number | null; expiredByDate: boolean }>

function sameAccount(a: Pick<Account, 'email' | 'organizationUuid'>, b: Pick<Account, 'email' | 'organizationUuid'>): boolean {
  return a.email === b.email && a.organizationUuid === b.organizationUuid
}

/**
 * Without the list, the active account's own `relogin_required` from `cswap status` still warns, and a renewed one
 * still clears its notified marker. One the last good list found expired by `loginExpiresAt` alone keeps it, as the
 * status cannot see that date: its renewal during a list outage shows at the next good list.
 */
function listedFacts(account: Account): { threshold: number | null; expiredByDate: boolean } {
  return { threshold: account.threshold, expiredByDate: account.loginExpired && account.usageStatus !== 'relogin_required' }
}

/**
 * Clears the cached date-expiry flag and stored sign-in marker for accounts whose sign-in was verified
 * renewed outside the poll, so a later expiry still notifies even if background list reads keep failing.
 * Runs inside the poll queue so an earlier in-flight poll cannot raise a duplicate notice for the old expiry.
 */
async function clearRenewed(orca: OrcaWorkerApi, lastListed: Listed, renewed: Set<string>): Promise<void> {
  if (renewed.size === 0) return
  await settleNotices(
    orca,
    [...renewed].map(async (key) => {
      const previous = lastListed.get(key)
      if (previous !== undefined) lastListed.set(key, { ...previous, expiredByDate: false })
      const storageKey = signInKey(key)
      if ((await orca.storage.get(storageKey)) === true) await orca.storage.set(storageKey, false)
      renewed.delete(key)
    })
  )
}

function statusAccounts(active: ActiveAccount, lastListed: Listed): Account[] {
  if (active.kind !== 'managed') return []
  const expiredByDate = lastListed.get(accountKey(active.account))?.expiredByDate === true
  return expiredByDate && !active.account.loginExpired ? [] : [active.account]
}

async function refreshStatus(orca: OrcaWorkerApi, { run, now }: WorkerDeps, readConfig: ConfigReader, lastListed: Listed): Promise<boolean> {
  let active: ActiveAccount
  let override: number | null
  let config: AutoSwitchConfig | null
  try {
    active = parseStatus(await run('status'), now())
    override = await readOverride(orca)
    config = await readConfig()
  } catch (error) {
    const tooltip = clip(message(error), MAX_TOOLTIP)
    await orca.host.call('statusBar.update', { id: STATUS_ITEM, icon: 'gauge', text: 'cswap: error', tone: 'danger', tooltip })
    return false
  }
  let listError: string | null = null
  let reading: AccountsReading | null = null
  let inactive: [Account, AlertThresholds][] = []
  let accounts = statusAccounts(active, lastListed)
  let expired = accounts.filter((account) => account.loginExpired)
  // The list covers the accounts that are not active, and only it carries `loginExpiresAt`. It runs
  // after the status so one poll starts one cswap process at a time; a panel refresh may still run
  // beside it.
  try {
    // A disabled account is held out of rotation on purpose: no warning for it unless it is in use.
    // A healthy one stays in, so its notified marker is cleared.
    // Stamped before the read: the panel orders lists by when cswap was asked. Sign-ins expire by the time it answered.
    const fetchedAt = now()
    const listed = parseList(await run('list'), now())
    reading = accountsReading(listed, fetchedAt, override, config)
    for (const account of listed) lastListed.set(accountKey(account), listedFacts(account))
    // The status account is the active one even when the list, read later, says otherwise.
    const activeKey = active.kind === 'managed' ? accountKey(active.account) : null
    inactive = listed.filter((account) => !account.active && accountKey(account) !== activeKey).map((account) => [account, alertThresholds(linesOf(account.threshold, config), override)])
    accounts = listed.filter((account) => account.active || !account.disabled || !account.loginExpired)
    expired = accounts.filter((account) => account.loginExpired)
  } catch (error) {
    listError = message(error)
  }
  // Before the first good list, cswap's global line stands in for the account's own.
  const own = active.kind === 'managed' ? (lastListed.get(accountKey(active.account))?.threshold ?? null) : null
  const thresholds = alertThresholds(linesOf(own, config), override)
  let view = activeView(active, thresholds.lines)
  if (listError !== null) view = { ...view, tooltip: `Sign-ins not checked: ${listError}\n${view.tooltip}` }
  await showStatus(orca, view, expired)
  // Open panels show it without asking; a failed list leaves them on their last one.
  const posted = postReading(orca, reading)
  await alertOnCrossing(orca, active, thresholds, inactive)
  await settleNotices(orca, accounts.map((account) => notifySignIn(orca, account)))
  return posted
}

type AccountsReading = Extract<AccountsAnswer, { ok: true }>

/** The largest post Orca delivers to a panel; it drops a larger one without a word. */
const MAX_POST_BYTES = 256 * 1024

/** Posts a reading to the open panels; false for none, or one too large to post, which the panel requests itself. */
function postReading(orca: OrcaWorkerApi, reading: AccountsReading | null): boolean {
  if (reading === null || Buffer.byteLength(JSON.stringify(reading)) > MAX_POST_BYTES) return false
  orca.panels.post('cswap.accounts', reading)
  return true
}

/** The panel's view of `cswap list`: its alert point is the listed active account's. */
function accountsReading(accounts: Account[], fetchedAt: number, override: number | null, config: AutoSwitchConfig | null): AccountsReading {
  const { fiveHour } = alertThresholds(linesOf(accounts.find((account) => account.active)?.threshold ?? null, config), override)
  return { ok: true, accounts, threshold: fiveHour, config, fetchedAt }
}

async function listAccounts(orca: OrcaWorkerApi, { run, now }: WorkerDeps, readConfig: ConfigReader): Promise<AccountsAnswer> {
  try {
    // Stamped before the read: the panel orders lists by when cswap was asked. Sign-ins expire by the time it answered.
    const fetchedAt = now()
    const accounts = parseList(await run('list'), now())
    return accountsReading(accounts, fetchedAt, await readOverride(orca), await readConfig())
  } catch (error) {
    return { ok: false, error: message(error) }
  }
}

function isAccountRef(input: unknown): input is AccountRef {
  if (typeof input !== 'object' || input === null) return false
  const { number, email, organizationUuid } = input as Partial<Record<keyof AccountRef, unknown>>
  return Number.isInteger(number) && Number(number) >= 1 && typeof email === 'string' && typeof organizationUuid === 'string'
}

function isSetOnInput(input: unknown): input is SetOnInput {
  return isAccountRef(input) && 'on' in input && typeof input.on === 'boolean'
}

function isLimitInput(input: unknown): input is LimitInput {
  if (typeof input !== 'object' || input === null) return false
  const { key, pct } = input as Partial<Record<keyof LimitInput, unknown>>
  return (key === 'threshold' && isLimit(pct)) || (key === 'weeklyThreshold' && (pct === null || isLimit(pct)))
}

function isModelsInput(input: unknown): input is ModelsInput {
  if (typeof input !== 'object' || input === null) return false
  const { models } = input as Partial<Record<keyof ModelsInput, unknown>>
  return models === null || MODEL_CHOICES.some((choice) => choice === models)
}

function isAccountLimitInput(input: unknown): input is AccountLimitInput {
  return isAccountRef(input) && 'pct' in input && (input.pct === null || isLimit(input.pct))
}

function isTokenInput(input: unknown): input is TokenInput {
  return typeof input === 'object' && input !== null && typeof (input as Partial<Record<'token', unknown>>).token === 'string'
}

function isSignInTarget(input: unknown): input is SignInTarget {
  return input === null || isAccountRef(input)
}

/** One sign-in code: what the sign-in page shows, without spaces or control characters, which would end the line early. */
function isLoginCode(input: unknown): input is LoginCodeInput {
  if (typeof input !== 'object' || input === null) return false
  const { code } = input as Partial<Record<'code', unknown>>
  return typeof code === 'string' && code.length <= 512 && /^[^\s\p{Cc}]+$/u.test(code)
}

/** The account at `ref`'s slot; a slot number from an older list may name another account now. */
function atSlot(accounts: readonly Account[], ref: AccountRef): Account {
  const account = accounts.find((candidate) => candidate.number === ref.number)
  if (account === undefined || !sameAccount(account, ref)) throw new Error('The account list changed: refresh and try again')
  return account
}

async function listedAccount({ run, now }: WorkerDeps, ref: AccountRef): Promise<Account> {
  return atSlot(parseList(await run('list'), now()), ref)
}

/**
 * Starts `cswap login N` for an account that needs it: on a healthy one, cswap would replace a working login. A null
 * target starts `cswap login`, which adds the account that signs in, or renews it in its own slot; the list before it
 * tells its end whether cswap stored anything.
 */
async function startLogin(deps: WorkerDeps, target: SignInTarget, stopped: () => boolean): Promise<StartedLogin> {
  if (target === null) {
    const before = parseList(await deps.run('list'), deps.now())
    if (stopped()) throw new Error('The sign-in stopped before cswap login started')
    return { ...deps.login(null), before }
  }
  const account = await listedAccount(deps, target)
  if (!account.loginExpired) throw new Error(`${account.name} does not need a new sign-in`)
  // A deactivate or Cancel during the list: start nothing.
  if (stopped()) throw new Error('The sign-in stopped before cswap login started')
  return deps.login(account.number)
}

/** The keys of the accounts in `after` that `before` lacked, or that hold a new login: renewed, or expiring at another time. */
function storedSignIns(before: readonly Account[], after: readonly Account[]): string[] {
  // shortcut: an account added outside the panel during the sign-in also counts (the panel blocks its own adds), upgrade once cswap login reports what it stored in JSON.
  return after
    .filter((account) => {
      const was = before.find((old) => sameAccount(old, account))
      return was === undefined || (was.loginExpired && !account.loginExpired) || was.loginExpiresAt !== account.loginExpiresAt
    })
    .map(accountKey)
}

/** How a sign-in ended; `renewed` names the accounts whose login it stored, when the sign-in had no target. */
type LoginEnd = Outcome & { renewed?: string[] }

async function finishLogin(deps: WorkerDeps, target: SignInTarget, login: StartedLogin, stopped: () => boolean): Promise<LoginEnd | null> {
  try {
    await login.ended
    if (stopped()) return null
    if (target === null) {
      // cswap login exits 0 having stored nothing when the browser signed in the account Claude Code uses.
      const renewed = storedSignIns(login.before ?? [], parseList(await deps.run('list'), deps.now()))
      if (renewed.length === 0) {
        throw new Error('cswap added no account: the browser signed in to one cswap holds or Claude Code uses. Sign in to another one in a private window')
      }
      return { ok: true, renewed }
    }
    const account = await listedAccount(deps, target)
    if (account.loginExpired) throw new Error(`cswap still reports that ${account.name} needs a new sign-in`)
    return { ok: true }
  } catch (error) {
    return { ok: false, error: message(error) }
  }
}

/** Disables an account; an active one is first switched away from by cswap's rotation, which skips accounts that are off. */
async function switchOff(run: RunCswap, account: Account): Promise<void> {
  if (account.active && parseSwitch(await run('switch')).number === account.number) throw new Error(`cswap switched to ${account.name} itself, so it stays on`)
  try {
    await run(`disable ${account.number}`)
  } catch (error) {
    throw new Error(account.active ? `Switched away from ${account.name}, but it is still on: ${message(error)}` : message(error), { cause: error })
  }
}

/** Switches the account on or off. */
async function setOn({ run, now }: WorkerDeps, input: SetOnInput): Promise<void> {
  const accounts = parseList(await run('list'), now())
  const account = atSlot(accounts, input)
  if (account.disabled !== input.on) return
  if (input.on) {
    await run(`enable ${account.number}`)
    return
  }
  if (!accounts.some((other) => other !== account && !other.disabled)) throw new Error(`${account.name} is the last account that is on. Switch another account on first.`)
  // shortcut: the active flag is the list's, so cswap's auto-switch moving onto the account before the disable leaves it active and off (the panel shows both); upgrade once cswap disables and switches away in one command.
  await switchOff(run, account)
}

/** Makes the account the active one. cswap would switch to one that is off or whose sign-in expired: the panel's refusal is checked here. */
async function use(deps: WorkerDeps, ref: AccountRef): Promise<void> {
  const account = await listedAccount(deps, ref)
  if (account.active) return
  if (account.disabled) throw new Error(`${account.name} is off: switch it on first`)
  if (account.loginExpired) throw new Error(`${account.name} needs a new sign-in first`)
  // A `cswap move` between the list and the switch may have put another account at that slot,
  // including another organization with the same e-mail, which `cswap switch --json` does not name.
  const to = parseSwitch(await deps.run(`switch ${account.number}`))
  if (to.number !== account.number || to.email !== account.email) throw new Error(`cswap did not switch to ${account.name}`)
  const active = parseStatus(await deps.run('status'), deps.now())
  if (active.kind !== 'managed' || !sameAccount(active.account, account)) throw new Error(`cswap did not switch to ${account.name}`)
}

/**
 * Removes an account without cswap's prompt, which the panel's confirm stands in for; refuses the active one, whose login
 * Claude Code is using. A cswap without `remove --yes` refuses the option before it reads anything: then the account stays.
 */
async function remove(deps: WorkerDeps, ref: AccountRef): Promise<void> {
  const account = await listedAccount(deps, ref)
  if (account.active) throw new Error(`${account.name} is the active account: switch to another one first`)
  let said: string
  try {
    // shortcut: a `cswap move` between the list and the removal could put another account at that slot; upgrade once cswap removes by an account id that cannot move.
    said = await deps.run(`remove ${account.number} --yes`)
  } catch (error) {
    if (/unrecognized arguments: --yes/.test(message(error))) throw new Error(`This cswap asks before it removes: run cswap remove ${account.number} in a terminal`, { cause: error })
    throw error
  }
  if (!said.includes(`Account-${account.number} (${account.email})`)) throw new Error(`cswap may have removed another account than ${account.name}: ${said.trim()}`)
}

/** Sets a global switch line, or unsets the weekly one; cswap refuses a value outside its range. */
async function setLimit(run: RunCswap, { key, pct }: LimitInput): Promise<void> {
  await run(pct === null ? 'config unset autoswitch.weeklyThreshold' : `config set autoswitch.${key} ${pct}`)
}

async function setModels(run: RunCswap, { models }: ModelsInput): Promise<void> {
  await run(models === null ? 'config unset autoswitch.model' : `config set autoswitch.model ${models}`)
}

/** Sets or removes the account's own switch line; cswap refuses a value outside its range. */
async function setAccountLimit(deps: WorkerDeps, input: AccountLimitInput): Promise<void> {
  const account = await listedAccount(deps, input)
  const said = await deps.run(`threshold ${account.number} ${input.pct ?? '--unset'}`)
  // cswap names the account it changed: a `cswap move` between the list and the write shows here.
  // shortcut: two organizations of one e-mail swapped by that move still pass; upgrade once cswap takes an account id that cannot move.
  if (!said.includes(`Account-${account.number} (${account.email})`)) throw new Error(`cswap may have changed another account than ${account.name}: ${said.trim()}`)
}

/**
 * Answers the panel's on/off toggles, Use account presses, limits, adds and removals one at a time, so two cannot both pass the
 * last-account check, and queues a status refresh after each without waiting for it.
 */
function handleChanges(orca: OrcaWorkerApi, deps: WorkerDeps, queuePoll: () => number): void {
  let changes: Promise<unknown> = Promise.resolve()
  const change = (task: () => Promise<void>): Promise<ChangeAnswer> => {
    const answer = changes.then(async (): Promise<ChangeAnswer> => {
      let outcome: Outcome
      try {
        await task()
        outcome = { ok: true }
      } catch (error) {
        outcome = { ok: false, error: message(error) }
      }
      // Also after a failure: a switch may have run before it.
      return { ...outcome, refresh: queuePoll() }
    })
    changes = answer
    return answer
  }
  orca.panels.handle('cswap.setOn', async (input: unknown) =>
    isSetOnInput(input) ? change(() => setOn(deps, input)) : { ok: false, error: 'Not an account to switch on or off', refresh: 0 }
  )
  orca.panels.handle('cswap.use', async (input: unknown) =>
    isAccountRef(input) ? change(() => use(deps, input)) : { ok: false, error: 'Not an account to use', refresh: 0 }
  )
  orca.panels.handle('cswap.setLimit', async (input: unknown) =>
    isLimitInput(input) ? change(() => setLimit(deps.run, input)) : { ok: false, error: 'Not a limit from 0 to 100', refresh: 0 }
  )
  orca.panels.handle('cswap.setModels', async (input: unknown) =>
    isModelsInput(input) ? change(() => setModels(deps.run, input)) : { ok: false, error: 'Not a model choice', refresh: 0 }
  )
  orca.panels.handle('cswap.setAccountLimit', async (input: unknown) =>
    isAccountLimitInput(input) ? change(() => setAccountLimit(deps, input)) : { ok: false, error: 'Not an account limit from 0 to 100', refresh: 0 }
  )
  orca.panels.handle('cswap.remove', async (input: unknown) =>
    isAccountRef(input) ? change(() => remove(deps, input)) : { ok: false, error: 'Not an account to remove', refresh: 0 }
  )
  orca.panels.handle('cswap.add', async () =>
    change(async () => {
      await deps.run('add')
    })
  )
  // The key reaches only addToken, which checks it: never a log, a post or an error text.
  orca.panels.handle('cswap.addToken', async (input: unknown) =>
    isTokenInput(input) ? change(() => deps.addToken(input.token)) : { ok: false, error: 'Not an API key or setup-token', refresh: 0 }
  )
}

/** `cancelled`: the panel's Cancel stopped it, and it ends once cswap has cleaned up. */
type StartedLogin = CswapLogin & { before?: readonly Account[] }
type SignIn = { key: string; started: Promise<StartedLogin>; cancelled: boolean }

function stopLogin(signIn: SignIn): void {
  void signIn.started.then((login) => login.stop(), () => {})
}

/** The panel's code and Cancel for the running sign-in, which `running` answers; a cancelled one takes no code. */
function handleSignInSteps(orca: OrcaWorkerApi, running: () => SignIn | null): void {
  orca.panels.handle('cswap.loginCode', async (input: unknown): Promise<Outcome> => {
    if (!isLoginCode(input)) return { ok: false, error: 'Not a sign-in code' }
    const signIn = running()
    if (signIn === null || signIn.cancelled) return { ok: false, error: 'No sign-in is running' }
    try {
      ;(await signIn.started).send(input.code)
      return { ok: true }
    } catch (error) {
      return { ok: false, error: message(error) }
    }
  })
  orca.panels.handle('cswap.loginCancel', (input: unknown): Outcome => {
    if (!isSignInTarget(input)) return { ok: false, error: 'Not an account to sign in' }
    const signIn = running()
    if (signIn === null) return { ok: true }
    if (signIn.key !== signInTargetKey(input)) return { ok: false, error: 'Another account is signing in' }
    signIn.cancelled = true
    stopLogin(signIn)
    return { ok: true }
  })
}

/**
 * Answers the panel's sign-in requests, one `cswap login` at a time as cswap allows; returns what stops the
 * running one on deactivate, after which a sign-in's end runs no cswap, posts nothing and starts no poll.
 */
function handleSignIn(orca: OrcaWorkerApi, deps: WorkerDeps, queuePoll: () => number, onRenewed: (key: string) => void): () => void {
  let current: SignIn | null = null
  let stopped = false
  const begin = (target: SignInTarget): SignIn => {
    const signIn: SignIn = { key: signInTargetKey(target), started: startLogin(deps, target, () => stopped || signIn.cancelled), cancelled: false }
    current = signIn
    const end = (): void => {
      if (current === signIn) current = null
    }
    // A failed start reaches the panel as the answer to its request.
    void signIn.started.then(async (login) => {
      const ended = await finishLogin(deps, target, login, () => stopped)
      end()
      if (ended === null || stopped) return
      const { renewed = [signIn.key], ...outcome } = ended
      if (outcome.ok) for (const key of renewed) onRenewed(key)
      const refresh = queuePoll()
      orca.panels.post('cswap.loginEnded', { ...outcome, key: signIn.key, refresh })
    }, end)
    return signIn
  }
  orca.panels.handle('cswap.login', async (input: unknown): Promise<LoginAnswer> => {
    if (!isSignInTarget(input)) return { ok: false, error: 'Not an account to sign in' }
    if (stopped) return { ok: false, error: 'The plugin is stopping' }
    const signIn = current ?? begin(input)
    if (signIn.cancelled) return { ok: false, error: 'The cancelled sign-in is still stopping: try again in a moment' }
    if (signIn.key !== signInTargetKey(input)) return { ok: false, error: 'Another sign-in is running: finish it first' }
    try {
      return { ok: true, link: await (await signIn.started).link }
    } catch (error) {
      return { ok: false, error: message(error) }
    }
  })
  handleSignInSteps(orca, () => current)
  return () => {
    stopped = true
    if (current !== null) stopLogin(current)
  }
}

async function runRefresh(
  orca: OrcaWorkerApi,
  deps: WorkerDeps,
  readConfig: ConfigReader,
  state: { lastListed: Listed; renewed: Set<string>; deactivated: () => boolean }
): Promise<boolean> {
  try {
    await clearRenewed(orca, state.lastListed, state.renewed)
    if (state.deactivated()) return false
    return await refreshStatus(orca, deps, readConfig, state.lastListed)
  } catch (error) {
    orca.log(`Status refresh failed: ${message(error)}`)
    return false
  }
}

export function createWorker(deps: WorkerDeps) {
  let stop: (() => void) | undefined
  let stopSignIn: (() => void) | undefined
  // A change's refresh or a queued poll after deactivate runs no cswap and posts nothing.
  let deactivated = false
  // Numbered from the clock, so a restarted worker's refreshes pass every number an open panel still waits for.
  let refreshes = deps.now()
  return {
    activate: async (orca: OrcaWorkerApi): Promise<void> => {
      const readConfig = configReader(orca, deps.run)
      const lastListed: Listed = new Map()
      const renewed = new Set<string>()
      orca.panels.handle('cswap.accounts', () => listAccounts(orca, deps, readConfig))
      // One refresh at a time: a toggle's refresh and the timer's must not cross, or the older reading lands last.
      // At most one waits; it reads cswap when it starts, so later calls share it and its number.
      let polling: Promise<void> = Promise.resolve()
      let waiting: number | null = null
      const state = { lastListed, renewed, deactivated: () => deactivated }
      const runOne = async (refresh: number): Promise<void> => {
        waiting = null
        if (deactivated) return
        const listed = await runRefresh(orca, deps, readConfig, state)
        if (!deactivated) orca.panels.post('cswap.refreshed', { refresh, listed })
      }
      const queuePoll = (): number => {
        if (deactivated) return 0
        if (waiting !== null) return waiting
        const refresh = ++refreshes
        waiting = refresh
        polling = polling.then(() => runOne(refresh)).catch((error: unknown) => orca.log(`Status refresh failed: ${message(error)}`))
        return refresh
      }
      const poll = (): Promise<void> => {
        queuePoll()
        return polling
      }
      handleChanges(orca, deps, queuePoll)
      stopSignIn = handleSignIn(orca, deps, queuePoll, (key) => {
        renewed.add(key)
      })
      stop = deps.every(POLL_MS, poll)
      await poll()
    },
    deactivate: (): void => {
      deactivated = true
      stop?.()
      stopSignIn?.()
    }
  }
}

const worker = createWorker({
  run: createCswapRunner(execFile),
  login: (number) => startCswapLogin(spawn, number),
  addToken: (token) => addCswapToken(spawn, token),
  every: (ms, task) => {
    const timer = setInterval(() => void task(), ms)
    return () => clearInterval(timer)
  },
  now: () => Date.now()
})

export default worker.activate
export const deactivate = worker.deactivate
