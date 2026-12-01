// `orca plugin check` renders the panel once per scenario; `requests` stands in for the worker's
// answer, so check never runs cswap.
import { defineCheck } from 'orca/testing'
import { LIST, NOW } from './cswap-fixtures'
import { parseList } from './cswap-json'

export default defineCheck({
  accounts: {
    settings: { usageThreshold: 80 },
    requests: { 'cswap.accounts': () => ({ ok: true, accounts: parseList(LIST, NOW), threshold: 80, fetchedAt: NOW }) }
  },
  'low-threshold': {
    settings: { usageThreshold: 40 },
    requests: { 'cswap.accounts': () => ({ ok: true, accounts: parseList(LIST, NOW), threshold: 40, fetchedAt: NOW }) }
  },
  empty: {
    settings: { usageThreshold: 80 },
    requests: { 'cswap.accounts': () => ({ ok: true, accounts: [], threshold: 80, fetchedAt: NOW }) }
  },
  error: {
    settings: { usageThreshold: 80 },
    requests: { 'cswap.accounts': () => ({ ok: false, error: 'cswap was not found on PATH' }) }
  }
})
