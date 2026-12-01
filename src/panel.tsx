// Lists the accounts `cswap list --json` reports; read only. Orca compiles the JSX when the panel loads.
import {
  atom,
  Button,
  Callout,
  EmptyState,
  Heading,
  plugin,
  read,
  Row,
  set,
  Spinner,
  Stack,
  Table,
  type TableRow
} from 'orca'
import type { Account } from './cswap-json'
import type { AccountsAnswer } from './protocol'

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

const COLUMNS = [
  { key: 'number', label: '#', width: 'xs' },
  { key: 'account', label: 'Account' },
  { key: 'usage', label: '5h usage', align: 'end', width: 'sm' },
  { key: 'active', label: 'Active', width: 'xs' }
] as const

function usageCell(account: Account): string {
  if (account.fiveHourPct !== null) return `${Math.round(account.fiveHourPct)}%`
  return account.usageStatus === 'ok' ? '-' : account.usageStatus.replaceAll('_', ' ')
}

function toRow(account: Account): TableRow {
  return {
    key: String(account.number),
    cells: {
      number: account.number,
      account: account.name,
      usage: usageCell(account),
      active: account.active ? 'Active' : ''
    }
  }
}

function Body() {
  const current = read(answer)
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
  return <Table label="Claude accounts" columns={COLUMNS} rows={current.accounts.map(toRow)} />
}

export default function Panel() {
  return (
    <Stack gap="md">
      <Row justify="between">
        <Heading>Claude accounts</Heading>
        <Button variant="ghost" onPress={load}>
          Refresh
        </Button>
      </Row>
      <Body />
    </Stack>
  )
}
