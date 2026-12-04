// `orca plugin test .` runs this in Node with the same runtime and checks Orca uses.
import { assert, mockHost, mount, test } from 'orca/testing'
import { LIST, NOW } from './cswap-fixtures'
import { parseList } from './cswap-json'
import * as panel from './panel'
import type { AccountsAnswer } from './protocol'

const ACCOUNTS: AccountsAnswer = {
  ok: true,
  accounts: parseList(LIST, NOW),
  threshold: 95,
  config: { threshold: 90, weeklyThreshold: null, models: [] },
  fetchedAt: NOW,
  agents: []
}

void test('lists the running agents the plugin started on an account under that account only', async () => {
  const answer: AccountsAnswer = {
    ...ACCOUNTS,
    agents: [
      { key: 'work@example.com:00000000-0000-4000-8000-000000000002', label: 'Fix login' },
      { key: 'work@example.com:00000000-0000-4000-8000-000000000002', label: 'Review' }
    ]
  }
  const host = mockHost({ requests: { 'cswap.accounts': () => answer } })
  const view = await mount(panel, { host })
  // Both agents of account 2 in one line, and none on the other accounts.
  assert.equal(view.findAll({ type: 'Text', text: /Fix login/ }).length, 1)
  assert.equal(view.findAll({ type: 'Text', text: /Fix login.*Review/ }).length, 1)
  await view.unmount()
})

void test('tones each gauge by cswap line for its window, and a model group only when cswap moves on it', async () => {
  // Account 2 of LIST: 5 hours 42%, week 61%, Fable 92%; autoswitch.model names no model group.
  const answer: AccountsAnswer = { ...ACCOUNTS, threshold: 45, config: { threshold: 40, weeklyThreshold: 60, models: [] } }
  const host = mockHost({ requests: { 'cswap.accounts': () => answer } })
  const view = await mount(panel, { host })
  const toneOf = (percent: string): unknown => view.find({ type: 'Text', text: percent })?.props['tone']
  assert.deepEqual([toneOf('42%'), toneOf('61%'), toneOf('92%')], ['warning', 'warning', 'neutral'])
  await view.unmount()
})

void test('draws a gauge per usage window of each account and replaces them with the error a refresh reports', async () => {
  let answer: AccountsAnswer = ACCOUNTS
  const host = mockHost({ requests: { 'cswap.accounts': () => answer } })
  const view = await mount(panel, { host })
  // A bar per window with a reading: none for account 1 (no usage) or account 3's week (unreadable); account 3's Fable is a real 0.
  assert.deepEqual(
    view.findAll({ type: 'Progress' }).map((gauge) => `${gauge.label ?? ''} ${String(gauge.props['value'])}`),
    ['Session, 5 hours 42', 'Week, all models 61', 'Week, Fable 92', 'Session, 5 hours 12', 'Week, Fable 0']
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
