// The panel <-> worker contract, declared once: src/panel.tsx and src/worker.ts both read it.
import type { Account, AutoSwitchConfig } from './cswap-json'

/**
 * `threshold`: the active account's 5-hour alert point; `config`: cswap's auto-switch settings, null when
 * they could not be read, which with each account's own line tone its gauges; `fetchedAt`: when cswap was
 * asked, in milliseconds since the epoch.
 */
export type AccountsAnswer =
  | { ok: true; accounts: Account[]; threshold: number; config: AutoSwitchConfig | null; fetchedAt: number }
  | { ok: false; error: string }

/** An account to switch on or off: `number` is its slot, which `cswap move` can change, so the e-mail and organization name it. */
export type SetOnInput = { number: number; email: string; organizationUuid: string; on: boolean }

export type SetOnAnswer = { ok: true } | { ok: false; error: string }

declare module 'orca' {
  interface PluginRequests {
    /** The accounts `cswap list --json` reports, or why it could not list them. */
    'cswap.accounts': { output: AccountsAnswer }
    /** Switches an account on (`cswap enable`) or off (`cswap disable`, after a switch away when it is active). */
    'cswap.setOn': { input: SetOnInput; output: SetOnAnswer }
  }
}
