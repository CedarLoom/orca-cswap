// `orca plugin check` renders the panel once per scenario; `requests` stands in for the worker's
// answer, so check never runs cswap.
import { defineCheck } from 'orca/testing'
import { LIST, NOW } from './cswap-fixtures'
import { parseList } from './cswap-json'

/** cswap's defaults: 90 for 5 hours, no weekly line of its own, no model group binding the move. */
const DEFAULT_CONFIG = { threshold: 90, weeklyThreshold: null, models: [] }

export default defineCheck({
  accounts: {
    requests: { 'cswap.accounts': () => ({ ok: true, accounts: parseList(LIST, NOW), threshold: 95, config: DEFAULT_CONFIG, fetchedAt: NOW }) }
  },
  'low-lines': {
    requests: {
      'cswap.accounts': () => ({
        ok: true,
        accounts: parseList(LIST, NOW),
        threshold: 45,
        config: { threshold: 40, weeklyThreshold: 50, models: ['fable'] },
        fetchedAt: NOW
      })
    }
  },
  off: {
    requests: {
      'cswap.accounts': () => ({
        ok: true,
        accounts: parseList(LIST.replace('"number": 3,', '"number": 3, "disabled": true,'), NOW),
        threshold: 95,
        config: DEFAULT_CONFIG,
        fetchedAt: NOW
      })
    }
  },
  limits: {
    persisted: { plugin: { view: 'limits' } },
    requests: {
      'cswap.accounts': () => ({
        ok: true,
        accounts: parseList(LIST.replace('"alias": "work",', '"alias": "work", "threshold": 70,'), NOW),
        threshold: 75,
        config: { threshold: 95, weeklyThreshold: null, models: ['fable'] },
        fetchedAt: NOW
      })
    }
  },
  'limits-weekly': {
    persisted: { plugin: { view: 'limits' } },
    requests: {
      'cswap.accounts': () => ({
        ok: true,
        accounts: parseList(LIST.replace('"alias": "work",', '"alias": "work", "threshold": 70,'), NOW),
        threshold: 75,
        config: { threshold: 95, weeklyThreshold: 97, models: [] },
        fetchedAt: NOW
      })
    }
  },
  add: {
    persisted: { plugin: { view: 'add' } },
    requests: { 'cswap.accounts': () => ({ ok: true, accounts: parseList(LIST, NOW), threshold: 95, config: DEFAULT_CONFIG, fetchedAt: NOW }) }
  },
  empty: {
    requests: { 'cswap.accounts': () => ({ ok: true, accounts: [], threshold: 95, config: DEFAULT_CONFIG, fetchedAt: NOW }) }
  },
  error: {
    requests: { 'cswap.accounts': () => ({ ok: false, error: 'cswap was not found on PATH' }) }
  }
})
