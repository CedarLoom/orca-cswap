// The parser of cswap's schema-v1 JSON, on recorded output.
import { assert, test } from 'orca/testing'
import { autoSwitchConfig, ERROR_ENVELOPE, LIST, NOW, STATUS_EXPIRED, STATUS_NONE, STATUS_UNMANAGED, statusManaged } from './cswap-fixtures'
import { parseConfig, parseList, parseStatus } from './cswap-json'

const NO_PACE = { aheadOfPace: null, projectedExhaustionAt: null, willLastToReset: null }
const UNKNOWN = { pct: null, countdown: null, clock: null, ...NO_PACE }

void test('reads the active account from cswap status --json', () => {
  assert.deepEqual(parseStatus(statusManaged(42.5), NOW), {
    kind: 'managed',
    account: {
      number: 2,
      name: 'work',
      email: 'work@example.com',
      organizationUuid: '00000000-0000-4000-8000-000000000002',
      active: true,
      usageStatus: 'ok',
      fiveHour: { pct: 42.5, countdown: '2h 10m', clock: '20:00', ...NO_PACE },
      sevenDay: { pct: 31, countdown: '3d 14h', clock: 'Sat 08:00', aheadOfPace: false, projectedExhaustionAt: null, willLastToReset: true },
      scoped: [{ name: 'Fable', pct: 18, countdown: '3d 14h', clock: 'Sat 08:00', aheadOfPace: false, projectedExhaustionAt: null, willLastToReset: true }],
      plan: null,
      loginExpired: false,
      loginExpiresAt: null,
      disabled: false,
      threshold: null
    }
  })
  assert.deepEqual(parseStatus(STATUS_EXPIRED, NOW), {
    kind: 'managed',
    account: {
      number: 1,
      name: 'personal@example.com',
      email: 'personal@example.com',
      organizationUuid: '',
      active: true,
      usageStatus: 'token_expired',
      fiveHour: UNKNOWN,
      sevenDay: UNKNOWN,
      scoped: [],
      plan: null,
      loginExpired: false,
      loginExpiresAt: null,
      disabled: false,
      threshold: null
    }
  })
  assert.deepEqual(parseStatus(STATUS_UNMANAGED, NOW), { kind: 'unmanaged', email: 'other@example.com' })
  assert.deepEqual(parseStatus(STATUS_NONE, NOW), { kind: 'none' })
})

void test('reads the weekly and scoped windows, the plan and the login expiry from cswap list --json', () => {
  const read = parseList(LIST, NOW).map(({ plan, loginExpired, sevenDay, scoped }) => ({ plan, loginExpired, sevenDay, scoped }))
  assert.deepEqual(read, [
    { plan: 'Pro', loginExpired: true, sevenDay: UNKNOWN, scoped: [] },
    {
      plan: 'Max 5x',
      loginExpired: false,
      sevenDay: { pct: 61, countdown: '3d 14h', clock: 'Sat 08:00', aheadOfPace: true, projectedExhaustionAt: null, willLastToReset: true },
      scoped: [
        { name: 'Fable', pct: 92, countdown: '3d 14h', clock: 'Sat 08:00', aheadOfPace: true, projectedExhaustionAt: '2026-12-03T09:00:00Z', willLastToReset: false }
      ]
    },
    // Fields of an unknown type read as unknown; a scoped entry without a name is left out.
    { plan: null, loginExpired: false, sevenDay: UNKNOWN, scoped: [{ name: 'Fable', pct: 0, countdown: null, clock: null, ...NO_PACE }] }
  ])
  // Before `loginExpiresAt` the login is still good.
  assert.equal(parseList(LIST, Date.parse('2026-11-30T08:59:59Z'))[0]?.loginExpired, false)
  // cswap's own verdict counts whatever the time.
  assert.equal(parseList(LIST.replace('"token_expired"', '"relogin_required"'), 0)[0]?.loginExpired, true)
})

/** The accounts' own switch lines when account 2 of LIST has `line`. */
function withLine(line: number): (number | null)[] {
  return parseList(LIST.replace('"number": 2,', `"number": 2, "threshold": ${line},`), NOW).map((account) => account.threshold)
}

void test('reads the switch lines of cswap, a percent outside 0 to 100 as unset', () => {
  assert.deepEqual(withLine(0), [null, 0, null])
  assert.deepEqual(withLine(85), [null, 85, null])
  assert.deepEqual(withLine(100), [null, 100, null])
  assert.deepEqual(withLine(150), [null, null, null])
  assert.deepEqual(parseConfig(autoSwitchConfig(0, 100)), { threshold: 0, weeklyThreshold: 100, models: [] })
  assert.deepEqual(parseConfig(autoSwitchConfig(-5, 120, 'Opus, Fable')), { threshold: null, weeklyThreshold: null, models: ['opus', 'fable'] })
})

void test('reads a 5-hour pct of 0 or null and refuses a negative one', () => {
  const zero = parseStatus(statusManaged(0), NOW)
  assert.equal(zero.kind === 'managed' ? zero.account.fiveHour.pct : undefined, 0)
  const missing = parseStatus(statusManaged(42).replace('"pct":42', '"pct":null'), NOW)
  assert.equal(missing.kind === 'managed' ? missing.account.fiveHour.pct : undefined, null)
  assert.throws(() => parseStatus(statusManaged(-1), NOW), /usage.fiveHour.pct/)
})

void test('refuses an unknown shape instead of reading part of it', () => {
  assert.throws(() => parseStatus('Usage: cswap [-h]', NOW), /not JSON/)
  assert.throws(() => parseStatus('{"schemaVersion": 2, "active": null}', NOW), /schemaVersion 2/)
  assert.throws(() => parseStatus(ERROR_ENVELOPE, NOW), /No accounts are managed yet/)
  assert.throws(() => parseStatus(STATUS_EXPIRED.replace('"token_expired"', '"ok"'), NOW), /usage is null while usageStatus is ok/)
  assert.throws(() => parseStatus(statusManaged(42).replace('"pct":42', '"pct":"42"'), NOW), /usage.fiveHour.pct/)
  assert.throws(() => parseList('{"schemaVersion": 1, "accounts": {}}', NOW), /accounts is not a list/)
  assert.throws(() => parseList(LIST.replace('"active": true', '"active": "yes"'), NOW), /active is not a boolean/)
})
