// `orca plugin test .` runs this in Node with the same runtime and checks Orca uses.
import { assert, mockHost, mount, test } from 'orca/testing'
import { LIST, NOW } from './cswap-fixtures'
import { parseList } from './cswap-json'
import * as panel from './panel'
import type { AccountRef, AccountsAnswer, SetOnInput } from './protocol'

const ACCOUNTS: AccountsAnswer = {
  ok: true,
  accounts: parseList(LIST, NOW),
  threshold: 95,
  config: { threshold: 90, weeklyThreshold: null, models: [] },
  fetchedAt: NOW
}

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

void test('greys out an account that is off, without gauges, and sends a toggle for the account it shows', async () => {
  // Account 3 of LIST off: its 5-hour 12% and Fable 0% gauges go.
  const answer: AccountsAnswer = { ...ACCOUNTS, accounts: parseList(LIST.replace('"number": 3,', '"number": 3, "disabled": true,'), NOW) }
  const sent: SetOnInput[] = []
  const host = mockHost({
    requests: {
      'cswap.accounts': () => answer,
      'cswap.setOn': (input) => {
        sent.push(input)
        return { ok: false, error: 'refused by the worker' }
      }
    }
  })
  const view = await mount(panel, { host })
  assert.deepEqual(
    view.findAll({ type: 'Progress' }).map((gauge) => gauge.props['value']),
    [42, 61, 92]
  )
  assert.ok(view.find({ type: 'Badge', text: 'Off' }))
  assert.deepEqual(
    view.findAll({ type: 'Switch' }).map((toggle) => toggle.props['checked']),
    [true, true, false]
  )

  await view.toggle({ label: '#2 on' })
  assert.deepEqual(sent, [{ number: 2, email: 'work@example.com', organizationUuid: '00000000-0000-4000-8000-000000000002', on: false }])
  // The refusal outlives the reload of the list that follows the toggle.
  assert.ok(view.find({ text: 'refused by the worker' }))
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

void test('signs in again from the card that needs it: shows the link cswap login printed, sends the code, and shows the account fine once the sign-in ended', async () => {
  const link = 'https://claude.com/cai/oauth/authorize?code=true&state=s1'
  let answer: AccountsAnswer = ACCOUNTS
  const started: AccountRef[] = []
  const codes: string[] = []
  const host = mockHost({
    requests: {
      'cswap.accounts': () => answer,
      'cswap.login': (input) => {
        started.push(input)
        return { ok: true, link }
      },
      'cswap.loginCode': ({ code }) => {
        codes.push(code)
        return { ok: true }
      }
    }
  })
  const view = await mount(panel, { host })
  // Account 1 of LIST needs a new sign-in; accounts 2 and 3 do not.
  assert.equal(view.findAll({ type: 'Button', text: 'Sign in again' }).length, 1)
  await view.press({ type: 'Button', text: 'Sign in again' })
  assert.deepEqual(started, [{ number: 1, email: 'personal@example.com', organizationUuid: '' }])
  assert.equal(view.find({ type: 'Link' })?.props['href'], link)
  await view.type({ label: 'Code from the sign-in page' }, ' abc#123 ', { submit: true })
  assert.deepEqual(codes, ['abc#123'])

  answer = { ...ACCOUNTS, accounts: parseList(LIST.replace('2026-11-30T09:00:00Z', '2027-02-01T09:00:00Z'), NOW) }
  await view.post('cswap.loginEnded', { ok: true })
  assert.deepEqual(view.findAll({ type: 'Button', text: 'Sign in again' }), [])
  assert.deepEqual(view.findAll({ type: 'Link' }), [])
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})
