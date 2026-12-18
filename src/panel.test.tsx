// `orca plugin test .` runs this in Node with the same runtime and checks Orca uses.
import { assert, mockHost, mount, test } from 'orca/testing'
import { LIST, NOW } from './cswap-fixtures'
import { parseList } from './cswap-json'
import * as panel from './panel'
import type { AccountLimitInput, AccountRef, AccountsAnswer, ChangeAnswer, LimitInput, LoginAnswer, ModelsInput, SetOnInput, SignInTarget, TokenInput } from './protocol'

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
        return { ok: false, error: 'refused by the worker', refresh: 2 }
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
  await view.post('cswap.accounts', answer)
  await view.post('cswap.refreshed', { refresh: 2, listed: true })
  assert.deepEqual(sent, [{ number: 2, email: 'work@example.com', organizationUuid: '00000000-0000-4000-8000-000000000002', on: false }])
  // The refusal outlives the refresh of the list that follows the toggle.
  assert.ok(view.find({ text: 'refused by the worker' }))
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

void test('signs in again from the card that needs it: shows the link cswap login printed, sends the code, and shows the account fine once the sign-in ended', async () => {
  const link = 'https://claude.com/cai/oauth/authorize?code=true&state=s1'
  let answer: AccountsAnswer = ACCOUNTS
  const started: SignInTarget[] = []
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

  const renewed = { ...ACCOUNTS, accounts: parseList(LIST.replace('2026-11-30T09:00:00Z', '2027-02-01T09:00:00Z'), NOW), fetchedAt: NOW + 60_000 }
  answer = { ok: false, error: 'panel loaded instead of using worker refresh' }
  await view.post('cswap.loginEnded', { ok: true, key: 'personal@example.com:', refresh: 2 })
  assert.deepEqual(view.findAll({ type: 'Link' }), [])
  await view.post('cswap.accounts', renewed)
  await view.post('cswap.refreshed', { refresh: 2, listed: true })
  assert.deepEqual(view.findAll({ type: 'Button', text: 'Sign in again' }), [])
  assert.equal(view.find({ text: /panel loaded instead/ }), null)
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

/** Lets the panel send the request an act started. `press` and `post` settle only once no request is held, so tests holding one start them without waiting. */
async function tick(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

void test('keeps the newest account list when an older load answers last', async () => {
  const renewed: AccountsAnswer = { ...ACCOUNTS, accounts: parseList(LIST.replace('2026-11-30T09:00:00Z', '2027-02-01T09:00:00Z'), NOW) }
  const held: ((answer: AccountsAnswer) => void)[] = []
  const answers: (AccountsAnswer | Promise<AccountsAnswer>)[] = [ACCOUNTS, new Promise((resolve) => held.push(resolve)), renewed]
  const host = mockHost({ requests: { 'cswap.accounts': () => answers.shift() ?? renewed } })
  const view = await mount(panel, { host })
  const first = view.press({ label: 'Refresh usage' })
  await tick()
  const second = view.press({ label: 'Refresh usage' })
  await tick()
  // The first refresh read account 1 before its sign-in was renewed, and answers after the second.
  held[0]?.(ACCOUNTS)
  await Promise.all([first, second])
  assert.deepEqual(view.findAll({ type: 'Button', text: 'Sign in again' }), [])
  await view.unmount()
})

void test('shows no link from a sign-in answer that arrives after the sign-in ended', async () => {
  const held: ((answer: LoginAnswer) => void)[] = []
  const host = mockHost({ requests: { 'cswap.accounts': () => ACCOUNTS, 'cswap.login': () => new Promise<LoginAnswer>((resolve) => held.push(resolve)) } })
  const view = await mount(panel, { host })
  const pressing = view.press({ type: 'Button', text: 'Sign in again' })
  await tick()
  const posting = view.post('cswap.loginEnded', { ok: false, error: 'cswap login 1 exited with 1', key: 'personal@example.com:', refresh: 2 })
  await tick()
  held[0]?.({ ok: true, link: 'https://claude.com/cai/oauth/authorize?code=true&state=s1' })
  await Promise.all([pressing, posting])
  assert.deepEqual(view.findAll({ type: 'Link' }), [])
  assert.ok(view.find({ text: 'cswap login 1 exited with 1' }))
  assert.equal(view.find({ type: 'Button', text: 'Sign in again' })?.props['disabled'], false)
  await view.unmount()
})

void test('keeps the refusal on the card that asked when the sign-in of another account ends', async () => {
  const host = mockHost({ requests: { 'cswap.accounts': () => ACCOUNTS, 'cswap.login': () => ({ ok: false, error: 'Another sign-in is running: finish it first' }) } })
  const view = await mount(panel, { host })
  await view.press({ type: 'Button', text: 'Sign in again' })
  // A sign-in this panel did not start, as after a reopen, ends for another account.
  await view.post('cswap.loginEnded', { ok: false, error: 'The sign-in was stopped before it finished', key: 'lab@example.com:', refresh: 2 })
  assert.ok(view.find({ text: 'Another sign-in is running: finish it first' }))
  assert.equal(view.find({ text: 'The sign-in was stopped before it finished' }), null)
  await view.unmount()
})

void test('offers Use account only on an account that is on, signed in and not active, and shows the worker refusal on its card', async () => {
  const sent: AccountRef[] = []
  const host = mockHost({
    requests: {
      'cswap.accounts': () => ACCOUNTS,
      'cswap.use': (input) => {
        sent.push(input)
        return { ok: false, error: 'cswap did not switch to lab', refresh: 2 }
      }
    }
  })
  const view = await mount(panel, { host })
  // Account 1 of LIST needs a new sign-in and account 2 is active: only account 3 can be used.
  assert.equal(view.findAll({ type: 'Button', text: 'Use account' }).length, 1)
  await view.press({ type: 'Button', text: 'Use account' })
  await view.post('cswap.refreshed', { refresh: 2, listed: true })
  assert.deepEqual(sent, [{ number: 3, email: 'lab@example.com', organizationUuid: '' }])
  assert.ok(view.find({ text: 'cswap did not switch to lab' }))
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

void test('shows the list the worker posts, and keeps the list on show while a refresh loads', async () => {
  const renewed = {
    ok: true as const,
    accounts: parseList(LIST.replace('2026-11-30T09:00:00Z', '2027-02-01T09:00:00Z'), NOW),
    threshold: 95,
    config: { threshold: 90, weeklyThreshold: null, models: [] },
    fetchedAt: NOW + 60_000
  }
  const held: ((answer: AccountsAnswer) => void)[] = []
  const answers: (AccountsAnswer | Promise<AccountsAnswer>)[] = [ACCOUNTS, new Promise((resolve) => held.push(resolve))]
  const host = mockHost({ requests: { 'cswap.accounts': () => answers.shift() ?? ACCOUNTS } })
  const view = await mount(panel, { host })
  const refreshing = view.press({ label: 'Refresh usage' })
  await tick()
  assert.equal(view.findAll({ type: 'Progress' }).length, 5)
  const posting = view.post('cswap.accounts', renewed)
  await tick()
  assert.deepEqual(view.findAll({ type: 'Button', text: 'Sign in again' }), [])
  // The refresh read cswap before the poll did, and answers after it.
  held[0]?.(ACCOUNTS)
  await Promise.all([refreshing, posting])
  assert.deepEqual(view.findAll({ type: 'Button', text: 'Sign in again' }), [])
  await view.unmount()
})

void test('keeps the list the worker posts when a refresh that started before it fails', async () => {
  const renewed: AccountsAnswer = { ...ACCOUNTS, accounts: parseList(LIST.replace('2026-11-30T09:00:00Z', '2027-02-01T09:00:00Z'), NOW), fetchedAt: NOW + 60_000 }
  const held: ((answer: AccountsAnswer) => void)[] = []
  const answers: (AccountsAnswer | Promise<AccountsAnswer>)[] = [ACCOUNTS, new Promise((resolve) => held.push(resolve))]
  const host = mockHost({ requests: { 'cswap.accounts': () => answers.shift() ?? ACCOUNTS } })
  const view = await mount(panel, { host })
  const refreshing = view.press({ label: 'Refresh usage' })
  await tick()
  const posting = view.post('cswap.accounts', renewed)
  await tick()
  held[0]?.({ ok: false, error: 'cswap list timed out' })
  await Promise.all([refreshing, posting])
  assert.deepEqual([view.findAll({ type: 'Progress' }).length, view.findAll({ type: 'Button', text: 'Sign in again' })], [5, []])
  await view.unmount()
})

void test('sends the typed code with Submit code, and Cancel sign-in stops the sign-in and clears the card', async () => {
  const codes: string[] = []
  const cancelled: SignInTarget[] = []
  const host = mockHost({
    requests: {
      'cswap.accounts': () => ACCOUNTS,
      'cswap.login': () => ({ ok: true, link: 'https://claude.com/cai/oauth/authorize?code=true&state=s1' }),
      'cswap.loginCode': ({ code }) => {
        codes.push(code)
        return { ok: true }
      },
      'cswap.loginCancel': (input) => {
        cancelled.push(input)
        return { ok: true }
      }
    }
  })
  const view = await mount(panel, { host })
  await view.press({ type: 'Button', text: 'Sign in again' })
  assert.equal(view.find({ type: 'Button', text: 'Submit code' })?.props['disabled'], true)
  await view.type({ label: 'Code from the sign-in page' }, 'abc#123')
  await view.press({ type: 'Button', text: 'Submit code' })
  assert.deepEqual(codes, ['abc#123'])

  await view.press({ type: 'Button', text: 'Cancel sign-in' })
  assert.deepEqual(cancelled, [{ number: 1, email: 'personal@example.com', organizationUuid: '' }])
  assert.deepEqual(view.findAll({ type: 'Link' }), [])
  assert.equal(view.find({ type: 'Button', text: 'Sign in again' })?.props['disabled'], false)
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

void test('sets a global limit and the selected account own limit, refuses a value outside 0 to 100, and resets the account to the global limit', async () => {
  // Account 2 of LIST, the active one, has its own 5-hour line of 70.
  const answer: AccountsAnswer = { ...ACCOUNTS, accounts: parseList(LIST.replace('"alias": "work",', '"alias": "work", "threshold": 70,'), NOW) }
  const sent: (LimitInput | AccountLimitInput)[] = []
  let refresh = 0
  const host = mockHost({
    requests: {
      'cswap.accounts': () => answer,
      'cswap.setLimit': (input) => {
        sent.push(input)
        return { ok: true, refresh: ++refresh }
      },
      'cswap.setAccountLimit': (input) => {
        sent.push(input)
        return input.pct === null ? { ok: true, refresh: ++refresh } : { ok: false, error: 'Error: threshold must be between 40 and 99.9, got 30', refresh: ++refresh }
      }
    }
  })
  const view = await mount(panel, { host })
  await view.select({ type: 'Tabs' }, 'limits')
  assert.deepEqual(view.find({ type: 'Table' })?.props['rows'], [
    { key: 'personal@example.com:', cells: { account: '#1 personal@example.com', fiveHour: '-/90%', week: '-/90%', limit: 'Global' } },
    { key: `work@example.com:${WORK_REF.organizationUuid}`, cells: { account: '#2 work', fiveHour: '42/70%', week: '61/70%', limit: 'Own' } },
    { key: 'lab@example.com:', cells: { account: '#3 lab', fiveHour: '12/90%', week: '-/90%', limit: 'Global' } }
  ])

  await view.type({ label: '5-hour limit (%)' }, '101', { replace: true })
  const errorOf = (label: string): unknown => view.find({ type: 'Field', label })?.props['error']
  assert.notEqual(errorOf('5-hour limit (%)'), undefined)
  await view.type({ label: '5-hour limit (%)' }, '85', { replace: true, submit: true })
  await view.post('cswap.refreshed', { refresh: 1, listed: true })
  await view.type({ label: 'Own 5-hour limit of #2 (%)' }, '30', { replace: true, submit: true })
  await view.post('cswap.refreshed', { refresh: 2, listed: true })
  assert.equal(errorOf('Own 5-hour limit of #2 (%)'), 'Error: threshold must be between 40 and 99.9, got 30')
  await view.press({ type: 'Button', text: 'Use global limit' })
  await view.post('cswap.refreshed', { refresh: 3, listed: true })
  assert.deepEqual(sent, [
    { key: 'threshold', pct: 85 },
    { ...WORK_REF, pct: 30 },
    { ...WORK_REF, pct: null }
  ])
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

void test('sets the model groups cswap also switches on, and puts the weekly limit back to the 5-hour one', async () => {
  let answer: AccountsAnswer = { ...ACCOUNTS, config: { threshold: 90, weeklyThreshold: 97, models: ['fable'] } }
  const sent: (LimitInput | ModelsInput)[] = []
  let refresh = 0
  const host = mockHost({
    requests: {
      'cswap.accounts': () => answer,
      'cswap.setLimit': (input) => {
        sent.push(input)
        return { ok: true, refresh: ++refresh }
      },
      'cswap.setModels': (input) => {
        sent.push(input)
        return { ok: true, refresh: ++refresh }
      }
    }
  })
  const view = await mount(panel, { host })
  await view.select({ type: 'Tabs' }, 'limits')
  assert.equal(view.valueOf({ type: 'Select' }), 'Fable')
  await view.select({ type: 'Select' }, 'Fable,Opus')
  await view.post('cswap.refreshed', { refresh: 1, listed: true })
  await view.select({ type: 'Select' }, 'none')
  await view.post('cswap.refreshed', { refresh: 2, listed: true })
  await view.press({ type: 'Button', text: 'Same as 5-hour' })
  await view.post('cswap.refreshed', { refresh: 3, listed: true })
  assert.deepEqual(sent, [{ models: 'Fable,Opus' }, { models: null }, { key: 'weeklyThreshold', pct: null }])
  // A value set in a terminal that no choice covers shows as none of them.
  answer = { ...answer, config: { threshold: 90, weeklyThreshold: 97, models: ['fable', 'sonnet'] } }
  await view.press({ label: 'Refresh usage' })
  assert.equal(view.valueOf({ type: 'Select' }), '')
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

void test('keeps controls off through a stale refreshed event, unlocks on the answered refresh, and uses the posted list without loading its own', async () => {
  let answer: AccountsAnswer = ACCOUNTS
  const host = mockHost({
    requests: {
      'cswap.accounts': () => answer,
      'cswap.setOn': () => ({ ok: true, refresh: 3 })
    }
  })
  const view = await mount(panel, { host })
  answer = { ok: false, error: 'panel loaded on its own' }
  await view.toggle({ label: '#3 on' })
  assert.equal(view.find({ type: 'Switch', label: '#3 on' })?.disabled, true)
  assert.equal(view.find({ label: 'Refresh usage' })?.disabled, true)

  await view.post('cswap.accounts', { ...ACCOUNTS, fetchedAt: NOW + 10_000 })
  await view.post('cswap.refreshed', { refresh: 2, listed: true })
  assert.equal(view.find({ type: 'Switch', label: '#3 on' })?.disabled, true)

  const off = { ...ACCOUNTS, accounts: parseList(LIST.replace('"number": 3,', '"number": 3, "disabled": true,'), NOW), fetchedAt: NOW + 60_000 }
  await view.post('cswap.accounts', off)
  await view.post('cswap.refreshed', { refresh: 3, listed: true })
  assert.equal(view.find({ type: 'Switch', label: '#3 on' })?.disabled, false)
  assert.equal(view.find({ type: 'Switch', label: '#3 on' })?.props['checked'], false)
  assert.ok(view.find({ type: 'Badge', text: 'Off' }))
  assert.equal(view.find({ text: /panel loaded on its own/ }), null)
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

void test('loads its own list after a change when the worker refresh read no list, even after an earlier refresh posted one', async () => {
  const off: AccountsAnswer = { ...ACCOUNTS, accounts: parseList(LIST.replace('"number": 3,', '"number": 3, "disabled": true,'), NOW), fetchedAt: NOW + 60_000 }
  let answer: AccountsAnswer = ACCOUNTS
  const host = mockHost({
    requests: {
      'cswap.accounts': () => answer,
      'cswap.setOn': () => ({ ok: true, refresh: 3 })
    }
  })
  const view = await mount(panel, { host })
  answer = off
  await view.toggle({ label: '#3 on' })
  await view.post('cswap.accounts', { ...ACCOUNTS, fetchedAt: NOW + 10_000 })
  await view.post('cswap.refreshed', { refresh: 2, listed: true })
  assert.equal(view.find({ type: 'Switch', label: '#3 on' })?.disabled, true)
  assert.equal(view.find({ type: 'Badge', text: 'Off' }), null)

  await view.post('cswap.refreshed', { refresh: 3, listed: false })
  assert.equal(view.find({ type: 'Switch', label: '#3 on' })?.disabled, false)
  assert.equal(view.find({ type: 'Switch', label: '#3 on' })?.props['checked'], false)
  assert.ok(view.find({ type: 'Badge', text: 'Off' }))
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

void test('clears the sign-in card at once on loginEnded and loads its own list when that refresh read no list', async () => {
  const link = 'https://claude.com/cai/oauth/authorize?code=true&state=s1'
  const renewed: AccountsAnswer = { ...ACCOUNTS, accounts: parseList(LIST.replace('2026-11-30T09:00:00Z', '2027-02-01T09:00:00Z'), NOW), fetchedAt: NOW + 60_000 }
  let answer: AccountsAnswer = ACCOUNTS
  const host = mockHost({
    requests: {
      'cswap.accounts': () => answer,
      'cswap.login': () => ({ ok: true, link })
    }
  })
  const view = await mount(panel, { host })
  await view.press({ type: 'Button', text: 'Sign in again' })
  assert.equal(view.find({ type: 'Link' })?.props['href'], link)

  answer = renewed
  await view.post('cswap.loginEnded', { ok: true, key: 'personal@example.com:', refresh: 4 })
  assert.deepEqual(view.findAll({ type: 'Link' }), [])
  assert.equal(view.findAll({ type: 'Button', text: 'Sign in again' }).length, 1)

  await view.post('cswap.refreshed', { refresh: 3, listed: true })
  assert.equal(view.findAll({ type: 'Button', text: 'Sign in again' }).length, 1)

  await view.post('cswap.refreshed', { refresh: 4, listed: false })
  assert.deepEqual(view.findAll({ type: 'Button', text: 'Sign in again' }), [])
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

const WORK_REF = { number: 2, email: 'work@example.com', organizationUuid: '00000000-0000-4000-8000-000000000002' }

void test('removes an account only after its confirm, offers no removal of the active account, and shows the worker refusal on its card', async () => {
  const sent: AccountRef[] = []
  const host = mockHost({
    requests: {
      'cswap.accounts': () => ACCOUNTS,
      'cswap.remove': (input) => {
        sent.push(input)
        return { ok: false, error: 'Run cswap remove 3 in a terminal', refresh: 2 }
      }
    }
  })
  const view = await mount(panel, { host })
  const confirms = (): unknown[] => view.findAll({ type: 'Callout' }).map((callout) => callout.props['title'])
  // Account 2 of LIST is the active one.
  assert.equal(view.find({ label: 'Remove #2' }), null)
  await view.press({ label: 'Remove #3' })
  assert.deepEqual(confirms(), ['Login expired', 'Remove #3 lab?'])
  await view.press({ type: 'Button', text: 'Cancel' })
  assert.deepEqual([confirms(), sent], [['Login expired'], []])

  await view.press({ label: 'Remove #3' })
  const removing = view.press({ type: 'Button', text: 'Remove' })
  await tick()
  await view.post('cswap.refreshed', { refresh: 2, listed: true })
  await removing
  assert.deepEqual(sent, [{ number: 3, email: 'lab@example.com', organizationUuid: '' }])
  assert.deepEqual(confirms(), ['Login expired'])
  assert.ok(view.find({ text: 'Run cswap remove 3 in a terminal' }))
  await view.unmount()
})

void test('adds a key from a masked field, sends it once and empties the field when cswap took it, and keeps it after a refusal', async () => {
  const key = 'sk-ant-api03-secret-key-1234'
  const sent: TokenInput[] = []
  const answers: ChangeAnswer[] = [{ ok: false, error: 'Error: Token cannot be used', refresh: 2 }, { ok: true, refresh: 3 }]
  const host = mockHost({
    requests: {
      'cswap.accounts': () => ACCOUNTS,
      'cswap.addToken': (input) => {
        sent.push(input)
        return answers.shift() ?? { ok: true, refresh: 4 }
      }
    }
  })
  const view = await mount(panel, { host, persisted: { plugin: { view: 'add' } } })
  const field = () => view.find({ type: 'Input', label: 'API key or setup-token' })
  assert.equal(field()?.props['type'], 'password')
  await view.type({ label: 'API key or setup-token' }, ` ${key} `, { submit: true })
  await view.post('cswap.refreshed', { refresh: 2, listed: true })
  assert.ok(view.find({ text: 'Error: Token cannot be used' }))
  assert.equal(field()?.props['value'], ` ${key} `)
  await view.press({ type: 'Button', text: 'Add key' })
  // Empty once cswap took it, before the refresh that follows.
  assert.equal(field()?.props['value'], '')
  await view.post('cswap.refreshed', { refresh: 3, listed: true })
  assert.deepEqual(sent, [{ token: key }, { token: key }])
  assert.ok(view.find({ text: 'cswap added the account: it shows on the Accounts tab.' }))
  assert.equal(JSON.stringify(view.summary()).includes(key), false)
  await view.unmount()
})

void test('adds the signed-in account and signs in a new account from the Add tab', async () => {
  const added: unknown[] = []
  const started: SignInTarget[] = []
  const host = mockHost({
    requests: {
      'cswap.accounts': () => ACCOUNTS,
      'cswap.add': () => {
        added.push('add')
        return { ok: true, refresh: 2 }
      },
      'cswap.login': (input) => {
        started.push(input)
        return { ok: true, link: 'https://claude.com/cai/oauth/authorize?code=true&state=s1' }
      }
    }
  })
  const view = await mount(panel, { host, persisted: { plugin: { view: 'add' } } })
  const adding = view.press({ type: 'Button', text: 'Add signed-in account' })
  await tick()
  await view.post('cswap.refreshed', { refresh: 2, listed: true })
  await adding
  await view.press({ type: 'Button', text: 'Sign in to a new account' })
  assert.deepEqual([added, started], [['add'], [null]])
  assert.ok(view.find({ type: 'Link' }))
  // An add during the new sign-in would look like the account it stored.
  assert.equal(view.find({ type: 'Button', text: 'Add signed-in account' })?.props['disabled'], true)
  await view.post('cswap.loginEnded', { ok: true, key: 'new', refresh: 3 })
  assert.deepEqual(view.findAll({ type: 'Link' }), [])
  assert.ok(view.find({ type: 'Text', text: /cswap added the account/ }))
  await view.unmount()
})
