// The parser of cswap's schema-v1 JSON, on recorded output.
import { assert, test } from 'orca/testing'
import { ERROR_ENVELOPE, LIST, STATUS_EXPIRED, STATUS_NONE, STATUS_UNMANAGED, statusManaged } from './cswap-fixtures'
import { parseList, parseStatus } from './cswap-json'

void test('reads the active account from cswap status --json', () => {
  assert.deepEqual(parseStatus(statusManaged(42.5)), {
    kind: 'managed',
    account: { number: 2, name: 'work', email: 'work@example.com', organizationUuid: '00000000-0000-4000-8000-000000000002', active: true, usageStatus: 'ok', fiveHourPct: 42.5 }
  })
  assert.deepEqual(parseStatus(STATUS_EXPIRED), {
    kind: 'managed',
    account: {
      number: 1,
      name: 'personal@example.com',
      email: 'personal@example.com',
      organizationUuid: '',
      active: true,
      usageStatus: 'token_expired',
      fiveHourPct: null
    }
  })
  assert.deepEqual(parseStatus(STATUS_UNMANAGED), { kind: 'unmanaged', email: 'other@example.com' })
  assert.deepEqual(parseStatus(STATUS_NONE), { kind: 'none' })
})

void test('refuses an unknown shape instead of reading part of it', () => {
  assert.throws(() => parseStatus('Usage: cswap [-h]'), /not JSON/)
  assert.throws(() => parseStatus('{"schemaVersion": 2, "active": null}'), /schemaVersion 2/)
  assert.throws(() => parseStatus(ERROR_ENVELOPE), /No accounts are managed yet/)
  assert.throws(() => parseStatus(statusManaged(42).replace('"pct":42', '"pct":"42"')), /usage.fiveHour.pct/)
  assert.throws(() => parseList('{"schemaVersion": 1, "accounts": {}}'), /accounts is not a list/)
  assert.throws(() => parseList(LIST.replace('"active": true', '"active": "yes"')), /active is not a boolean/)
})
