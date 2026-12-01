// Runs the worker's activate(orca) over a mock host, with recorded cswap output in place of cswap.
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import type { CswapQuery } from './cswap-command'
import { LIST, statusManaged } from './cswap-fixtures'
import { createWorker } from './worker'

/** A worker whose cswap answers from `output`; `poll()` runs one timer tick. */
async function start(output: Record<CswapQuery, string>) {
  let tick = async (): Promise<void> => {}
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

function statusBar(host: ReturnType<typeof mockHost>) {
  const updates = host.callsOf('statusBar.update') as { text: string; tone: string }[]
  const last = updates.at(-1)
  return last && { text: last.text, tone: last.tone }
}

function notified(host: ReturnType<typeof mockHost>): string[] {
  return (host.callsOf('notifications.show') as { title: string }[]).map((call) => call.title)
}

test('shows the active account and its 5-hour usage in the status bar', async () => {
  const output = { status: statusManaged(42), list: LIST }
  const { host, mounted, poll } = await start(output)
  assert.deepEqual(statusBar(host), { text: 'work: 5h 42%', tone: 'neutral' })

  output.status = statusManaged(91.4)
  await poll()
  assert.deepEqual(statusBar(host), { text: 'work: 5h 91%', tone: 'warning' })
  assert.deepEqual(mounted.refusals, [])
  await mounted.deactivate()
})

test('notifies once per crossing of the threshold, not on every refresh', async () => {
  const output = { status: statusManaged(42), list: LIST }
  const { host, mounted, poll } = await start(output)
  for (const pct of [85, 90, 50, 81, 81]) {
    output.status = statusManaged(pct)
    await poll()
  }
  // `cswap move` put another account in the same slot: its crossing is its own.
  output.status = statusManaged(88).replace('work@example.com', 'team@example.com')
  await poll()
  assert.deepEqual(notified(host), ['Claude usage at 85%', 'Claude usage at 81%', 'Claude usage at 88%'])
  assert.deepEqual(host.data().storage, {
    'alert:work@example.com:00000000-0000-4000-8000-000000000002': true,
    'alert:team@example.com:00000000-0000-4000-8000-000000000002': true
  })
  await mounted.deactivate()
})

test('shows an error instead of stale data when the shape is unknown', async () => {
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

test('answers the panel with the accounts cswap lists', async () => {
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
