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

/** What a change request answers: `refresh` is the status refresh queued after it, or 0 when none was queued. */
export type ChangeAnswer = Outcome & { refresh: number }

/** Posted after every status refresh, success or failure: `listed` is true when it first posted `cswap.accounts`. */
export type RefreshedEvent = { refresh: number; listed: boolean }

/** `link`: the sign-in page `cswap login` printed, to open in a browser where the account can sign in. */
export type LoginAnswer = { ok: true; link: string } | { ok: false; error: string }

/** A sign-in the panel starts: `cswap login N` for an account that needs a new sign-in, or `cswap login` for a new account when null. */
export type SignInTarget = AccountRef | null

/** What names a sign-in: its account's key, or `new` for a new account, which no accountKey equals. */
export function signInTargetKey(target: SignInTarget): string {
  return target === null ? 'new' : accountKey(target)
}

/** A Console API key or setup-token for `cswap add-token -`, which reads it from stdin. */
export type TokenInput = { token: string }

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
    /** Starts `cswap login N` for an account that needs a new sign-in, or `cswap login` for a new account, or answers the one already running for it. */
    'cswap.login': { input: SignInTarget; output: LoginAnswer }
    /** Types the code into the running `cswap login`. */
    'cswap.loginCode': { input: LoginCodeInput; output: Outcome }
    /** Stops the running `cswap login` of the target, which then ends as `cswap.loginEnded`; ok when none runs. */
    'cswap.loginCancel': { input: SignInTarget; output: Outcome }
    /** Removes an account that is not the active one (`cswap remove N --yes`). */
    'cswap.remove': { input: AccountRef; output: ChangeAnswer }
    /** Adds the account Claude Code is signed in as (`cswap add`). */
    'cswap.add': { output: ChangeAnswer }
    /** Adds a Console API key or setup-token as an account (`cswap add-token -`, the key on stdin). */
    'cswap.addToken': { input: TokenInput; output: ChangeAnswer }
  }
  interface PluginPanelEvents {
    /** The accounts each status poll read, about once a minute and after each change. */
    'cswap.accounts': Extract<AccountsAnswer, { ok: true }>
    /** Posted after every status refresh, success or failure, with whether it posted `cswap.accounts`. */
    'cswap.refreshed': RefreshedEvent
    /**
     * The running `cswap login` ended, `key` its signInTargetKey: ok once `cswap list` no longer reports the account as
     * needing a new sign-in, or, for a new account, once cswap exited without error.
     */
    'cswap.loginEnded': Outcome & { key: string; refresh: number }
  }
}
