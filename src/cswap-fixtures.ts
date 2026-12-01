// Output of claude-swap 1.1.0 (`schemaVersion` 1) for the tests, with example addresses and ids.

/** `cswap status --json` for a managed active account with `pct` of its 5-hour usage spent. */
export function statusManaged(pct: number): string {
  return JSON.stringify({
    schemaVersion: 1,
    active: {
      number: 2,
      email: 'work@example.com',
      organizationName: 'Example Org',
      organizationUuid: '00000000-0000-4000-8000-000000000002',
      isOrganization: true,
      managed: true,
      usageStatus: 'ok',
      usage: {
        fiveHour: { pct, resetsAt: '2026-12-01T20:00:00+00:00', countdown: '2h 10m', clock: '20:00' },
        sevenDay: {
          pct: 31.0,
          resetsAt: '2026-12-05T08:00:00+00:00',
          countdown: '3d 14h',
          clock: 'Sat 08:00',
          expectedPct: 52.4,
          aheadOfPace: false,
          willLastToReset: true
        }
      },
      alias: 'work',
      usageFetchedAt: '2026-12-01T17:50:12Z',
      usageAgeSeconds: 48
    },
    totalManagedAccounts: 2
  })
}

export const STATUS_EXPIRED = JSON.stringify({
  schemaVersion: 1,
  active: {
    number: 1,
    email: 'personal@example.com',
    organizationName: '',
    organizationUuid: '',
    isOrganization: false,
    managed: true,
    usageStatus: 'token_expired',
    usage: null
  },
  totalManagedAccounts: 2
})

export const STATUS_UNMANAGED = JSON.stringify({
  schemaVersion: 1,
  active: { email: 'other@example.com', managed: false }
})

export const STATUS_NONE = JSON.stringify({ schemaVersion: 1, active: null })

export const ERROR_ENVELOPE = JSON.stringify({
  schemaVersion: 1,
  error: { type: 'ConfigError', message: 'No accounts are managed yet' }
})

export const LIST = JSON.stringify(
  {
    schemaVersion: 1,
    activeAccountNumber: 2,
    accounts: [
      {
        number: 1,
        email: 'personal@example.com',
        organizationName: '',
        organizationUuid: '',
        isOrganization: false,
        active: false,
        usageStatus: 'token_expired',
        usage: null,
        loginExpiresAt: '2026-12-02T09:00:00Z'
      },
      {
        number: 2,
        email: 'work@example.com',
        organizationName: 'Example Org',
        organizationUuid: '00000000-0000-4000-8000-000000000002',
        isOrganization: true,
        active: true,
        usageStatus: 'ok',
        usage: {
          fiveHour: { pct: 42.0, resetsAt: '2026-12-01T20:00:00+00:00', countdown: '2h 10m', clock: '20:00' },
          sevenDay: { pct: 31.0, resetsAt: '2026-12-05T08:00:00+00:00', countdown: '3d 14h', clock: 'Sat 08:00' }
        },
        alias: 'work',
        plan: { label: 'Max 5x', tier: 'default_claude_max_5x', expired: false, fetchedAt: '2026-12-01T08:00:00Z' },
        usageFetchedAt: '2026-12-01T17:50:12Z',
        usageAgeSeconds: 48
      }
    ]
  },
  null,
  2
)
