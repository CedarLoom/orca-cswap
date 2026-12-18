// The panel <-> worker contract, declared once: src/panel.tsx and src/worker.ts both read it.
import type { Account, AutoSwitchConfig, LimitKey } from './cswap-json'

/**
 * `threshold`: the active account's 5-hour alert point; `config`: cswap's auto-switch settings, null when
 * they could not be read, which with each account's own line tone its gauges; `fetchedAt`: when cswap was
 * asked, in milliseconds since the epoch.
 */
export type AccountsAnswer =
  | { ok: true; accounts: Account[]; threshold: number; config: AutoSwitchConfig | null; fetchedAt: number }
  | { ok: false; error: string }

/** An account by its slot: `number` is the slot, which `cswap move` can change, so the e-mail and organization name it. */
export type AccountRef = { number: number; email: string; organizationUuid: string }

/** What identifies an account across slots, which `cswap move` changes. */
export function accountKey(account: Pick<AccountRef, 'email' | 'organizationUuid'>): string {
  return `${account.email}:${account.organizationUuid}`
}

/** An account to switch on or off. */
export type SetOnInput = AccountRef & { on: boolean }

/** A limit as the panel sends it: a percent from 0 to 100 with at most one decimal, so it reaches cswap as typed. */
export function isLimit(value: unknown): value is number {
  return typeof value === 'number' && value >= 0 && value <= 100 && /^\d+(\.\d)?$/.test(String(value))
}

/**
 * A global switch line to set: `pct` passes isLimit, and cswap narrows its range further. A null `pct`
 * unsets the weekly line, which then follows each account's 5-hour line; the 5-hour line is never unset.
 */
export type LimitInput = { key: LimitKey; pct: number | null }

/** The values of `autoswitch.model` the panel sets: the model groups whose weekly window also moves cswap. */
export const MODEL_CHOICES = ['Fable', 'Opus', 'Fable,Opus', 'all'] as const
export type ModelChoice = (typeof MODEL_CHOICES)[number]

/** `models`: null unsets `autoswitch.model`, so no model group moves cswap. */
export type ModelsInput = { models: ModelChoice | null }

/** An account's own switch line: `pct` as in LimitInput, or null to go back to the global one. */
export type AccountLimitInput = AccountRef & { pct: number | null }

export type Outcome = { ok: true } | { ok: false; error: string }

/** Identifies one status refresh within a single worker activation; `refresh` is 0 when none was queued. */
export type RefreshRef = { worker: string; refresh: number }

/** A status poll's account list, tagged with the worker activation and refresh that read it. */
export type AccountsEvent = Extract<AccountsAnswer, { ok: true }> & RefreshRef

/** What a change request answers: the status refresh queued after it, with `refresh` 0 when none was queued. */
export type ChangeAnswer = Outcome & RefreshRef

/** Posted after every status refresh, success or failure, once its account list was posted (if it read one). */
export type RefreshedEvent = RefreshRef

/** `link`: the sign-in page `cswap login` printed, to open in a browser where the account can sign in. */
export type LoginAnswer = { ok: true; link: string } | { ok: false; error: string }

/** The code the sign-in page shows, for the running `cswap login`. */
export type LoginCodeInput = { code: string }

declare module 'orca' {
  interface PluginRequests {
    /** The accounts `cswap list --json` reports, or why it could not list them. */
    'cswap.accounts': { output: AccountsAnswer }
    /** Switches an account on (`cswap enable`) or off (`cswap disable`, after a switch away when it is active). */
    'cswap.setOn': { input: SetOnInput; output: ChangeAnswer }
    /** Makes an account that is on and needs no new sign-in the active one (`cswap switch N`). */
    'cswap.use': { input: AccountRef; output: ChangeAnswer }
    /** Sets a global switch line (`cswap config set autoswitch.threshold|weeklyThreshold PCT`), or unsets the weekly one. */
    'cswap.setLimit': { input: LimitInput; output: ChangeAnswer }
    /** Sets `autoswitch.model` (`cswap config set autoswitch.model NAMES`) or unsets it. */
    'cswap.setModels': { input: ModelsInput; output: ChangeAnswer }
    /** Sets or removes an account's own switch line (`cswap threshold N PCT`, `cswap threshold N --unset`). */
    'cswap.setAccountLimit': { input: AccountLimitInput; output: ChangeAnswer }
    /** Starts `cswap login N` for an account that needs a new sign-in, or answers the one already running for it. */
    'cswap.login': { input: AccountRef; output: LoginAnswer }
    /** Types the code into the running `cswap login`. */
    'cswap.loginCode': { input: LoginCodeInput; output: Outcome }
    /** Stops the running `cswap login` of the account, which then ends as `cswap.loginEnded`; ok when none runs. */
    'cswap.loginCancel': { input: AccountRef; output: Outcome }
  }
  interface PluginPanelEvents {
    /** The accounts each status poll read, about once a minute and after each change, tagged with its refresh. */
    'cswap.accounts': AccountsEvent
    /** Posted after every status refresh, success or failure; the panel falls back to requesting when it saw no `cswap.accounts` for it. */
    'cswap.refreshed': RefreshedEvent
    /** The running `cswap login` of the account ended: ok once `cswap list` no longer reports it as needing a new sign-in. */
    'cswap.loginEnded': Outcome & Pick<AccountRef, 'email' | 'organizationUuid'> & RefreshRef
  }
}
