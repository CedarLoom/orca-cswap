// The panel <-> worker contract, declared once: src/panel.tsx and src/worker.ts both read it.
import type { Account } from './cswap-json'

/** `threshold`: the 5-hour alert point, which also tones the gauges; `fetchedAt`: when cswap was asked, in milliseconds since the epoch. */
export type AccountsAnswer = { ok: true; accounts: Account[]; threshold: number; fetchedAt: number } | { ok: false; error: string }

declare module 'orca' {
  interface PluginRequests {
    /** The accounts `cswap list --json` reports, or why it could not list them. */
    'cswap.accounts': { output: AccountsAnswer }
  }
}
