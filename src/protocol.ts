// The panel <-> worker contract, declared once: src/panel.tsx and src/worker.ts both read it.
import type { Account, AutoSwitchConfig } from './cswap-json'

/** An agent the plugin started on an account: `key` is that account's e-mail and organization, `label` the agent's terminal title. */
export type RunningAgent = { key: string; label: string }

/**
 * `threshold`: the active account's 5-hour alert point; `config`: cswap's auto-switch settings, null when
 * they could not be read, which with each account's own line tone its gauges; `fetchedAt`: when cswap was
 * asked, in milliseconds since the epoch; `agents`: the running agents the plugin started on an account.
 */
export type AccountsAnswer =
  | { ok: true; accounts: Account[]; threshold: number; config: AutoSwitchConfig | null; fetchedAt: number; agents: RunningAgent[] }
  | { ok: false; error: string }

declare module 'orca' {
  interface PluginRequests {
    /** The accounts `cswap list --json` reports, or why it could not list them. */
    'cswap.accounts': { output: AccountsAnswer }
  }
}
