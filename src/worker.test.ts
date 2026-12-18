// Runs the worker's activate(orca) over a mock host, with recorded cswap output in place of cswap.
import { assert, mockHost, mountWorker, test, type TestWorker } from 'orca/testing'
import type { CswapLogin, CswapQuery } from './cswap-command'
import { autoSwitchConfig, ERROR_ENVELOPE, LIST, NOW, STATUS_EXPIRED, statusManaged, switchResult } from './cswap-fixtures'
import { createWorker } from './worker'

async function idle(): Promise<void> {}

/** `cswap list --json` with no accounts, for the tests that are not about the list. */
const NO_ACCOUNTS = '{"schemaVersion": 1, "activeAccountNumber": null, "accounts": []}'

/** cswap's defaults: auto-switch at 90% of 5 hours, and of a week while no weekly line is set. */
const CONFIG = autoSwitchConfig(90, null)

/** `threshold` and `remove`: what `cswap threshold N ...` and `cswap remove N --yes` print, naming the account they changed; an Error fails it. */
type Output = { status: string | (() => string | Promise<string>); list: string | (() => string); config: string; switch?: string; threshold?: string; remove?: string | Error }

/** What the fake cswap prints for a command that changes it. */
function written(query: CswapQuery, output: Output): string {
  if (query.startsWith('threshold')) return output.threshold ?? 'Set Account-2 (work@example.com) threshold to 70%.\n'
  if (query.startsWith('remove')) {
    if (output.remove instanceof Error) throw output.remove
    return output.remove ?? 'Removed Account-3 (lab@example.com)\n'
  }
  return query.startsWith('switch') ? (output.switch ?? '') : `cswap ${query}: done\n`
}

/**
 * A worker whose cswap answers from `output`; `poll()` runs one timer tick; `writes` records the commands
 * that change cswap, `queries` every command. `usageThreshold`: the setting, unset when null.
 */
async function start(output: Output, usageThreshold: number | null = 80, now = NOW) {
  let tick = idle
  const writes: CswapQuery[] = []
  const queries: CswapQuery[] = []
  const signIn = fakeSignIn()
  const tokens: string[] = []
  const worker = createWorker({
    login: signIn.begin,
    addToken: async (token) => {
      tokens.push(token)
      if (token === REFUSED_KEY) throw new Error('Error: Token cannot be used')
    },
    run: async (query) => {
      queries.push(query)
      if (query === 'list') return typeof output.list === 'function' ? output.list() : output.list
      if (query === 'status') return typeof output.status === 'function' ? output.status() : output.status
      if (query === 'config') return output.config
      writes.push(query)
      return written(query, output)
    },
    every: (_ms, task) => {
      tick = task
      return () => {}
    },
    now: () => now
  })
  const host = mockHost({ settings: usageThreshold === null ? {} : { usageThreshold } })
  const mounted = await mountWorker({ default: worker.activate, deactivate: worker.deactivate }, { host })
  return { host, mounted, writes, queries, signIn, tokens, poll: () => tick() }
}

/** A key the fake `cswap add-token` refuses. */
const REFUSED_KEY = 'sk-ant-api03-refused-key-0000'

const SIGN_IN_LINK = 'https://claude.com/cai/oauth/authorize?code=true&state=s1'

/** Stands in for `cswap login N` and `cswap login`: `started` records each slot, null for a new account, `typed` each code, `end` ends the latest. */
function fakeSignIn() {
  const started: (number | null)[] = []
  const typed: string[] = []
  const stopped: (number | null)[] = []
  let finish: ((error?: Error) => void) | undefined
  const begin = (number: number | null): CswapLogin => {
    started.push(number)
    const ended = new Promise<void>((resolve, reject) => {
      finish = (error) => (error === undefined ? resolve() : reject(error))
    })
    return {
      link: Promise.resolve(SIGN_IN_LINK),
      ended,
      send: (code) => typed.push(code),
      stop: () => stopped.push(number)
    }
  }
  return { begin, started, typed, stopped, end: (error?: Error) => finish?.(error) }
}

/** What the worker posted about sign-ins, without the account list each poll posts. */
function signInPosts(mounted: TestWorker) {
  return mounted.posts.filter((post) => post.event === 'cswap.loginEnded')
}

/** Lets the worker's handling of a sign-in's end run. */
async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

/** Account 1 of LIST, which needs a new sign-in. */
const PERSONAL = { number: 1, email: 'personal@example.com', organizationUuid: '' }

function isStatusUpdate(call: unknown): call is { text: string; tone: string } {
  return (
    typeof call === 'object' &&
    call !== null &&
    'text' in call &&
    typeof call.text === 'string' &&
    'tone' in call &&
    typeof call.tone === 'string'
  )
}

function statusBar(host: ReturnType<typeof mockHost>) {
  const last = host.callsOf('statusBar.update').at(-1)
  return isStatusUpdate(last) ? { text: last.text, tone: last.tone } : undefined
}

/** The icon and the first tooltip line of the last status bar update. */
function statusWarning(host: ReturnType<typeof mockHost>) {
  const last: unknown = host.callsOf('statusBar.update').at(-1)
  if (typeof last !== 'object' || last === null || !('icon' in last) || !('tooltip' in last) || typeof last.tooltip !== 'string') return undefined
  return { icon: last.icon, firstLine: last.tooltip.split('\n')[0] }
}

function titleOf(call: unknown): string {
  if (typeof call === 'object' && call !== null && 'title' in call && typeof call.title === 'string') return call.title
  throw new Error('notifications.show was called without a title')
}

function notified(host: ReturnType<typeof mockHost>): string[] {
  return host.callsOf('notifications.show').map(titleOf)
}

/** `list` with account `number` (1 by default) held out of rotation. */
function disabled(list: string, number = 1): string {
  return list.replace(`"number": ${number},`, `"number": ${number}, "disabled": true,`)
}

/** Account 2 of LIST, the active one. */
const WORK = { number: 2, email: 'work@example.com', organizationUuid: '00000000-0000-4000-8000-000000000002' }

void test('shows the active account and every usage window in the status bar, toned by the highest', async () => {
  const output = { status: statusManaged(42), list: NO_ACCOUNTS, config: CONFIG }
  const { host, mounted, poll } = await start(output)
  assert.deepEqual(statusBar(host), { text: 'work: 5h 42%, Week 31%, Fable 18%', tone: 'neutral' })

  output.status = statusManaged(91.4)
  await poll()
  assert.deepEqual(statusBar(host), { text: 'work: 5h 91%, Week 31%, Fable 18%', tone: 'warning' })

  output.status = statusManaged(42, 31, 96)
  await poll()
  assert.deepEqual(statusBar(host), { text: 'work: 5h 42%, Week 31%, Fable 96%', tone: 'danger' })
  assert.deepEqual(mounted.refusals, [])
  await mounted.deactivate()
})

void test('notifies once per crossing of the threshold in each window, not on every refresh', async () => {
  // The setting puts the 5-hour alert at 80, cswap's weekly line of 75 puts the weekly ones at 80, and
  // autoswitch.model makes Fable's window bind the move.
  const output = { status: statusManaged(42), list: NO_ACCOUNTS, config: autoSwitchConfig(90, 75, 'Opus, Fable') }
  const { host, mounted, poll } = await start(output)
  // One tick at a time: each reads the alert state the previous one stored.
  const pollWith = async (status: string): Promise<void> => {
    output.status = status
    await poll()
  }
  await pollWith(statusManaged(85))
  await pollWith(statusManaged(90))
  await pollWith(statusManaged(50))
  await pollWith(statusManaged(81))
  await pollWith(statusManaged(81, 80))
  await pollWith(statusManaged(81, 82, 85))
  await pollWith(statusManaged(81, 82, 90))
  await pollWith(statusManaged(81, 82, 10))
  await pollWith(statusManaged(81, 82, 81))
  // `cswap move` put another account in the same slot: its crossings are its own.
  await pollWith(statusManaged(88, 20, 20).replace('work@example.com', 'team@example.com'))
  assert.deepEqual(notified(host), [
    'Claude usage at 85%: Session, 5 hours',
    'Claude usage at 81%: Session, 5 hours',
    'Auto-switch did not switch: Week, all models at 80%',
    'Auto-switch did not switch: Week, Fable at 85%',
    'Auto-switch did not switch: Week, Fable at 81%',
    'Claude usage at 88%: Session, 5 hours'
  ])
  assert.deepEqual(host.data().storage, {
    'alert:work@example.com:00000000-0000-4000-8000-000000000002:fiveHour': true,
    'alert:work@example.com:00000000-0000-4000-8000-000000000002:sevenDay': true,
    'alert:work@example.com:00000000-0000-4000-8000-000000000002:scoped:Fable': true,
    'alert:team@example.com:00000000-0000-4000-8000-000000000002:fiveHour': true
  })
  await mounted.deactivate()
})

/** The notification titles after one poll per entry of `statuses`, with cswap's settings from `config`. */
async function alertsAfter(config: string, usageThreshold: number | null, statuses: string[]): Promise<string[]> {
  const output = { status: statusManaged(0, 0, 0), list: NO_ACCOUNTS, config }
  const { host, mounted, poll } = await start(output, usageThreshold)
  // One tick at a time: each reads the alert state the previous one stored.
  await statuses.reduce(async (previous, status) => {
    await previous
    output.status = status
    await poll()
  }, Promise.resolve())
  await mounted.deactivate()
  return notified(host)
}

void test('alerts once, naming auto-switch, when the active account passes cswap 5-hour line plus 5', async () => {
  const alerts = await alertsAfter(CONFIG, null, [statusManaged(85), statusManaged(94), statusManaged(96), statusManaged(97)])
  assert.deepEqual(alerts, ['Auto-switch did not switch: Session, 5 hours at 96%'])
})

void test('caps the derived 5-hour alert at 100', async () => {
  const alerts = await alertsAfter(autoSwitchConfig(98, 95), null, [statusManaged(99.4), statusManaged(100)])
  assert.deepEqual(alerts, ['Auto-switch did not switch: Session, 5 hours at 100%'])
})

void test('alerts once when the weekly usage passes cswap weekly line plus 5', async () => {
  const alerts = await alertsAfter(autoSwitchConfig(90, 85), null, [statusManaged(42, 85), statusManaged(42, 89), statusManaged(42, 90), statusManaged(42, 91)])
  assert.deepEqual(alerts, ['Auto-switch did not switch: Week, all models at 90%'])
})

void test('alerts at the active account own cswap line plus 5, which the weekly window follows without a weekly line', async () => {
  // cswap status does not carry the account's own line; its row in cswap list does.
  const list = LIST.replace('"number": 2,', '"number": 2, "threshold": 60,')
  const output = { status: statusManaged(64, 64), list, config: CONFIG }
  const { host, mounted, poll } = await start(output, null)
  output.status = statusManaged(66, 66)
  await poll()
  // Account 1 of LIST also gets its sign-in notification, which this test is not about.
  assert.deepEqual(
    notified(host).filter((title) => title.startsWith('Auto-switch')),
    ['Auto-switch did not switch: Session, 5 hours at 66%', 'Auto-switch did not switch: Week, all models at 66%']
  )
  await mounted.deactivate()
})

void test('keeps the active account own cswap line when one read of cswap list fails', async () => {
  const list = LIST.replace('"number": 2,', '"number": 2, "threshold": 60,')
  const output = { status: statusManaged(70), list, config: CONFIG }
  const { host, mounted, poll } = await start(output, null)
  output.list = 'Usage: cswap [-h]'
  await poll()
  output.list = list
  await poll()
  assert.deepEqual(
    notified(host).filter((title) => title.startsWith('Auto-switch')),
    ['Auto-switch did not switch: Session, 5 hours at 70%']
  )
  await mounted.deactivate()
})

void test('falls back to cswap default line plus 5 when cswap settings cannot be read', async () => {
  const alerts = await alertsAfter('Usage: cswap [-h]', null, [statusManaged(94), statusManaged(95)])
  assert.deepEqual(alerts, ['Auto-switch did not switch: Session, 5 hours at 95%'])
})

void test('keeps the last auto-switch lines read when one read of cswap settings fails', async () => {
  const output = { status: statusManaged(42, 85), list: NO_ACCOUNTS, config: autoSwitchConfig(90, 80) }
  const { host, mounted, poll } = await start(output, null)
  output.config = 'Usage: cswap [-h]'
  await poll()
  output.config = autoSwitchConfig(90, 80)
  await poll()
  assert.deepEqual(notified(host), ['Auto-switch did not switch: Week, all models at 85%'])
  await mounted.deactivate()
})

void test('alerts at the usageThreshold setting for 5 hours only when it is set', async () => {
  const alerts = await alertsAfter(CONFIG, 80, [statusManaged(79, 85), statusManaged(85, 85)])
  assert.deepEqual(alerts, ['Claude usage at 85%: Session, 5 hours'])
})

void test('alerts the weekly window at cswap 5-hour line when no weekly line is set', async () => {
  const alerts = await alertsAfter(autoSwitchConfig(80, null), null, [statusManaged(42, 79), statusManaged(42, 85)])
  assert.deepEqual(alerts, ['Auto-switch did not switch: Week, all models at 85%'])
})

void test('does not alert a model group cswap does not move on', async () => {
  const alerts = await alertsAfter(CONFIG, null, [statusManaged(42, 31, 94), statusManaged(42, 31, 96)])
  assert.deepEqual(alerts, [])
})

/** LIST with lab, account 3, active, and work, account 2, not active at `fiveHour` percent of its 5 hours. */
function workInactive(fiveHour: number): string {
  return LIST.replace('"active": true', '"active": false')
    .replace(/("email": "lab@example.com",[^}]*?"active": )false/, '$1true')
    .replace('"pct": 42,', `"pct": ${fiveHour},`)
}

void test('alerts an account only while it is active, and again once its usage fell below its point while it was not', async () => {
  const labActive = statusManaged(20)
    .replace('"number":2', '"number":3')
    .replace('work@example.com', 'lab@example.com')
    .replace('00000000-0000-4000-8000-000000000002', '')
  const output = { status: labActive, list: workInactive(86), config: CONFIG }
  const { host, mounted, poll } = await start(output)
  const pollWith = async (status: string, list: string): Promise<void> => {
    output.status = status
    output.list = list
    await poll()
  }
  await pollWith(statusManaged(87), LIST)
  await pollWith(labActive, workInactive(42))
  await pollWith(statusManaged(85), LIST)
  assert.deepEqual(
    notified(host).filter((title) => !title.startsWith('Sign in')),
    ['Claude usage at 87%: Session, 5 hours', 'Claude usage at 85%: Session, 5 hours']
  )
  await mounted.deactivate()
})

void test('alerts a model group named again above its point after it reset while not named', async () => {
  const output = { status: statusManaged(42, 31, 96), list: NO_ACCOUNTS, config: autoSwitchConfig(90, null, 'Fable') }
  const { host, mounted, poll } = await start(output, null)
  output.config = CONFIG
  output.status = statusManaged(42, 31, 10)
  await poll()
  output.status = statusManaged(42, 31, 96)
  await poll()
  output.config = autoSwitchConfig(90, null, 'Fable')
  await poll()
  assert.deepEqual(notified(host), ['Auto-switch did not switch: Week, Fable at 96%', 'Auto-switch did not switch: Week, Fable at 96%'])
  await mounted.deactivate()
})

void test('warns in the status bar and notifies once when an account that is not active needs a new sign-in', async () => {
  // Account 1 of LIST is not active and its login expired before NOW.
  const renewed = LIST.replace('"loginExpiresAt": "2026-11-30T09:00:00Z"', '"loginExpiresAt": "2027-01-15T09:00:00Z"')
  const output = { status: statusManaged(42), list: LIST, config: CONFIG }
  const { host, mounted, poll } = await start(output)
  await poll()
  assert.deepEqual(statusBar(host), { text: 'Sign in #1 | work: 5h 42%, Week 31%, Fable 18%', tone: 'warning' })
  assert.deepEqual(statusWarning(host), { icon: 'warning', firstLine: 'Sign-in needed for personal@example.com: run cswap login 1' })

  output.list = renewed
  await poll()
  assert.deepEqual(statusBar(host), { text: 'work: 5h 42%, Week 31%, Fable 18%', tone: 'neutral' })

  output.list = LIST
  await poll()
  assert.deepEqual(mounted.refusals, [])
  assert.deepEqual(notified(host), ['Sign in again to personal@example.com', 'Sign in again to personal@example.com'])
  await mounted.deactivate()
})

void test('still warns for an active account cswap status reports as needing a new sign-in when cswap list fails', async () => {
  const output = { status: STATUS_EXPIRED.replace('"token_expired"', '"relogin_required"'), list: 'Usage: cswap [-h]', config: CONFIG }
  const { host, mounted } = await start(output)
  assert.deepEqual(statusBar(host), { text: 'Sign in #1 | personal@example.com: 5h -, Week -', tone: 'warning' })
  assert.deepEqual(statusWarning(host), { icon: 'warning', firstLine: 'Sign-in needed for personal@example.com: run cswap login 1' })
  assert.deepEqual(notified(host), ['Sign in again to personal@example.com'])
  await mounted.deactivate()
})

void test('keeps the sign-in marker of an account the list found expired while cswap list fails, so it notifies once', async () => {
  // cswap status names account 1 of LIST, expired only by its loginExpiresAt, which the status does not send.
  const output = { status: STATUS_EXPIRED, list: LIST, config: CONFIG }
  const { host, mounted, poll } = await start(output)
  output.list = 'Usage: cswap [-h]'
  await poll()
  output.list = LIST
  await poll()
  assert.deepEqual(notified(host), ['Sign in again to personal@example.com'])
  await mounted.deactivate()
})

void test('notifies again for an account the list found needing a new sign-in, renewed and expired again while cswap list fails', async () => {
  // The list sees account 1 as cswap status does: relogin_required, which the status reports too.
  const relogin = STATUS_EXPIRED.replace('"token_expired"', '"relogin_required"')
  const output = { status: relogin, list: LIST.replace('"token_expired"', '"relogin_required"'), config: CONFIG }
  const { host, mounted, poll } = await start(output)
  output.list = 'Usage: cswap [-h]'
  // Renewed: cswap status no longer reports relogin_required.
  output.status = STATUS_EXPIRED
  await poll()
  output.status = relogin
  await poll()
  assert.deepEqual(notified(host), ['Sign in again to personal@example.com', 'Sign in again to personal@example.com'])
  await mounted.deactivate()
})

void test('notifies again after a new sign-in renewed a date-expired account when background cswap list fails until the next expiry', async () => {
  const renewed = LIST.replace('"loginExpiresAt": "2026-11-30T09:00:00Z"', '"loginExpiresAt": "2027-01-15T09:00:00Z"')
  const output: Output = { status: STATUS_EXPIRED, list: LIST, config: CONFIG }
  const { host, mounted, poll, signIn } = await start(output)
  await mounted.request('cswap.login', null)
  let listCalls = 0
  output.list = () => (++listCalls === 1 ? renewed : 'Usage: cswap [-h]')
  signIn.end()
  await settle()
  await poll()
  assert.deepEqual(signInPosts(mounted), [{ event: 'cswap.loginEnded', payload: { ok: true, key: 'new', refresh: NOW + 2 } }])
  output.list = LIST
  await poll()
  assert.deepEqual(notified(host), ['Sign in again to personal@example.com', 'Sign in again to personal@example.com'])
  await mounted.deactivate()
})

void test('notifies again after a verified sign-in for a date-expired account when background cswap list fails until the next expiry', async () => {
  const renewed = LIST.replace('"loginExpiresAt": "2026-11-30T09:00:00Z"', '"loginExpiresAt": "2027-01-15T09:00:00Z"')
  const output: Output = { status: STATUS_EXPIRED, list: LIST, config: CONFIG }
  const { host, mounted, poll, signIn } = await start(output)
  await mounted.request('cswap.login', PERSONAL)
  // The sign-in check reads the renewed list, then background polls fail until the account expires again.
  let listCalls = 0
  output.list = () => (++listCalls === 1 ? renewed : 'Usage: cswap [-h]')
  signIn.end()
  await settle()
  await poll()
  assert.deepEqual(signInPosts(mounted), [{ event: 'cswap.loginEnded', payload: { ok: true, key: 'personal@example.com:', refresh: NOW + 2 } }])
  output.list = LIST
  await poll()
  assert.deepEqual(notified(host), ['Sign in again to personal@example.com', 'Sign in again to personal@example.com'])
  await mounted.deactivate()
})

void test('notifies again for an active account whose login was renewed and expired again while cswap list fails', async () => {
  const relogin = STATUS_EXPIRED.replace('"token_expired"', '"relogin_required"')
  const output = { status: relogin, list: 'Usage: cswap [-h]', config: CONFIG }
  const { host, mounted, poll } = await start(output)
  output.status = STATUS_EXPIRED
  await poll()
  output.status = relogin
  await poll()
  assert.deepEqual(notified(host), ['Sign in again to personal@example.com', 'Sign in again to personal@example.com'])
  await mounted.deactivate()
})

void test('notifies again for an account whose login was renewed while it was disabled, then expired and was enabled', async () => {
  // Account 1 of LIST is not active and its login expired before NOW.
  const renewed = LIST.replace('"loginExpiresAt": "2026-11-30T09:00:00Z"', '"loginExpiresAt": "2027-01-15T09:00:00Z"')
  const output = { status: statusManaged(42), list: LIST, config: CONFIG }
  const { host, mounted, poll } = await start(output)
  output.list = disabled(renewed)
  await poll()
  output.list = disabled(LIST)
  await poll()
  output.list = LIST
  await poll()
  assert.deepEqual(notified(host), ['Sign in again to personal@example.com', 'Sign in again to personal@example.com'])
  await mounted.deactivate()
})

void test('neither warns nor notifies for an account that is disabled and not active', async () => {
  // Account 1 of LIST: not active, login expired, now held out of rotation.
  const output = { status: statusManaged(42), list: LIST.replace('"number": 1,', '"number": 1, "disabled": true,'), config: CONFIG }
  const { host, mounted } = await start(output)
  assert.deepEqual(statusBar(host), { text: 'work: 5h 42%, Week 31%, Fable 18%', tone: 'neutral' })
  assert.deepEqual(notified(host), [])
  await mounted.deactivate()
})

void test('shows an error instead of stale data when the shape is unknown', async () => {
  const output = { status: statusManaged(42), list: LIST, config: CONFIG }
  const { host, mounted, poll } = await start(output)
  output.status = '{"schemaVersion": 2, "active": {"email": "work@example.com"}}'
  output.list = '{"schemaVersion": 1, "accounts": null}'
  await poll()
  assert.deepEqual(statusBar(host), { text: 'cswap: error', tone: 'danger' })
  assert.deepEqual(await mounted.request('cswap.accounts'), {
    ok: false,
    error: 'Unexpected cswap output: accounts is not a list'
  })
  await mounted.deactivate()
})

void test('answers the panel with the accounts cswap lists, the threshold and the reading time', async () => {
  const { mounted } = await start({ status: statusManaged(42), list: LIST, config: CONFIG })
  const answer = await mounted.request('cswap.accounts')
  assert.deepEqual(answer.ok ? { names: answer.accounts.map((account) => account.name), threshold: answer.threshold, fetchedAt: answer.fetchedAt } : answer, {
    names: ['personal@example.com', 'work', 'lab'],
    threshold: 80,
    fetchedAt: NOW
  })
  await mounted.deactivate()
})

void test('switches the active account off by switching away through the rotation first, then disabling it', async () => {
  const { mounted, writes } = await start({ status: statusManaged(42), list: LIST, config: CONFIG, switch: switchResult(3) })
  assert.deepEqual(await mounted.request('cswap.setOn', { ...WORK, on: false }), { ok: true, refresh: NOW + 2 })
  assert.deepEqual(writes, ['switch', 'disable 2'])
  await mounted.deactivate()
})

void test('keeps the active account on when cswap did not switch away from it', async () => {
  const tries = [ERROR_ENVELOPE, switchResult(2, false), switchResult(2)].map(async (result) => {
    const { mounted, writes } = await start({ status: statusManaged(42), list: LIST, config: CONFIG, switch: result })
    const answer = await mounted.request('cswap.setOn', { ...WORK, on: false })
    await mounted.deactivate()
    return { said: answer.ok ? null : /managed yet|in rotation|itself/.exec(answer.error)?.[0], writes }
  })
  assert.deepEqual(await Promise.all(tries), [
    { said: 'managed yet', writes: ['switch'] },
    { said: 'in rotation', writes: ['switch'] },
    { said: 'itself', writes: ['switch'] }
  ])
})

void test('refuses to switch off the last account that is on, and an account the list no longer holds at that slot', async () => {
  const { mounted, writes } = await start({ status: statusManaged(42), list: disabled(disabled(LIST), 3), config: CONFIG, switch: switchResult(3) })
  const inputs = [{ ...WORK, on: false }, { ...WORK, email: 'lab@example.com', on: false }, { ...WORK, number: 3, on: true }]
  const answers = await Promise.all(inputs.map((input) => mounted.request('cswap.setOn', input)))
  assert.deepEqual(answers.map((answer) => answer.ok), [false, false, false])
  assert.deepEqual(writes, [])
  await mounted.deactivate()
})

void test('switches an account on with cswap enable alone, and an account already off off with nothing', async () => {
  const { mounted, writes } = await start({ status: statusManaged(42), list: disabled(LIST), config: CONFIG })
  const personal = { number: 1, email: 'personal@example.com', organizationUuid: '' }
  assert.deepEqual(await mounted.request('cswap.setOn', { ...personal, on: false }), { ok: true, refresh: NOW + 2 })
  assert.deepEqual(await mounted.request('cswap.setOn', { ...personal, on: true }), { ok: true, refresh: NOW + 3 })
  assert.deepEqual(writes, ['enable 1'])
  await mounted.deactivate()
})

void test('sets the global lines and an account own line through cswap, and refuses a value outside 0 to 100 or an account no longer at that slot', async () => {
  const { mounted, writes } = await start({ status: statusManaged(42), list: LIST, config: CONFIG })
  const answers = [
    await mounted.request('cswap.setLimit', { key: 'threshold', pct: 85 }),
    await mounted.request('cswap.setLimit', { key: 'weeklyThreshold', pct: 99.9 }),
    await mounted.request('cswap.setAccountLimit', { ...WORK, pct: 70 }),
    await mounted.request('cswap.setAccountLimit', { ...WORK, pct: null }),
    await mounted.request('cswap.setLimit', { key: 'threshold', pct: 101 }),
    await mounted.request('cswap.setAccountLimit', { ...WORK, pct: 85.25 }),
    await mounted.request('cswap.setAccountLimit', { ...WORK, email: 'lab@example.com', pct: 70 })
  ]
  assert.deepEqual(
    answers.map((answer) => answer.ok),
    [true, true, true, true, false, false, false]
  )
  assert.deepEqual(writes, ['config set autoswitch.threshold 85', 'config set autoswitch.weeklyThreshold 99.9', 'threshold 2 70', 'threshold 2 --unset'])
  await mounted.deactivate()
})

void test('unsets the weekly line, never the 5-hour one, and sets or unsets the model groups cswap switches on', async () => {
  const { mounted, writes } = await start({ status: statusManaged(42), list: LIST, config: CONFIG })
  const answers = [
    await mounted.request('cswap.setLimit', { key: 'weeklyThreshold', pct: null }),
    await mounted.request('cswap.setLimit', { key: 'threshold', pct: null }),
    await mounted.request('cswap.setModels', { models: 'Fable,Opus' }),
    await mounted.request('cswap.setModels', { models: null })
  ]
  assert.deepEqual(
    answers.map((answer) => answer.ok),
    [true, false, true, true]
  )
  assert.deepEqual(writes, ['config unset autoswitch.weeklyThreshold', 'config set autoswitch.model Fable,Opus', 'config unset autoswitch.model'])
  await mounted.deactivate()
})

void test('fails an account limit that cswap reports for another account, as after a cswap move', async () => {
  const { mounted } = await start({ status: statusManaged(42), list: LIST, config: CONFIG, threshold: 'Set Account-2 (lab@example.com) threshold to 70%.\n' })
  const answer = await mounted.request('cswap.setAccountLimit', { ...WORK, pct: 70 })
  assert.equal(answer.ok, false)
  await mounted.deactivate()
})

void test('signs in again with cswap login N, types the code into it while it runs, and posts ok once cswap list reports the account fine', async () => {
  const output = { status: statusManaged(42), list: LIST, config: CONFIG }
  const { mounted, signIn } = await start(output)
  assert.deepEqual(await mounted.request('cswap.login', PERSONAL), { ok: true, link: SIGN_IN_LINK })
  assert.deepEqual(await mounted.request('cswap.loginCode', { code: 'abc#123' }), { ok: true })
  // Asked again, as a reopened panel does, it answers the running sign-in.
  assert.deepEqual(await mounted.request('cswap.login', PERSONAL), { ok: true, link: SIGN_IN_LINK })
  const other = await mounted.request('cswap.login', { ...PERSONAL, number: 3, email: 'lab@example.com' })
  assert.equal(other.ok, false)
  assert.deepEqual([signIn.started, signIn.typed, signIn.stopped], [[1], ['abc#123'], []])

  output.list = LIST.replace('2026-11-30T09:00:00Z', '2027-02-01T09:00:00Z')
  signIn.end()
  await settle()
  assert.deepEqual(signInPosts(mounted), [{ event: 'cswap.loginEnded', payload: { ok: true, key: 'personal@example.com:', refresh: NOW + 2 } }])
  assert.deepEqual(await mounted.request('cswap.loginCode', { code: 'abc#123' }), { ok: false, error: 'No sign-in is running' })
  await mounted.deactivate()
})

void test('refuses a sign-in for an account that does not need one or is not at that slot, and a code that would end the line', async () => {
  const { mounted, signIn } = await start({ status: statusManaged(42), list: LIST, config: CONFIG })
  const answers = await Promise.all([WORK, { ...PERSONAL, number: 3 }].map((input) => mounted.request('cswap.login', input)))
  assert.deepEqual(answers.map((answer) => answer.ok), [false, false])
  assert.deepEqual(signIn.started, [])
  await mounted.request('cswap.login', PERSONAL)
  const codes = await Promise.all(['abc 123', 'abc\n123', ''].map((code) => mounted.request('cswap.loginCode', { code })))
  assert.deepEqual(codes.map((answer) => answer.ok), [false, false, false])
  assert.deepEqual(signIn.typed, [])
  await mounted.deactivate()
})

void test('posts the failure of a sign-in that ended while cswap still lists the account as needing one, and stops a running one on deactivate without posting its end', async () => {
  const { mounted, signIn, queries } = await start({ status: statusManaged(42), list: LIST, config: CONFIG })
  await mounted.request('cswap.login', PERSONAL)
  signIn.end()
  await settle()
  const [ended] = signInPosts(mounted)
  assert.match(JSON.stringify(ended?.payload), /"ok":false.*still reports that personal@example\.com needs a new sign-in/)
  await mounted.request('cswap.login', PERSONAL)
  await mounted.deactivate()
  await settle()
  assert.deepEqual([signIn.started, signIn.stopped], [[1, 1], [1]])
  const queried = queries.length
  // A stopped login ends with an error, as cswap's own does.
  signIn.end(new Error('The sign-in was stopped before it finished'))
  await settle()
  assert.equal(signInPosts(mounted).length, 1)
  assert.deepEqual(queries.slice(queried), [])
})

void test('posts at most 500 characters of a sign-in error, however long the line cswap printed', async () => {
  const { mounted, signIn } = await start({ status: statusManaged(42), list: LIST, config: CONFIG })
  await mounted.request('cswap.login', PERSONAL)
  signIn.end(new Error(`Error: ${'x'.repeat(300_000)}`))
  await settle()
  // The error plus the e-mail and the JSON around them.
  const posted = JSON.stringify(signInPosts(mounted)[0]?.payload)
  assert.match(posted, /"ok":false,"error":"Error: xxx/)
  assert.ok(posted.length <= 600, `posted ${posted.length} characters`)
  await mounted.deactivate()
})

/** Account 3 of LIST: on, not active, signed in. */
const LAB = { number: 3, email: 'lab@example.com', organizationUuid: '' }

/** `cswap status --json` with account 3 (`lab@example.com`) active, under `organizationUuid`. */
function statusLab(organizationUuid = ''): string {
  return statusManaged(42)
    .replace('"number":2', '"number":3')
    .replace('work@example.com', 'lab@example.com')
    .replace('00000000-0000-4000-8000-000000000002', organizationUuid)
}

void test('makes an account that is on and signed in the active one with cswap switch N', async () => {
  const { mounted, writes } = await start({ status: statusLab(), list: LIST, config: CONFIG, switch: switchResult(3) })
  assert.deepEqual(await mounted.request('cswap.use', LAB), { ok: true, refresh: NOW + 2 })
  assert.deepEqual(writes, ['switch 3'])
  await mounted.deactivate()
})

void test('switches to no account that is off, needs a new sign-in or is no longer at that slot, and none when it already is the active one', async () => {
  const { mounted, writes } = await start({ status: statusManaged(42), list: disabled(LIST, 3), config: CONFIG, switch: switchResult(3) })
  const answers = await Promise.all([LAB, PERSONAL, { ...LAB, number: 2 }].map((input) => mounted.request('cswap.use', input)))
  assert.deepEqual(
    answers.map((answer) => (answer.ok ? null : answer.error)),
    ['lab is off: switch it on first', 'personal@example.com needs a new sign-in first', 'The account list changed: refresh and try again']
  )
  assert.equal((await mounted.request('cswap.use', WORK)).ok, true)
  assert.deepEqual(writes, [])
  await mounted.deactivate()
})

void test('fails a Use account that cswap answered with a switch to another account, also one moved to that slot', async () => {
  const output = { status: statusLab(), list: LIST, config: CONFIG, switch: switchResult(2) }
  const { mounted } = await start(output)
  const errorOf = async (): Promise<string | null> => {
    const answer = await mounted.request('cswap.use', LAB)
    return answer.ok ? null : answer.error
  }
  assert.equal(await errorOf(), 'cswap did not switch to lab')
  output.switch = switchResult(3).replace('lab@example.com', 'moved@example.com')
  assert.equal(await errorOf(), 'cswap did not switch to lab')
  output.switch = switchResult(3)
  output.status = statusLab('00000000-0000-4000-8000-000000000004')
  assert.equal(await errorOf(), 'cswap did not switch to lab')
  await mounted.deactivate()
})

void test('posts the accounts each poll listed to the open panels, then refreshed with whether the list succeeded', async () => {
  const output = { status: statusManaged(42), list: LIST, config: CONFIG }
  const { mounted, poll } = await start(output)
  output.list = 'Usage: cswap [-h]'
  await poll()
  output.status = 'Usage: cswap [-h]'
  await poll()
  const posted = mounted.posts.map((post) =>
    post.event === 'cswap.accounts' && typeof post.payload === 'object' && post.payload !== null && 'fetchedAt' in post.payload && 'threshold' in post.payload
      ? { event: post.event, fetchedAt: post.payload.fetchedAt, threshold: post.payload.threshold }
      : { event: post.event, payload: post.payload }
  )
  assert.deepEqual(posted, [
    { event: 'cswap.accounts', fetchedAt: NOW, threshold: 80 },
    { event: 'cswap.refreshed', payload: { refresh: NOW + 1, listed: true } },
    { event: 'cswap.refreshed', payload: { refresh: NOW + 2, listed: false } },
    { event: 'cswap.refreshed', payload: { refresh: NOW + 3, listed: false } }
  ])
  await mounted.deactivate()
})

/** The payloads of the worker's `cswap.refreshed` posts. */
function refreshed(mounted: TestWorker) {
  return mounted.posts.filter((post) => post.event === 'cswap.refreshed').map((post) => post.payload)
}

void test('posts no list too large for a panel post, and reports its refresh as listing none', async () => {
  const output = { status: statusManaged(42), list: LIST, config: CONFIG }
  const { mounted, poll } = await start(output)
  const list: { accounts: object[] } = JSON.parse(LIST)
  const lab = list.accounts[2]
  const more = Array.from({ length: 600 }, (_, index) => ({ ...lab, number: index + 4, email: `lab${index}@example.com` }))
  output.list = JSON.stringify({ ...list, accounts: [...list.accounts, ...more] })
  const before = mounted.posts.length
  await poll()
  assert.deepEqual(mounted.posts.slice(before), [{ event: 'cswap.refreshed', payload: { refresh: NOW + 2, listed: false } }])
  await mounted.deactivate()
})

void test('numbers a restarted worker\'s refreshes past every number of the worker before it', async () => {
  const output = { status: statusManaged(42), list: LIST, config: CONFIG }
  const before = await start(output)
  await before.poll()
  await before.mounted.deactivate()
  const after = await start(output, 80, NOW + 60_000)
  await settle()
  assert.deepEqual(refreshed(before.mounted), [{ refresh: NOW + 1, listed: true }, { refresh: NOW + 2, listed: true }])
  assert.deepEqual(refreshed(after.mounted), [{ refresh: NOW + 60_001, listed: true }])
  await after.mounted.deactivate()
})

void test('answers changes with their queued refresh number without waiting, shares one waiting refresh, and posts accounts before refreshed', async () => {
  const held: ((value: string) => void)[] = []
  const output: Output = { status: statusManaged(42), list: LIST, config: CONFIG }
  const { mounted, poll } = await start(output)
  // Hold refresh 2 in flight so later changes queue refresh 3 and share it while it waits.
  output.status = () => new Promise<string>((resolve) => held.push(resolve))
  const inFlight = poll()
  await settle()
  assert.deepEqual(await mounted.request('cswap.setLimit', { key: 'threshold', pct: 85 }), { ok: true, refresh: NOW + 3 })
  assert.deepEqual(await mounted.request('cswap.setModels', { models: 'Fable' }), { ok: true, refresh: NOW + 3 })
  assert.equal((await mounted.request('cswap.setLimit', { key: 'threshold', pct: 101 })).refresh, 0)
  const beforeRelease = mounted.posts.length
  output.status = statusManaged(42)
  held[0]?.(statusManaged(42))
  await inFlight
  await settle()
  const after = mounted.posts.slice(beforeRelease).map((post) => (post.event === 'cswap.accounts' ? post.event : post))
  assert.deepEqual(after, [
    'cswap.accounts',
    { event: 'cswap.refreshed', payload: { refresh: NOW + 2, listed: true } },
    'cswap.accounts',
    { event: 'cswap.refreshed', payload: { refresh: NOW + 3, listed: true } }
  ])
  await mounted.deactivate()
})

void test('posts loginEnded with its queued refresh number before that refresh finishes', async () => {
  const held: ((value: string) => void)[] = []
  const output: Output = { status: statusManaged(42), list: LIST, config: CONFIG }
  const { mounted, signIn } = await start(output)
  await mounted.request('cswap.login', PERSONAL)
  output.list = LIST.replace('2026-11-30T09:00:00Z', '2027-02-01T09:00:00Z')
  output.status = () => new Promise<string>((resolve) => held.push(resolve))
  const before = mounted.posts.length
  signIn.end()
  await settle()
  assert.deepEqual(mounted.posts.slice(before), [
    { event: 'cswap.loginEnded', payload: { ok: true, key: 'personal@example.com:', refresh: NOW + 2 } }
  ])
  held[0]?.(statusManaged(42))
  await settle()
  const after = mounted.posts.slice(before).map((post) => (post.event === 'cswap.accounts' ? post.event : post))
  assert.deepEqual(after, [
    { event: 'cswap.loginEnded', payload: { ok: true, key: 'personal@example.com:', refresh: NOW + 2 } },
    'cswap.accounts',
    { event: 'cswap.refreshed', payload: { refresh: NOW + 2, listed: true } }
  ])
  await mounted.deactivate()
})

void test('cancels the running sign-in of the account that asks, and starts no other while it stops', async () => {
  const { mounted, signIn } = await start({ status: statusManaged(42), list: LIST, config: CONFIG })
  await mounted.request('cswap.login', PERSONAL)
  assert.equal((await mounted.request('cswap.loginCancel', LAB)).ok, false)
  assert.deepEqual(signIn.stopped, [])
  assert.deepEqual(await mounted.request('cswap.loginCancel', PERSONAL), { ok: true })
  await settle()
  assert.deepEqual(signIn.stopped, [1])
  const again = await mounted.request('cswap.login', PERSONAL)
  assert.equal(again.ok, false)
  assert.deepEqual(await mounted.request('cswap.loginCode', { code: 'abc#123' }), { ok: false, error: 'No sign-in is running' })

  signIn.end(new Error('The sign-in was stopped before it finished'))
  await settle()
  assert.deepEqual(await mounted.request('cswap.login', PERSONAL), { ok: true, link: SIGN_IN_LINK })
  assert.deepEqual(signIn.started, [1, 1])
  assert.deepEqual(await mounted.request('cswap.loginCancel', LAB), { ok: false, error: 'Another account is signing in' })
  await mounted.deactivate()
})

void test('adds the signed-in account with cswap add and answers with the refresh after it', async () => {
  const { mounted, writes } = await start({ status: statusManaged(42), list: LIST, config: CONFIG })
  assert.deepEqual(await mounted.request('cswap.add'), { ok: true, refresh: NOW + 2 })
  assert.deepEqual(writes, ['add'])
  await mounted.deactivate()
})

void test('hands an added key to cswap add-token alone: no cswap argument, log or post holds it, also when cswap refuses it', async () => {
  const key = 'sk-ant-api03-secret-key-1234'
  const { mounted, queries, tokens } = await start({ status: statusManaged(42), list: LIST, config: CONFIG })
  assert.deepEqual(await mounted.request('cswap.addToken', { token: key }), { ok: true, refresh: NOW + 2 })
  assert.deepEqual(await mounted.request('cswap.addToken', { token: REFUSED_KEY }), { ok: false, error: 'Error: Token cannot be used', refresh: NOW + 3 })
  await settle()
  assert.deepEqual(tokens, [key, REFUSED_KEY])
  const seen = JSON.stringify([queries, mounted.logs, mounted.posts])
  for (const secret of [key, REFUSED_KEY]) assert.equal(seen.includes(secret), false)
  await mounted.deactivate()
})

void test('signs in a new account with cswap login, and posts ok under the new key only once cswap lists an account it lacked or a new login', async () => {
  let list = LIST
  const { mounted, signIn } = await start({ status: statusManaged(42), list: () => list, config: CONFIG })
  assert.deepEqual(await mounted.request('cswap.login', null), { ok: true, link: SIGN_IN_LINK })
  assert.equal((await mounted.request('cswap.login', PERSONAL)).ok, false)
  assert.equal((await mounted.request('cswap.loginCancel', PERSONAL)).ok, false)
  signIn.end()
  await settle()
  assert.equal(signInPosts(mounted).length, 1)
  assert.match(JSON.stringify(signInPosts(mounted)[0]?.payload), /^\{"ok":false,.*"key":"new"/)
  assert.deepEqual(await mounted.request('cswap.login', null), { ok: true, link: SIGN_IN_LINK })
  // An account cswap lacked before.
  list = LIST.replace('personal@example.com', 'new@example.com')
  signIn.end()
  await settle()
  assert.deepEqual(signIn.started, [null, null])
  assert.deepEqual(signInPosts(mounted).at(-1), { event: 'cswap.loginEnded', payload: { ok: true, key: 'new', refresh: NOW + 3 } })
  // A new login in a slot cswap had: only its expiry changes.
  assert.deepEqual(await mounted.request('cswap.login', null), { ok: true, link: SIGN_IN_LINK })
  list = list.replace('2027-01-15T09:00:00Z', '2027-02-01T09:00:00Z')
  signIn.end()
  await settle()
  assert.deepEqual(signInPosts(mounted).at(-1)?.payload, { ok: true, key: 'new', refresh: NOW + 4 })
  await mounted.deactivate()
})

void test('removes an account that is not active with cswap remove N --yes, and refuses the active one or one no longer at that slot', async () => {
  const { mounted, writes } = await start({ status: statusManaged(42), list: LIST, config: CONFIG })
  assert.deepEqual(await mounted.request('cswap.remove', LAB), { ok: true, refresh: NOW + 2 })
  const refused = await Promise.all([WORK, { ...LAB, number: 4 }].map((input) => mounted.request('cswap.remove', input)))
  assert.deepEqual(refused.map((answer) => answer.ok), [false, false])
  assert.deepEqual(writes, ['remove 3 --yes'])
  await mounted.deactivate()
})

void test('names the terminal command when cswap has no remove --yes, and fails a removal cswap reports for another account', async () => {
  const old = await start({ status: statusManaged(42), list: LIST, config: CONFIG, remove: new Error('cswap: error: unrecognized arguments: --yes') })
  const answer = await old.mounted.request('cswap.remove', LAB)
  assert.equal(answer.ok, false)
  assert.match(answer.ok ? '' : answer.error, /\bcswap remove 3\b(?! --yes)/)
  await old.mounted.deactivate()
  const moved = await start({ status: statusManaged(42), list: LIST, config: CONFIG, remove: 'Removed Account-3 (other@example.com)\n' })
  assert.equal((await moved.mounted.request('cswap.remove', LAB)).ok, false)
  await moved.mounted.deactivate()
})
