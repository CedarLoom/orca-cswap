// Runs the worker's activate(orca) over a mock host, with recorded cswap output in place of cswap.
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import type { CswapQuery } from './cswap-command'
import { LIST, statusManaged } from './cswap-fixtures'
import { createWorker } from './worker'

async function idle(): Promise<void> {}

/** A worker whose cswap answers from `output`; `poll()` runs one timer tick. */
async function start(output: Record<CswapQuery, string>) {
  let tick = idle
  const worker = createWorker({
    run: async (query) => output[query],
    every: (_ms, task) => {
      tick = task
      return () => {}
    }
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

function titleOf(call: unknown): string {
  if (typeof call === 'object' && call !== null && 'title' in call && typeof call.title === 'string') return call.title
  throw new Error('notifications.show was called without a title')
}

function notified(host: ReturnType<typeof mockHost>): string[] {
  return host.callsOf('notifications.show').map(titleOf)
}

void test('shows the active account and its 5-hour usage in the status bar', async () => {
  const output = { status: statusManaged(42), list: LIST }
  const { host, mounted, poll } = await start(output)
  assert.deepEqual(statusBar(host), { text: 'work: 5h 42%', tone: 'neutral' })

  output.status = statusManaged(91.4)
  await poll()
  assert.deepEqual(statusBar(host), { text: 'work: 5h 91%', tone: 'warning' })
  assert.deepEqual(mounted.refusals, [])
  await mounted.deactivate()
})

void test('notifies once per crossing of the threshold, not on every refresh', async () => {
  const output = { status: statusManaged(42), list: LIST }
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
  await pollWith(statusManaged(81))
  // `cswap move` put another account in the same slot: its crossing is its own.
  await pollWith(statusManaged(88).replace('work@example.com', 'team@example.com'))
  assert.deepEqual(notified(host), ['Claude usage at 85%', 'Claude usage at 81%', 'Claude usage at 88%'])
  assert.deepEqual(host.data().storage, {
    'alert:work@example.com:00000000-0000-4000-8000-000000000002': true,
    'alert:team@example.com:00000000-0000-4000-8000-000000000002': true
  })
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

void test('answers the panel with the accounts cswap lists', async () => {
  const { mounted } = await start({ status: statusManaged(42), list: LIST })
  assert.deepEqual(await mounted.request('cswap.accounts'), {
    ok: true,
    accounts: [
      {
        number: 1,
        name: 'personal@example.com',
        email: 'personal@example.com',
        organizationUuid: '',
        active: false,
        usageStatus: 'token_expired',
        fiveHourPct: null
      },
      { number: 2, name: 'work', email: 'work@example.com', organizationUuid: '00000000-0000-4000-8000-000000000002', active: true, usageStatus: 'ok', fiveHourPct: 42 }
    ]
  })
  await mounted.deactivate()
})
