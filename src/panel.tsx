// Shows the accounts `cswap list --json` reports, one card each with a gauge per usage window, a
// switch that turns the account on or off, and a sign-in button where cswap needs a new sign-in.
// Orca compiles the JSX when the panel loads.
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
  Input,
  Link,
  plugin,
  Progress,
  read,
  RelativeTime,
  Row,
  set,
  Spinner,
  Stack,
  Switch,
  Text,
  update,
  type IconName,
  type PanelContext,
  type Tone
} from 'orca'
import type { Account } from './cswap-json'
import type { AccountsAnswer } from './protocol'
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
/** Counts the loads, so an older one that answers late does not replace a newer answer. */
let loads = 0

async function load(): Promise<void> {
  const id = ++loads
  set(answer, null)
  let next: AccountsAnswer
  try {
    next = await plugin.request('cswap.accounts')
  } catch (error) {
    next = { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
  if (id === loads) set(answer, next)
}

/** True while a toggle runs: every switch waits for it. */
const toggling = atom(false)
/** The last toggle's refusal or error, by account e-mail and organization, so the reload after it keeps it. */
const toggleError = atom<{ key: string; text: string } | null>(null)

function keyOf(account: Pick<Account, 'email' | 'organizationUuid'>): string {
  return `${account.email}:${account.organizationUuid}`
}

async function setOn(account: Account, on: boolean): Promise<void> {
  const { number, email, organizationUuid } = account
  set(toggling, true)
  set(toggleError, null)
  try {
    // A switch away and a cswap list may each take cswap's 30 s.
    const result = await plugin.request('cswap.setOn', { number, email, organizationUuid, on }, { timeoutMs: 120_000 })
    if (!result.ok) set(toggleError, { key: keyOf(account), text: result.error })
  } catch (error) {
    set(toggleError, { key: keyOf(account), text: error instanceof Error ? error.message : String(error) })
  } finally {
    set(toggling, false)
  }
  await load()
}

/** The Refresh button: a fresh list, without the last toggle's error. */
async function refresh(): Promise<void> {
  set(toggleError, null)
  await load()
}

/** The sign-in this panel started: `link` once `cswap login` printed it, `running` until it ends. */
type SignIn = { key: string; running: boolean; link: string | null; error: string | null }
const signIn = atom<SignIn | null>(null)

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Applies `next` only while the sign-in still is `sent`: an answer after its end or a newer start is stale. */
function settleSignIn(sent: SignIn, next: SignIn): void {
  update(signIn, (current) => (current === sent ? next : current))
}

async function signInAgain(account: Account): Promise<void> {
  const key = keyOf(account)
  const { number, email, organizationUuid } = account
  const sent: SignIn = { key, running: true, link: null, error: null }
  set(signIn, sent)
  try {
    // A cswap list and Claude Code's start come before the link.
    const result = await plugin.request('cswap.login', { number, email, organizationUuid }, { timeoutMs: 120_000 })
    settleSignIn(sent, result.ok ? { key, running: true, link: result.link, error: null } : { key, running: false, link: null, error: result.error })
  } catch (error) {
    settleSignIn(sent, { key, running: false, link: null, error: errorText(error) })
  }
}

/** Counts the codes sent, so only the answer to the last one shows. */
let codes = 0

async function sendCode(link: string, code: string): Promise<void> {
  const id = ++codes
  let error: string | null = null
  try {
    const result = await plugin.request('cswap.loginCode', { code: code.trim() })
    if (!result.ok) error = result.error
  } catch (failure) {
    error = errorText(failure)
  }
  // The link names the attempt: an ended one has none, a newer one another.
  update(signIn, (current) => (id === codes && current?.link === link ? { ...current, error } : current))
}

export function setup(ctx: PanelContext): void {
  // The worker keeps `cswap login` running until the sign-in ends, then tells the panel.
  ctx.subscriptions.push(
    plugin.on('cswap.loginEnded', (ended) => {
      // Only the card of the account that ended: another card may show its own refusal.
      update(signIn, (current) => {
        if (current?.key !== keyOf(ended)) return current
        return ended.ok ? null : { ...current, running: false, link: null, error: ended.error }
      })
      void load()
    })
  )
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
      {/* A long model name pushes the percentage to its own line instead of breaking it. */}
      <Row justify="between" align="center" gap="xs" wrap>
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
      {account.disabled ? <Badge>Off</Badge> : null}
    </Row>
  )
}

/** The link `cswap login` printed and the field for the code its page shows. */
function SignInSteps({ account, link }: { account: Account; link: string }) {
  return (
    <Stack gap="xs">
      <Text size="sm">
        {`Open this link in a browser window where ${account.name} can sign in, a private window if another account is signed in there, then enter the code the page shows.`}
      </Text>
      <Link href={link}>{link}</Link>
      <Input label="Code from the sign-in page" onSubmit={(code) => void sendCode(link, code)} />
    </Stack>
  )
}

function SignInAgain({ account }: { account: Account }) {
  const current = read(signIn)
  const mine = current?.key === keyOf(account) ? current : null
  return (
    <>
      <Row>
        <Button size="sm" icon="link" disabled={current?.running === true} onPress={() => void signInAgain(account)}>
          Sign in again
        </Button>
      </Row>
      {mine === null ? null : <SignInProgress account={account} mine={mine} />}
    </>
  )
}

function SignInProgress({ account, mine }: { account: Account; mine: SignIn }) {
  return (
    <>
      {mine.running && mine.link === null ? <Spinner label="Starting cswap login" /> : null}
      {mine.link === null ? null : <SignInSteps account={account} link={mine.link} />}
      {mine.error === null ? null : (
        <Text tone="danger" size="sm">
          {mine.error}
        </Text>
      )}
    </>
  )
}

function LoginNotice({ account }: { account: Account }) {
  if (account.loginExpired) {
    return (
      <Callout tone="danger" icon="warning" title="Login expired">
        <SignInAgain account={account} />
        <Text size="sm">
          Or run <Code>{`cswap login ${account.number}`}</Code> in a terminal.
        </Text>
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

/** An account that is off takes no part in switching, rotation or usage: cswap's disabled flag. */
function OnSwitch({ account }: { account: Account }) {
  const error = read(toggleError)
  return (
    <>
      <Switch label={`#${account.number} on`} checked={!account.disabled} disabled={read(toggling)} onChange={(on) => void setOn(account, on)} />
      {error?.key === keyOf(account) ? (
        <Text tone="danger" size="sm">
          {error.text}
        </Text>
      ) : null}
    </>
  )
}

function AccountCard({ account, lines }: { account: Account; lines: SwitchLines }) {
  // An account that is off shows no gauges, its usage counting nowhere, unless it is still the active one.
  const windows = account.disabled && !account.active ? [] : windowsOf(account)
  return (
    <Box border={borderOf(account, lines, windows)} radius="lg" padding="sm" gap="sm" background={account.disabled ? 'muted' : 'card'}>
      <AccountHeader account={account} />
      <OnSwitch account={account} />
      <LoginNotice account={account} />
      {/* As many gauges per row as fit at 8rem each: three fixed columns overlap in a narrow panel. */}
      <Grid minItemWidth="sm" gap="sm">
        {windows.map((window) => (
          <Gauge key={window.id} window={window} lines={lines} />
        ))}
      </Grid>
      <RunOutNotes windows={windows} />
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
  return current.accounts.map((account) => <AccountCard key={String(account.number)} account={account} lines={linesOf(account.threshold, current.config)} />)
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
        <IconButton icon="refresh" label="Refresh usage" variant="ghost" disabled={read(toggling)} onPress={refresh} />
      </Row>
      <Body current={current} />
      <Text muted size="sm">
        Switch between accounts with cswap in a terminal.
      </Text>
    </Stack>
  )
}
