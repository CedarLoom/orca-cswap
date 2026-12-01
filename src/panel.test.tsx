// `orca plugin test .` runs this in Node with the same runtime and checks Orca uses.
import { assert, mockHost, mount, test } from 'orca/testing'
import { LIST, NOW } from './cswap-fixtures'
import { parseList } from './cswap-json'
import * as panel from './panel'
import type { AccountsAnswer } from './protocol'

const ACCOUNTS: AccountsAnswer = { ok: true, accounts: parseList(LIST, NOW), threshold: 80, fetchedAt: NOW }

void test('draws a gauge per usage window of each account and replaces them with the error a refresh reports', async () => {
  let answer: AccountsAnswer = ACCOUNTS
  const host = mockHost({ requests: { 'cswap.accounts': () => answer } })
  const view = await mount(panel, { host })
  // Accounts 1 and 2 have the 5-hour, weekly and Fable windows; account 3's scoped entry without a name is left out.
  assert.deepEqual(
    view.findAll({ type: 'Progress' }).map((gauge) => `${gauge.label ?? ''} ${String(gauge.props['value'])}`),
    ['Session, 5 hours 0', 'Week, all models 0', 'Session, 5 hours 42', 'Week, all models 61', 'Week, Fable 92', 'Session, 5 hours 12', 'Week, all models 0', 'Week, Fable 0']
  )
  assert.ok(view.find({ type: 'Code', text: 'cswap login 1' }))
  assert.equal(view.findAll({ type: 'Code' }).length, 1)

  answer = { ok: false, error: 'Unexpected cswap output: accounts is not a list' }
  await view.press({ label: 'Refresh usage' })
  assert.deepEqual(view.findAll({ type: 'Progress' }), [])
  assert.match(view.summary().join('\n'), /Callout danger/)
  assert.ok(view.find({ text: /accounts is not a list/ }))
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})
