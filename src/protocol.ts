// The panel <-> worker contract, declared once: src/panel.tsx and src/worker.ts both read it.
import type { Account } from './cswap-json'

export type AccountsAnswer = { ok: true; accounts: Account[] } | { ok: false; error: string }

declare module 'orca' {
  interface PluginRequests {
    /** The accounts `cswap list --json` reports, or why it could not list them. */
    'cswap.accounts': { output: AccountsAnswer }
  }
}
