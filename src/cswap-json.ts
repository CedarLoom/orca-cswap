// Reads the schema-v1 JSON of `cswap status --json`, `cswap list --json`, `cswap config list --json`
// and `cswap switch --json`. A broken envelope or payload throws, so callers show an error instead of
// stale data; a missing or unknown field of a usage window, the plan, the login expiry or a setting
// reads as unknown.

/** cswap bumps `schemaVersion` only on a breaking change to a payload. */
const SCHEMA_VERSION = 1

/** One usage window; null where cswap gives no value or one of another type. */
export type UsageWindow = {
  /** Percent of the window spent. */
  pct: number | null
  /** cswap's time left to the reset, such as `3d 14h`. */
  countdown: string | null
  /** cswap's reset time, such as `Sat 08:00`. */
  clock: string | null
  /** Weekly windows: whether usage runs ahead of an even spread over the week. */
  aheadOfPace: boolean | null
  /** Weekly windows: the ISO-8601 time the window runs out at the current pace. */
  projectedExhaustionAt: string | null
  /** Weekly windows: whether the current pace lasts until the reset. */
  willLastToReset: boolean | null
}

/** The weekly window of one model group, such as `Fable`. */
export type ScopedWindow = UsageWindow & { name: string }

export type Account = {
  number: number
  /** The alias when the account has one, else its e-mail address. */
  name: string
  email: string
  /** Empty for a personal account; with `email`, what identifies the account (`number` is a slot `cswap move` changes). */
  organizationUuid: string
  active: boolean
  /** `ok` when the usage comes from a fresh reading; otherwise why there is none (`token_expired`, ...). */
  usageStatus: string
  fiveHour: UsageWindow
  /** The weekly window of all models. */
  sevenDay: UsageWindow
  scoped: ScopedWindow[]
  /** The subscription plan, such as `Max 5x`. */
  plan: string | null
  /** The stored login needs `cswap login`: cswap says so, or its `loginExpiresAt` has passed. */
  loginExpired: boolean
  /** When the stored login expires, as cswap prints it; null when it does not say. A new sign-in changes it. */
  loginExpiresAt: string | null
  /** Held out of auto-rotation with `cswap disable`; cswap sends the flag only when it is set. */
  disabled: boolean
  /** Its own switch line (`cswap threshold`), in place of `autoswitch.threshold`; null on that one. Only `cswap list` sends it. */
  threshold: number | null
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

function optional<T>(value: unknown, check: (value: unknown) => value is T): T | null {
  return check(value) ? value : null
}

const isString = (value: unknown): value is string => typeof value === 'string'
const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean'
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const isInteger = (value: unknown): value is number => Number.isInteger(value)
const isPercent = (value: unknown): value is number => isNumber(value) && value >= 0 && value <= 100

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

function readWindow(value: unknown): UsageWindow {
  const window = isObject(value) ? value : {}
  const pct = window['pct']
  return {
    pct: isNumber(pct) && pct >= 0 ? pct : null,
    countdown: optional(window['countdown'], isString),
    clock: optional(window['clock'], isString),
    aheadOfPace: optional(window['aheadOfPace'], isBoolean),
    projectedExhaustionAt: optional(window['projectedExhaustionAt'], isString),
    willLastToReset: optional(window['willLastToReset'], isBoolean)
  }
}

/** Every scoped window that has a name, in cswap's order. */
function readScoped(value: unknown): ScopedWindow[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry: unknown) => {
    if (!isObject(entry)) return []
    const name = entry['name']
    return isString(name) && name !== '' ? [{ ...readWindow(entry), name }] : []
  })
}

function readPlan(value: unknown): string | null {
  return isObject(value) ? optional(value['label'], isString) : null
}

function isLoginExpired(row: JsonObject, usageStatus: string, now: number): boolean {
  const expiresAt = row['loginExpiresAt']
  return usageStatus === 'relogin_required' || (isString(expiresAt) && Date.parse(expiresAt) <= now)
}

function readAccount(row: JsonObject, active: boolean, now: number): Account {
  const email = field(row, 'email', isString, 'a string')
  const alias = row['alias'] === undefined ? '' : field(row, 'alias', isString, 'a string')
  const usageStatus = field(row, 'usageStatus', isString, 'a string')
  const usage = isObject(row['usage']) ? row['usage'] : {}
  return {
    number: field(row, 'number', isInteger, 'an integer'),
    name: alias || email,
    email,
    organizationUuid: field(row, 'organizationUuid', isString, 'a string'),
    active,
    usageStatus,
    fiveHour: { ...readWindow(usage['fiveHour']), pct: fiveHourPct(usageStatus, row['usage']) },
    sevenDay: readWindow(usage['sevenDay']),
    scoped: readScoped(usage['scoped']),
    plan: readPlan(row['plan']),
    loginExpired: isLoginExpired(row, usageStatus, now),
    loginExpiresAt: optional(row['loginExpiresAt'], isString),
    disabled: row['disabled'] === true,
    threshold: optional(row['threshold'], isPercent)
  }
}

/** `now`: milliseconds since the epoch, to tell whether the login has expired. */
export function parseStatus(text: string, now: number): ActiveAccount {
  const active = readPayload(text)['active']
  if (active === null) return { kind: 'none' }
  if (!isObject(active)) fail('active is not an object')
  if (field(active, 'managed', isBoolean, 'a boolean')) {
    return { kind: 'managed', account: readAccount(active, true, now) }
  }
  return { kind: 'unmanaged', email: field(active, 'email', isString, 'a string') }
}

/** cswap's auto-switch lines in percent; null where a setting is missing, unset or not a percent. */
export type AutoSwitchConfig = {
  /** `autoswitch.threshold`: the 5-hour line (and every window's, without a weekly one). */
  threshold: number | null
  /** `autoswitch.weeklyThreshold`: the line of the weekly and per-model windows. */
  weeklyThreshold: number | null
  /** `autoswitch.model`, lowercased: the model groups whose weekly window also binds the move; `all` for every one. */
  models: string[]
}

/** cswap's two global switch lines, as `cswap config set` names them after `autoswitch.`. */
export type LimitKey = keyof Pick<AutoSwitchConfig, 'threshold' | 'weeklyThreshold'>

/** Reads the auto-switch lines from `cswap config list --json`. */
export function parseConfig(text: string): AutoSwitchConfig {
  const settings = readPayload(text)['settings']
  if (!Array.isArray(settings)) fail('settings is not a list')
  const valueOf = (key: string): unknown => {
    const entry: unknown = settings.find((setting: unknown) => isObject(setting) && setting['key'] === key)
    return isObject(entry) ? entry['value'] : null
  }
  // cswap's own split (`parse_model_names`): comma-separated, trimmed, matched case-insensitively.
  const model = optional(valueOf('autoswitch.model'), isString) ?? ''
  return {
    threshold: optional(valueOf('autoswitch.threshold'), isPercent),
    weeklyThreshold: optional(valueOf('autoswitch.weeklyThreshold'), isPercent),
    models: [...new Set(model.split(',').flatMap((name) => (name.trim() === '' ? [] : [name.trim().toLowerCase()])))]
  }
}

/** `now`: milliseconds since the epoch, to tell whether a login has expired. */
export function parseList(text: string, now: number): Account[] {
  const accounts = readPayload(text)['accounts']
  if (!Array.isArray(accounts)) fail('accounts is not a list')
  return accounts.map((row: unknown) => {
    if (!isObject(row)) fail('an account is not an object')
    return readAccount(row, field(row, 'active', isBoolean, 'a boolean'), now)
  })
}

/** The slot and e-mail of the account `cswap switch --json` moved to; a switch that did not move throws cswap's message. */
export function parseSwitch(text: string): { number: number; email: string } {
  const payload = readPayload(text)
  if (payload['switched'] !== true) throw new Error(`cswap did not switch: ${optional(payload['message'], isString) ?? 'no reason given'}`)
  const to = payload['to']
  if (!isObject(to)) fail('to is not an object')
  return { number: field(to, 'number', isInteger, 'an integer'), email: field(to, 'email', isString, 'a string') }
}
