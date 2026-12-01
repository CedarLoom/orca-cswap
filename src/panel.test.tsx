// `orca plugin test .` runs this in Node with the same runtime and checks Orca uses.
import { assert, mockHost, mount, test } from 'orca/testing'
import * as panel from './panel'
import type { AccountsAnswer } from './protocol'

const ACCOUNTS: AccountsAnswer = {
  ok: true,
  accounts: [
    { number: 1, name: 'personal@example.com', email: 'personal@example.com', organizationUuid: '', active: false, usageStatus: 'token_expired', fiveHourPct: null },
    { number: 2, name: 'work', email: 'work@example.com', organizationUuid: '00000000-0000-4000-8000-000000000002', active: true, usageStatus: 'ok', fiveHourPct: 42.4 }
  ]
}

void test('lists the accounts and replaces them with the error a refresh reports', async () => {
  let answer: AccountsAnswer = ACCOUNTS
  const host = mockHost({ requests: { 'cswap.accounts': () => answer } })
  const view = await mount(panel, { host })
  const table = { label: 'Claude accounts' }
  assert.deepEqual(view.rowsOf(table), ['1', '2'])
  assert.match(view.find(table)?.text ?? '', /work.*42%.*Active/)

  answer = { ok: false, error: 'Unexpected cswap output: accounts is not a list' }
  await view.press({ text: 'Refresh' })
  assert.equal(view.find(table), null)
  assert.match(view.summary().join('\n'), /Callout danger/)
  assert.ok(view.find({ text: /accounts is not a list/ }))
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})
