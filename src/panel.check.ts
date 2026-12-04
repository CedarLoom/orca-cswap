// `orca plugin check` renders the panel once per scenario; `requests` stands in for the worker's
// answer, so check never runs cswap.
import { defineCheck } from 'orca/testing'
import { LIST, NOW } from './cswap-fixtures'
import { parseList } from './cswap-json'

/** cswap's defaults: 90 for 5 hours, no weekly line of its own, no model group binding the move. */
const DEFAULT_CONFIG = { threshold: 90, weeklyThreshold: null, models: [] }

/** Two agents the plugin started on account 2 of LIST. */
const AGENTS = [
  { key: 'work@example.com:00000000-0000-4000-8000-000000000002', label: 'Fix login redirect' },
  { key: 'work@example.com:00000000-0000-4000-8000-000000000002', label: 'Review pull request 12' }
]

export default defineCheck({
  accounts: {
    requests: {
      'cswap.accounts': () => ({ ok: true, accounts: parseList(LIST, NOW), threshold: 95, config: DEFAULT_CONFIG, fetchedAt: NOW, agents: AGENTS })
    }
  },
  'low-lines': {
    requests: {
      'cswap.accounts': () => ({
        ok: true,
        accounts: parseList(LIST, NOW),
        threshold: 45,
        config: { threshold: 40, weeklyThreshold: 50, models: ['fable'] },
        fetchedAt: NOW,
        agents: []
      })
    }
  },
  empty: {
    requests: { 'cswap.accounts': () => ({ ok: true, accounts: [], threshold: 95, config: DEFAULT_CONFIG, fetchedAt: NOW, agents: [] }) }
  },
  error: {
    requests: { 'cswap.accounts': () => ({ ok: false, error: 'cswap was not found on PATH' }) }
  }
})
