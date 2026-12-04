// The `agent.launch.before` hook: starts each Claude agent of a local workspace on the cswap account
// with the fewest agents, then the most room left, through `cswap run`, and remembers which account each running agent got.
import type { OrcaWorkerApi, PluginHooks } from 'orca/worker'
import type { Account } from './cswap-json'
import { accountKey, launchModel, pickAccount, pinnedCommand } from './account-pick'
import type { RunningAgent } from './protocol'

const STORAGE_KEY = 'handouts'
/** How long an agent whose terminal Orca cannot list counts as running: one 5-hour window. */
const UNTRACKED_MS = 5 * 60 * 60 * 1000
/** The hook runs before Orca opens the terminal: a hand-out this young stays while its terminal is not listed yet. */
const STARTING_MS = 60 * 1000
/** Orca starts the launch unchanged after 2 s: past this, the hook neither pins nor records it. */
const BUDGET_MS = 1500

/** One agent the hook pinned to an account. */
type Handout = { key: string; terminalId: string | null; workspaceId: string; title: string | null; at: number }

export type LaunchState = {
  /** The accounts of the last `cswap list` read; null before the first one and after a failed one. */
  accounts: Account[] | null
  handouts: Handout[]
}

type LaunchEvent = PluginHooks['agent.launch.before']['event']

function isHandout(value: unknown): value is Handout {
  if (typeof value !== 'object' || value === null) return false
  const row: { [key: string]: unknown } = { ...value }
  return (
    typeof row['key'] === 'string' &&
    (row['terminalId'] === null || typeof row['terminalId'] === 'string') &&
    typeof row['workspaceId'] === 'string' &&
    (row['title'] === null || typeof row['title'] === 'string') &&
    typeof row['at'] === 'number'
  )
}

/** The hand-outs an earlier run of the worker stored; anything unreadable is dropped. */
export async function loadHandouts(orca: OrcaWorkerApi): Promise<Handout[]> {
  const stored = await orca.storage.get(STORAGE_KEY)
  return Array.isArray(stored) ? stored.filter(isHandout) : []
}

function saveHandouts(orca: OrcaWorkerApi, state: LaunchState): void {
  orca.storage.set(STORAGE_KEY, state.handouts).catch((error: unknown) => orca.log(`Storing the agent accounts failed: ${String(error)}`))
}

/** cswap and its accounts are on this computer only: a workspace on another host keeps its launch. */
async function isLocal(orca: OrcaWorkerApi, workspaceId: string | null): Promise<boolean> {
  if (workspaceId === null) return false
  const { workspaces } = await orca.host.call('workspace.list')
  // The hook names a worktree by Orca's own id, `<projectId>::<path>`, which `workspace.list` does not give.
  // shortcut: relies on that id form; switch to the event's `workspaceListId` once Orca adds it to this hook.
  const row = workspaces.find((workspace) => workspace.id === workspaceId || `${workspace.projectId}::${workspace.path}` === workspaceId)
  return row !== undefined && (row.hostId === null || row.hostId === 'local')
}

function runningCounts(handouts: readonly Handout[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const handout of handouts) counts.set(handout.key, (counts.get(handout.key) ?? 0) + 1)
  return counts
}

/** The launch pinned to the picked account, or null to run it unchanged. */
async function pin(orca: OrcaWorkerApi, state: LaunchState, event: LaunchEvent, now: () => number): Promise<LaunchEvent | null> {
  const start = now()
  if (event.agent !== 'claude' || state.accounts === null || !(await isLocal(orca, event.workspaceId))) return null
  if (now() - start > BUDGET_MS) return null
  // No await from here to the push: a launch beside this one sees its hand-out.
  const account = pickAccount(state.accounts, launchModel(event.command), runningCounts(state.handouts))
  const command = account === null ? null : pinnedCommand(event.command, account.number)
  if (account === null || command === null || event.workspaceId === null) return null
  state.handouts.push({ key: accountKey(account), terminalId: event.terminalId ?? null, workspaceId: event.workspaceId, title: null, at: start })
  saveHandouts(orca, state)
  orca.log(`Starting a Claude agent on cswap account ${account.number}`)
  return { ...event, command }
}

export function registerLaunchHook(orca: OrcaWorkerApi, state: LaunchState, now: () => number): void {
  orca.hooks.on('agent.launch.before', async (event, next) => {
    try {
      const pinned = await pin(orca, state, event, now)
      return pinned === null ? next() : next(pinned)
    } catch (error) {
      orca.log(`Agent launch left on the active account: ${error instanceof Error ? error.message : String(error)}`)
      return next()
    }
  })
}

/** Each workspace's terminals, or null when Orca could not list them all. */
async function terminalsOf(orca: OrcaWorkerApi, workspaceIds: Iterable<string>): Promise<Map<string, Map<string, string | null> | null>> {
  const listed = new Map<string, Map<string, string | null> | null>()
  await Promise.all(
    [...workspaceIds].map(async (workspaceId) => {
      try {
        const { terminals, truncated } = await orca.host.call('terminal.list', { workspaceId })
        listed.set(workspaceId, truncated ? null : new Map(terminals.map((terminal) => [terminal.id, terminal.title ?? null])))
      } catch {
        listed.set(workspaceId, null)
      }
    })
  )
  return listed
}

/**
 * Drops the hand-outs whose terminal Orca no longer lists, and keeps each listed one's title. One Orca
 * cannot check (no terminal id, or its workspace's terminals not listed) counts for `UNTRACKED_MS`.
 * shortcut: an open terminal counts as a running agent, also after the agent exits in it; switch to
 * `agents.list` (capability `agent:read`) once Orca shows that it lists agents started through `cswap run`.
 */
export async function pruneHandouts(orca: OrcaWorkerApi, state: LaunchState, now: number): Promise<void> {
  const listed = await terminalsOf(orca, new Set(state.handouts.map((handout) => handout.workspaceId)))
  // Filtered after the await, so a hand-out the hook added meanwhile stays.
  const before = state.handouts.length
  state.handouts = state.handouts.filter((handout) => {
    const terminals = listed.get(handout.workspaceId)
    if (terminals === undefined || terminals === null || handout.terminalId === null) return now - handout.at < UNTRACKED_MS
    if (!terminals.has(handout.terminalId)) return now - handout.at < STARTING_MS
    handout.title = terminals.get(handout.terminalId) ?? handout.title
    return true
  })
  if (state.handouts.length !== before) saveHandouts(orca, state)
}

/** The running agents the hook pinned, for the panel. */
export function runningAgents(state: LaunchState): RunningAgent[] {
  return state.handouts.map((handout) => ({ key: handout.key, label: handout.title ?? handout.terminalId ?? 'Agent' }))
}
