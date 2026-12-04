// Shows the accounts `cswap list --json` reports, one card each with a gauge per usage window and the
// agents the plugin started on it. Orca compiles the JSX when the panel loads.
import {
  atom,
  Badge,
  Box,
  Button,
  Callout,
  Code,
  EmptyState,
  env,
  Grid,
  Heading,
  IconButton,
  plugin,
  Progress,
  read,
  RelativeTime,
  Row,
  set,
  Spinner,
  Stack,
  Text,
  type IconName,
  type Tone
} from 'orca'
import { accountKey } from './account-pick'
import type { Account } from './cswap-json'
import type { AccountsAnswer, RunningAgent } from './protocol'
import {
  highestTone,
  linesOf,
  percentText,
  runsOutAt,
  toneOf,
  windowDetails,
  windowsOf,
  type NamedWindow,
  type SwitchLines,
  type WindowKind
} from './usage-windows'

/** The worker's last answer; null while it loads. */
const answer = atom<AccountsAnswer | null>(null)

async function load(): Promise<void> {
  set(answer, null)
  try {
    set(answer, await plugin.request('cswap.accounts'))
  } catch (error) {
    set(answer, { ok: false, error: error instanceof Error ? error.message : String(error) })
  }
}

export function setup(): void {
  void load()
}

const ICONS: Record<WindowKind, IconName> = { session: 'activity', week: 'calendar', scoped: 'star' }

/** A progress ring is not in Orca's component set: a bar, with the percent and tone beside it. */
function Gauge({ window, lines }: { window: NamedWindow; lines: SwitchLines }) {
  const { pct, countdown } = window.usage
  const tone = toneOf(window, lines)
  const tinted = tone !== 'neutral'
  return (
    <Box gap="xs" padding="xs" radius="md" border={tinted ? tone : false} background={tinted ? tone : 'none'}>
      <Row justify="between" align="center" gap="xs">
        <Button variant="ghost" size="xs" icon={ICONS[window.kind]} tone={tone} tooltip={windowDetails(window, env.locale)}>
          {window.short}
        </Button>
        <Text weight="semibold" tone={tone}>
          {percentText(pct)}
        </Text>
      </Row>
      {/* No bar without a reading: an empty bar would read as 0% used. */}
      {pct === null ? null : <Progress label={window.title} labelHidden value={pct} />}
      <Text muted size="xs" truncate>
        {countdown === null ? '-' : `in ${countdown}`}
      </Text>
    </Box>
  )
}

function AccountHeader({ account }: { account: Account }) {
  return (
    <Row gap="sm" align="center">
      <Badge>{`#${account.number}`}</Badge>
      <Box grow gap="none" minWidth={0}>
        <Text weight="semibold" truncate>
          {account.name}
        </Text>
        <Text muted size="sm">
          {account.plan ?? '-'}
        </Text>
      </Box>
      {account.active ? <Badge tone="accent">Active</Badge> : null}
    </Row>
  )
}

function LoginNotice({ account }: { account: Account }) {
  if (account.loginExpired) {
    return (
      <Callout tone="danger" icon="warning" title="Login expired">
        Run <Code>{`cswap login ${account.number}`}</Code> in a terminal.
      </Callout>
    )
  }
  if (account.usageStatus === 'ok') return null
  return (
    <Text muted size="sm">
      {`No usage reading: ${account.usageStatus.replaceAll('_', ' ')}`}
    </Text>
  )
}

/** One line per window that runs out before its reset at the current pace. */
function RunOutNotes({ windows }: { windows: readonly NamedWindow[] }) {
  const notes = windows.flatMap((window) => {
    const at = runsOutAt(window.usage, env.locale)
    return at === null ? [] : [{ id: window.id, text: `${window.title} runs out ${at}, before it resets.` }]
  })
  return notes.map((note) => (
    <Text key={note.id} tone="warning" size="sm">
      {note.text}
    </Text>
  ))
}

function borderOf(account: Account, lines: SwitchLines, windows: readonly NamedWindow[]): Tone | true {
  if (account.active) return 'accent'
  return highestTone(windows, lines) === 'neutral' ? true : 'warning'
}

/** The running agents the plugin started on this account. */
function AgentsLine({ agents }: { agents: readonly RunningAgent[] }) {
  if (agents.length === 0) return null
  return (
    <Text muted size="sm">
      {`Agents: ${agents.map((agent) => agent.label).join(', ')}`}
    </Text>
  )
}

function AccountCard({ account, lines, agents }: { account: Account; lines: SwitchLines; agents: readonly RunningAgent[] }) {
  const windows = windowsOf(account)
  return (
    <Box border={borderOf(account, lines, windows)} radius="lg" padding="sm" gap="sm" background="card">
      <AccountHeader account={account} />
      <LoginNotice account={account} />
      <Grid columns={3} gap="sm">
        {windows.map((window) => (
          <Gauge key={window.id} window={window} lines={lines} />
        ))}
      </Grid>
      <RunOutNotes windows={windows} />
      <AgentsLine agents={agents} />
    </Box>
  )
}

function Body({ current }: { current: AccountsAnswer | null }) {
  if (current === null) return <Spinner label="Loading accounts" />
  if (!current.ok) {
    return (
      <Callout tone="danger" title="cswap could not list the accounts">
        {current.error}
      </Callout>
    )
  }
  if (current.accounts.length === 0) {
    return <EmptyState title="No accounts" description="cswap manages no Claude accounts yet." />
  }
  return current.accounts.map((account) => (
    <AccountCard
      key={String(account.number)}
      account={account}
      lines={linesOf(account.threshold, current.config)}
      agents={current.agents.filter((agent) => agent.key === accountKey(account))}
    />
  ))
}

function Subtitle({ current }: { current: AccountsAnswer | null }) {
  if (current === null || !current.ok) return null
  return (
    <Text muted size="sm">
      Updated <RelativeTime at={current.fetchedAt} />, 5-hour alert at {percentText(current.threshold)}
    </Text>
  )
}

export default function Panel() {
  const current = read(answer)
  return (
    <Stack gap="md">
      <Row justify="between" align="center">
        <Box gap="none">
          <Heading>Claude accounts</Heading>
          <Subtitle current={current} />
        </Box>
        <IconButton icon="refresh" label="Refresh usage" variant="ghost" onPress={load} />
      </Row>
      <Body current={current} />
      <Text muted size="sm">
        Switch the active account with cswap in a terminal. New Claude agents start on the account with the fewest agents, then the most room left.
      </Text>
    </Stack>
  )
}
