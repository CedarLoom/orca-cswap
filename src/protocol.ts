// The panel <-> worker contract, declared once: src/panel.tsx and src/worker.ts both read it.
import type { Account } from './cswap-json'
import type { SwitchLines } from './usage-windows'

/**
 * `threshold`: the 5-hour alert point; `lines`: cswap's move-away lines, which tone the gauges;
 * `fetchedAt`: when cswap was asked, in milliseconds since the epoch.
 */
export type AccountsAnswer =
  | { ok: true; accounts: Account[]; threshold: number; lines: SwitchLines; fetchedAt: number }
  | { ok: false; error: string }

declare module 'orca' {
  interface PluginRequests {
    /** The accounts `cswap list --json` reports, or why it could not list them. */
    'cswap.accounts': { output: AccountsAnswer }
  }
}
