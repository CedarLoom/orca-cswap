// `orca plugin check` renders the panel once per scenario; `requests` stands in for the worker's
// answer, so check never runs cswap.
import { defineCheck } from 'orca/testing'

export default defineCheck({
  accounts: {
    settings: { usageThreshold: 80 },
    requests: {
      'cswap.accounts': () => ({
        ok: true,
        accounts: [
          { number: 1, name: 'personal@example.com', email: 'personal@example.com', organizationUuid: '', active: false, usageStatus: 'token_expired', fiveHourPct: null },
          { number: 2, name: 'work', email: 'work@example.com', organizationUuid: '00000000-0000-4000-8000-000000000002', active: true, usageStatus: 'ok', fiveHourPct: 42 },
          { number: 3, name: 'client', email: 'client@example.com', organizationUuid: '00000000-0000-4000-8000-000000000003', active: false, usageStatus: 'ok', fiveHourPct: 87 }
        ]
      })
    }
  },
  empty: {
    settings: { usageThreshold: 80 },
    requests: { 'cswap.accounts': () => ({ ok: true, accounts: [] }) }
  },
  error: {
    settings: { usageThreshold: 80 },
    requests: { 'cswap.accounts': () => ({ ok: false, error: 'cswap was not found on PATH' }) }
  }
})
