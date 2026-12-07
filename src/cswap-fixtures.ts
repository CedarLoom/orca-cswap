// Output of claude-swap (`schemaVersion` 1) for the tests, with example addresses and ids.

/** The time the fixtures were read at: 2026-12-01T18:00:00Z. */
export const NOW = Date.parse('2026-12-01T18:00:00Z')

/** `cswap status --json` for a managed active account with these percents of its 5-hour, weekly and Fable weekly usage spent. */
export function statusManaged(fiveHour: number, sevenDay = 31, fable = 18): string {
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
        fiveHour: { pct: fiveHour, resetsAt: '2026-12-01T20:00:00+00:00', countdown: '2h 10m', clock: '20:00' },
        sevenDay: {
          pct: sevenDay,
          resetsAt: '2026-12-05T08:00:00+00:00',
          countdown: '3d 14h',
          clock: 'Sat 08:00',
          expectedPct: 52.4,
          aheadOfPace: false,
          willLastToReset: true
        },
        scoped: [
          {
            pct: fable,
            resetsAt: '2026-12-05T08:00:00+00:00',
            countdown: '3d 14h',
            clock: 'Sat 08:00',
            expectedPct: 52.4,
            aheadOfPace: false,
            willLastToReset: true,
            name: 'Fable'
          }
        ]
      },
      alias: 'work',
      usageFetchedAt: '2026-12-01T17:50:12Z',
      usageAgeSeconds: 48
    },
    totalManagedAccounts: 2
  })
}

/** `cswap config list --json` with these auto-switch lines and `autoswitch.model`, among other settings; null leaves a setting unset. */
export function autoSwitchConfig(threshold: number, weeklyThreshold: number | null, model: string | null = null): string {
  return JSON.stringify({
    schemaVersion: 1,
    path: '/home/example/.claude-swap-backup/settings.json',
    settings: [
      { key: 'autoswitch.threshold', value: threshold, isSet: false },
      { key: 'autoswitch.weeklyThreshold', value: weeklyThreshold, isSet: weeklyThreshold !== null },
      { key: 'autoswitch.intervalSeconds', value: 60.0, isSet: false },
      { key: 'autoswitch.model', value: model, isSet: model !== null },
      { key: 'ui.theme', value: 'auto', isSet: false }
    ]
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

/** `cswap switch --json` from account 2 to account `to`; `switched: false` when it stayed. */
export function switchResult(to: number, switched = true): string {
  return JSON.stringify({
    schemaVersion: 1,
    switched,
    from: { number: 2, email: 'work@example.com' },
    to: { number: to, email: to === 2 ? 'work@example.com' : 'lab@example.com' },
    strategy: 'rotation',
    reason: switched ? 'switched' : 'no-valid-target',
    message: switched ? `Switched to Account-${to}` : 'No other account is in rotation',
    warnings: []
  })
}

/** Account 1 needs a new login, account 2 is active with a Fable window that runs out early, account 3 has fields of unknown types. */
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
        loginExpiresAt: '2026-11-30T09:00:00Z',
        plan: { label: 'Pro', tier: 'default_claude_pro', expired: false, fetchedAt: '2026-11-29T08:00:00Z' }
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
          sevenDay: {
            pct: 61.0,
            resetsAt: '2026-12-05T08:00:00+00:00',
            countdown: '3d 14h',
            clock: 'Sat 08:00',
            expectedPct: 52.4,
            aheadOfPace: true,
            willLastToReset: true
          },
          scoped: [
            {
              pct: 92.0,
              resetsAt: '2026-12-05T08:00:00+00:00',
              countdown: '3d 14h',
              clock: 'Sat 08:00',
              expectedPct: 52.4,
              aheadOfPace: true,
              projectedExhaustionAt: '2026-12-03T09:00:00Z',
              willLastToReset: false,
              name: 'Fable'
            }
          ]
        },
        alias: 'work',
        loginExpiresAt: '2027-01-15T09:00:00Z',
        plan: { label: 'Max 5x', tier: 'default_claude_max_5x', expired: false, fetchedAt: '2026-12-01T08:00:00Z' },
        usageFetchedAt: '2026-12-01T17:50:12Z',
        usageAgeSeconds: 48
      },
      {
        number: 3,
        email: 'lab@example.com',
        organizationName: '',
        organizationUuid: '',
        isOrganization: false,
        active: false,
        usageStatus: 'ok',
        usage: {
          fiveHour: { pct: 12.0, countdown: '4h 31m', clock: '22:30' },
          sevenDay: { pct: '33', countdown: 7, aheadOfPace: 'no' },
          scoped: [{ pct: 5.0 }, 'Fable', { pct: 0.0, name: 'Fable', willLastToReset: null }],
          spend: { used: 0, limit: 0, pct: 0, currency: 'USD' }
        },
        alias: 'lab',
        loginExpiresAt: 'soon',
        plan: 'Pro'
      }
    ]
  },
  null,
  2
)
