// Reads the schema-v1 JSON of `cswap status --json` and `cswap list --json`. Any other shape throws,
// so callers show an error instead of stale data.

/** cswap bumps `schemaVersion` only on a breaking change to a payload. */
const SCHEMA_VERSION = 1

export type Account = {
  number: number
  /** The alias when the account has one, else its e-mail address. */
  name: string
  email: string
  /** Empty for a personal account; with `email`, what identifies the account (`number` is a slot `cswap move` changes). */
  organizationUuid: string
  active: boolean
  /** `ok` when `fiveHourPct` comes from a fresh reading; otherwise why there is none (`token_expired`, ...). */
  usageStatus: string
  /** Percent of the 5-hour window spent; null when cswap has no figure. */
  fiveHourPct: number | null
}

export type ActiveAccount =
  | { kind: 'none' }
  | { kind: 'unmanaged'; email: string }
  | { kind: 'managed'; account: Account }

type JsonObject = { [key: string]: unknown }

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function fail(what: string): never {
  throw new Error(`Unexpected cswap output: ${what}`)
}

function field<T>(object: JsonObject, key: string, check: (value: unknown) => value is T, what: string): T {
  const value = object[key]
  return check(value) ? value : fail(`${key} is not ${what}`)
}

const isString = (value: unknown): value is string => typeof value === 'string'
const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean'
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const isInteger = (value: unknown): value is number => Number.isInteger(value)

/** Parses the text and checks the envelope; an error envelope throws its message. */
function readPayload(text: string): JsonObject {
  let payload: unknown
  try {
    payload = JSON.parse(text)
  } catch {
    fail('not JSON')
  }
  if (!isObject(payload)) fail('not a JSON object')
  if (payload['schemaVersion'] !== SCHEMA_VERSION) fail(`schemaVersion ${String(payload['schemaVersion'])}`)
  if (isObject(payload['error'])) fail(field(payload['error'], 'message', isString, 'a string'))
  return payload
}

function fiveHourPct(usageStatus: string, usage: unknown): number | null {
  if (usage === null) {
    if (usageStatus === 'ok') fail('usage is null while usageStatus is ok')
    return null
  }
  if (!isObject(usage)) fail('usage is not an object')
  const window = usage['fiveHour']
  if (window === undefined) return null
  if (!isObject(window)) fail('usage.fiveHour is not an object')
  const pct = window['pct']
  if (pct === null) return null
  return isNumber(pct) && pct >= 0 ? pct : fail('usage.fiveHour.pct is not a number')
}

function readAccount(row: JsonObject, active: boolean): Account {
  const email = field(row, 'email', isString, 'a string')
  const alias = row['alias'] === undefined ? '' : field(row, 'alias', isString, 'a string')
  const usageStatus = field(row, 'usageStatus', isString, 'a string')
  return {
    number: field(row, 'number', isInteger, 'an integer'),
    name: alias || email,
    email,
    organizationUuid: field(row, 'organizationUuid', isString, 'a string'),
    active,
    usageStatus,
    fiveHourPct: fiveHourPct(usageStatus, row['usage'])
  }
}

export function parseStatus(text: string): ActiveAccount {
  const active = readPayload(text)['active']
  if (active === null) return { kind: 'none' }
  if (!isObject(active)) fail('active is not an object')
  if (field(active, 'managed', isBoolean, 'a boolean')) {
    return { kind: 'managed', account: readAccount(active, true) }
  }
  return { kind: 'unmanaged', email: field(active, 'email', isString, 'a string') }
}

export function parseList(text: string): Account[] {
  const accounts = readPayload(text)['accounts']
  if (!Array.isArray(accounts)) fail('accounts is not a list')
  return accounts.map((row: unknown) => {
    if (!isObject(row)) fail('an account is not an object')
    return readAccount(row, field(row, 'active', isBoolean, 'a boolean'))
  })
}
