// The account rule of the launch hook, on accounts built field by field.
import { assert, test } from 'orca/testing'
import { launchModel, pickAccount, pinnedCommand } from './account-pick'
import type { Account, UsageWindow } from './cswap-json'

function window(pct: number | null): UsageWindow {
  return { pct, countdown: null, clock: null, aheadOfPace: null, projectedExhaustionAt: null, willLastToReset: null }
}

type Usage = { fiveHour?: number | null; week?: number | null; fable?: number; disabled?: boolean; loginExpired?: boolean; usageStatus?: string }

function account(number: number, usage: Usage = {}): Account {
  return {
    number,
    name: `account${number}`,
    email: `account${number}@example.com`,
    organizationUuid: '',
    active: number === 1,
    usageStatus: usage.usageStatus ?? 'ok',
    fiveHour: window(usage.fiveHour === undefined ? 0 : usage.fiveHour),
    sevenDay: window(usage.week === undefined ? 0 : usage.week),
    scoped: usage.fable === undefined ? [] : [{ ...window(usage.fable), name: 'Fable' }],
    plan: null,
    loginExpired: usage.loginExpired ?? false,
    disabled: usage.disabled ?? false,
    threshold: null
  }
}

const NONE = new Map<string, number>()

function picked(accounts: Account[], model: string | null = null, handedOut = NONE): number | null {
  return pickAccount(accounts, model, handedOut)?.number ?? null
}

void test('takes the account with the most room left in its fullest window among equally used ones', () => {
  assert.equal(picked([account(1, { fiveHour: 50, week: 20 }), account(2, { fiveHour: 10, week: 40 }), account(3, { week: 70 })]), 2)
})

void test('skips disabled accounts, accounts that need a new sign-in and accounts without a usage reading', () => {
  const fullest = account(1, { week: 80 })
  assert.equal(picked([fullest, account(2, { disabled: true })]), 1)
  assert.equal(picked([fullest, account(2, { loginExpired: true })]), 1)
  assert.equal(picked([fullest, account(2, { usageStatus: 'token_expired' })]), 1)
  assert.equal(picked([fullest, account(2, { fiveHour: null })]), 1)
})

void test('keeps a margin: an account with 10 points or less left in a window is not picked', () => {
  assert.equal(picked([account(1, { week: 90 }), account(2, { fiveHour: 95 })]), null)
  assert.equal(picked([account(1, { week: 89 })]), 1)
  assert.equal(picked([account(1, { week: 90 }), account(2, { week: 85 })], null, new Map([['account2@example.com:', 3]])), 2)
})

void test('needs room in the model group window when the launch names a model that has one', () => {
  const accounts = [account(1, { week: 10, fable: 95 }), account(2, { week: 30, fable: 20 }), account(3)]
  assert.equal(picked(accounts, 'claude-fable-5-2'), 2)
  assert.equal(picked(accounts, 'fable'), 2)
  assert.equal(picked(accounts, 'opus'), 3)
})

void test('prefers the account with the fewest running agents already handed it', () => {
  const accounts = [account(1), account(2, { week: 60 })]
  assert.equal(picked(accounts, null, new Map([['account1@example.com:', 1]])), 2)
})

void test('spreads three launches on two accounts with room across both', () => {
  const accounts = [account(1), account(2, { week: 30 })]
  const handedOut = new Map<string, number>()
  const launches: (number | null)[] = []
  for (let launch = 0; launch < 3; launch++) {
    const number = picked(accounts, null, handedOut)
    launches.push(number)
    const key = `account${number}@example.com:`
    handedOut.set(key, (handedOut.get(key) ?? 0) + 1)
  }
  assert.deepEqual(launches, [1, 2, 1])
})

void test('rewrites a claude launch to cswap run and leaves any other command alone', () => {
  assert.equal(pinnedCommand("claude --plugin-dir '/a b/view' --model opus", 3), "cswap run 3 -- --plugin-dir '/a b/view' --model opus")
  assert.equal(pinnedCommand('/home/me/.local/bin/claude --resume', 2), 'cswap run 2 -- --resume')
  assert.equal(pinnedCommand('claude', 2), 'cswap run 2')
  assert.equal(pinnedCommand('claude-code --model opus', 2), null)
  assert.equal(pinnedCommand('FOO=1 claude', 2), null)
  assert.equal(pinnedCommand("'/a b/claude' --model opus", 2), null)
})

void test('reads the model a launch names', () => {
  assert.equal(launchModel('claude --effort high --model claude-fable-5-2 --permission-mode auto'), 'claude-fable-5-2')
  assert.equal(launchModel("claude --model='opus'"), 'opus')
  assert.equal(launchModel('claude --effort high'), null)
})
