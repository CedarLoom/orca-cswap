// `orca plugin check` renders the panel once per scenario; `requests` stands in for the worker's
// answer, so check never runs cswap.
import { defineCheck } from 'orca/testing'
import { LIST, NOW } from './cswap-fixtures'
import { parseList } from './cswap-json'

/** cswap's default lines: 90 for 5 hours, 95 for the week and the model groups. */
const DEFAULT_LINES = { fiveHour: 90, weekly: 95 }

export default defineCheck({
  accounts: {
    requests: { 'cswap.accounts': () => ({ ok: true, accounts: parseList(LIST, NOW), threshold: 95, lines: DEFAULT_LINES, fetchedAt: NOW }) }
  },
  'low-lines': {
    requests: {
      'cswap.accounts': () => ({ ok: true, accounts: parseList(LIST, NOW), threshold: 45, lines: { fiveHour: 40, weekly: 50 }, fetchedAt: NOW })
    }
  },
  empty: {
    requests: { 'cswap.accounts': () => ({ ok: true, accounts: [], threshold: 95, lines: DEFAULT_LINES, fetchedAt: NOW }) }
  },
  error: {
    requests: { 'cswap.accounts': () => ({ ok: false, error: 'cswap was not found on PATH' }) }
  }
})
