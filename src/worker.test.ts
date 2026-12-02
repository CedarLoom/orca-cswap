// Runs the worker's activate(orca) over a mock host, with recorded cswap output in place of cswap.
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import type { CswapQuery } from './cswap-command'
import { LIST, NOW, STATUS_EXPIRED, statusManaged } from './cswap-fixtures'
import { createWorker } from './worker'

async function idle(): Promise<void> {}

/** `cswap list --json` with no accounts, for the tests that are not about the list. */
const NO_ACCOUNTS = '{"schemaVersion": 1, "activeAccountNumber": null, "accounts": []}'

/** A worker whose cswap answers from `output`; `poll()` runs one timer tick. */
async function start(output: Record<CswapQuery, string>) {
  let tick = idle
  const worker = createWorker({
    run: async (query) => output[query],
    every: (_ms, task) => {
      tick = task
      return () => {}
    },
    now: () => NOW
  })
  const host = mockHost({ settings: { usageThreshold: 80 } })
  const mounted = await mountWorker({ default: worker.activate, deactivate: worker.deactivate }, { host })
  return { host, mounted, poll: () => tick() }
}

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

/** `list` with account 1 held out of rotation. */
function disabled(list: string): string {
  return list.replace('"number": 1,', '"number": 1, "disabled": true,')
}

void test('shows the active account and every usage window in the status bar, toned by the highest', async () => {
  const output = { status: statusManaged(42), list: NO_ACCOUNTS }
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
  const output = { status: statusManaged(42), list: NO_ACCOUNTS }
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
    'Claude usage at 80%: Week, all models',
    'Claude usage at 85%: Week, Fable',
    'Claude usage at 81%: Week, Fable',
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

void test('warns in the status bar and notifies once when an account that is not active needs a new sign-in', async () => {
  // Account 1 of LIST is not active and its login expired before NOW.
  const renewed = LIST.replace('"loginExpiresAt": "2026-11-30T09:00:00Z"', '"loginExpiresAt": "2027-01-15T09:00:00Z"')
  const output = { status: statusManaged(42), list: LIST }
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
  const output = { status: STATUS_EXPIRED.replace('"token_expired"', '"relogin_required"'), list: 'Usage: cswap [-h]' }
  const { host, mounted } = await start(output)
  assert.deepEqual(statusBar(host), { text: 'Sign in #1 | personal@example.com: 5h -, Week -', tone: 'warning' })
  assert.deepEqual(statusWarning(host), { icon: 'warning', firstLine: 'Sign-in needed for personal@example.com: run cswap login 1' })
  assert.deepEqual(notified(host), ['Sign in again to personal@example.com'])
  await mounted.deactivate()
})

void test('notifies again for an active account whose login was renewed and expired again while cswap list fails', async () => {
  const relogin = STATUS_EXPIRED.replace('"token_expired"', '"relogin_required"')
  const output = { status: relogin, list: 'Usage: cswap [-h]' }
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
  const output = { status: statusManaged(42), list: LIST }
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
  const output = { status: statusManaged(42), list: LIST.replace('"number": 1,', '"number": 1, "disabled": true,') }
  const { host, mounted } = await start(output)
  assert.deepEqual(statusBar(host), { text: 'work: 5h 42%, Week 31%, Fable 18%', tone: 'neutral' })
  assert.deepEqual(notified(host), [])
  await mounted.deactivate()
})

void test('shows an error instead of stale data when the shape is unknown', async () => {
  const output = { status: statusManaged(42), list: LIST }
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
  const { mounted } = await start({ status: statusManaged(42), list: LIST })
  const answer = await mounted.request('cswap.accounts')
  assert.deepEqual(answer.ok ? { names: answer.accounts.map((account) => account.name), threshold: answer.threshold, fetchedAt: answer.fetchedAt } : answer, {
    names: ['personal@example.com', 'work', 'lab'],
    threshold: 80,
    fetchedAt: NOW
  })
  await mounted.deactivate()
})
