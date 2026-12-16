// Shows the accounts `cswap list --json` reports, one card each with a gauge per usage window, a
// switch that turns the account on or off, a Use account button that makes it the active one, and a
// sign-in button where cswap needs a new sign-in; its Limits tab sets cswap's global switch lines and
// each account's own. The worker's polls keep it current while it is open.
// Orca compiles the JSX when the panel loads.
import {
  atom,
  Badge,
  Box,
  Button,
  Callout,
  Card,
  Code,
  EmptyState,
  env,
  Field,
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
  Tab,
  Table,
  Tabs,
  Text,
  update,
  type IconName,
  type PanelContext,
  type Tone
} from 'orca'
import type { Account, AutoSwitchConfig, LimitKey } from './cswap-json'
import { isLimit, type AccountRef, type AccountsAnswer, type Outcome } from './protocol'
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

/** The worker's last answer; null until the first one. A refresh keeps it on show until the next answer. */
const answer = atom<AccountsAnswer | null>(null)
/** Counts the loads, so an older one that answers late does not replace a newer answer. */
let loads = 0
/** Counts the lists the worker posted, so a load that fails after one arrived leaves that list on show. */
let posted = 0

/** Shows `next` unless the list on show was read later, as when a poll's list arrived during a load. */
function show(next: AccountsAnswer): void {
  update(answer, (current) => (current?.ok === true && next.ok && next.fetchedAt < current.fetchedAt ? current : next))
}

async function load(): Promise<void> {
  const id = ++loads
  const postedBefore = posted
  let next: AccountsAnswer
  try {
    next = await plugin.request('cswap.accounts')
  } catch (error) {
    next = { ok: false, error: errorText(error) }
  }
  if (id === loads && (next.ok || posted === postedBefore)) show(next)
}

function showPosted(next: AccountsAnswer): void {
  posted++
  show(next)
}

/** True while a toggle or a switch to another account runs: every switch and Use account button waits for it. */
const changing = atom(false)
/** The last change's refusal or error, by the account (keyOf) or limit (limitId) it is about, so the reload after it keeps it. */
const changeError = atom<{ key: string; text: string } | null>(null)

function keyOf(account: Pick<Account, 'email' | 'organizationUuid'>): string {
  return `${account.email}:${account.organizationUuid}`
}

/** Runs one change in cswap, whose error shows under `key`, then reloads the list; true when cswap took it. */
async function change(key: string, request: () => Promise<Outcome>): Promise<boolean> {
  set(changing, true)
  set(changeError, null)
  let error: string | null = null
  try {
    const result = await request()
    if (!result.ok) error = result.error
  } catch (failure) {
    error = errorText(failure)
  } finally {
    set(changing, false)
  }
  if (error !== null) set(changeError, { key, text: error })
  await load()
  return error === null
}

function refOf({ number, email, organizationUuid }: Account): AccountRef {
  return { number, email, organizationUuid }
}

// A switch away and a cswap list may each take cswap's 30 s.
const CHANGE_TIMEOUT = { timeoutMs: 120_000 }

async function setOn(account: Account, on: boolean): Promise<void> {
  await change(keyOf(account), () => plugin.request('cswap.setOn', { ...refOf(account), on }, CHANGE_TIMEOUT))
}

async function use(account: Account): Promise<void> {
  await change(keyOf(account), () => plugin.request('cswap.use', refOf(account), CHANGE_TIMEOUT))
}

/** The Refresh button: a fresh list, without the last change's error. */
async function refresh(): Promise<void> {
  set(changeError, null)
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

/** What the person typed into the code field of the running sign-in. */
const typedCode = atom('')

async function signInAgain(account: Account): Promise<void> {
  const key = keyOf(account)
  const sent: SignIn = { key, running: true, link: null, error: null }
  set(signIn, sent)
  set(typedCode, '')
  try {
    // A cswap list and Claude Code's start come before the link.
    const result = await plugin.request('cswap.login', refOf(account), { timeoutMs: 120_000 })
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

/** The card's Cancel: the card shows no sign-in at once; the worker stops `cswap login`, whose end it then posts. */
async function cancelSignIn(account: Account): Promise<void> {
  const key = keyOf(account)
  update(signIn, (current) => (current?.key === key ? null : current))
  let error: string | null = null
  try {
    const result = await plugin.request('cswap.loginCancel', refOf(account))
    if (!result.ok) error = result.error
  } catch (failure) {
    error = errorText(failure)
  }
  // Only onto a card that shows no newer sign-in.
  if (error !== null) update(signIn, (current) => current ?? { key, running: false, link: null, error })
}

export function setup(ctx: PanelContext): void {
  // The worker keeps `cswap login` running until the sign-in ends, then tells the panel.
  ctx.subscriptions.push(
    // Each status poll's list, so an open panel follows cswap without a refresh.
    plugin.on('cswap.accounts', showPosted),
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

function CancelSignIn({ account }: { account: Account }) {
  return (
    <Button size="sm" variant="ghost" icon="close" onPress={() => void cancelSignIn(account)}>
      Cancel sign-in
    </Button>
  )
}

/** The link `cswap login` printed and the field for the code its page shows, sent by Enter or Submit code. */
function SignInSteps({ account, link }: { account: Account; link: string }) {
  const typed = read(typedCode)
  return (
    <Stack gap="xs">
      <Text size="sm">
        {`Open this link in a browser window where ${account.name} can sign in, a private window if another account is signed in there, then enter the code the page shows.`}
      </Text>
      <Link href={link}>{link}</Link>
      <Input label="Code from the sign-in page" value={typed} onChange={(value) => set(typedCode, value)} onSubmit={(value) => void sendCode(link, value)} />
      <Row gap="sm">
        <Button size="sm" variant="solid" icon="check" disabled={typed.trim() === ''} onPress={() => void sendCode(link, typed)}>
          Submit code
        </Button>
        <CancelSignIn account={account} />
      </Row>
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
      {mine.running && mine.link === null ? (
        <Row gap="sm" align="center">
          <Spinner label="Starting cswap login" />
          <CancelSignIn account={account} />
        </Row>
      ) : null}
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

/**
 * The switch that turns the account on or off, where an account that is off takes no part in switching, rotation
 * or usage (cswap's disabled flag), and Use account on an account cswap can switch to now.
 */
function CardActions({ account }: { account: Account }) {
  const error = read(changeError)
  const busy = read(changing)
  const usable = !account.active && !account.disabled && !account.loginExpired
  return (
    <>
      <Row justify="between" align="center" gap="sm" wrap>
        <Switch label={`#${account.number} on`} checked={!account.disabled} disabled={busy} onChange={(on) => void setOn(account, on)} />
        {usable ? (
          <Button size="sm" icon="play" disabled={busy} onPress={() => void use(account)}>
            Use account
          </Button>
        ) : null}
      </Row>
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
      <CardActions account={account} />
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

/** The tab on show, `accounts` or `limits`; the panel reopens on it. */
const view = atom('view', 'accounts', { persist: 'plugin' })

/** What was typed into each limit field, by limitId, until cswap takes it. */
const typedLimits = atom<Record<string, string>>({})
/** The account whose own limit the Limits tab edits, by keyOf; null for the active one. */
const limitAccount = atom<string | null>(null)

/** The field of a global line, or of an account's own. */
function limitId(of: string): string {
  return `limit:${of}`
}

/** The typed text as a limit, or null when it is none. */
function limitOf(text: string): number | null {
  const pct = text.trim() === '' ? Number.NaN : Number(text)
  return isLimit(pct) ? pct : null
}

/** `draft`: the field's text when sent; a text typed during the save stays. */
async function saveLimit(id: string, draft: string | undefined, request: () => Promise<Outcome>): Promise<void> {
  if (await change(id, request)) update(typedLimits, ({ [id]: now, ...rest }) => (now === undefined || now === draft ? rest : { ...rest, [id]: now }))
}

/** A limit field with its Save button; `current`: cswap's value, null when unset. */
function LimitField({ id, label, description, current, save }: { id: string; label: string; description: string; current: number | null; save: (pct: number) => Promise<Outcome> }) {
  const typed = read(typedLimits)[id]
  const error = read(changeError)
  const text = typed ?? (current === null ? '' : String(current))
  const pct = limitOf(text)
  const invalid = typed !== undefined && pct === null
  let message = error?.key === id ? error.text : null
  if (invalid) message = 'Enter a percent from 0 to 100'
  const busy = read(changing)
  const submit = (): void => {
    if (!busy && pct !== null && pct !== current) void saveLimit(id, typed, () => save(pct))
  }
  return (
    <Field label={label} description={description} {...(message === null ? {} : { error: message })}>
      <Row gap="sm" align="center">
        <Box grow minWidth={0}>
          <Input label={label} labelHidden value={text} invalid={invalid} placeholder="Not set" onChange={(value) => update(typedLimits, (all) => ({ ...all, [id]: value }))} onSubmit={submit} />
        </Box>
        <Button size="sm" variant="solid" icon="check" disabled={busy || pct === null || pct === current} onPress={submit}>
          Save
        </Button>
      </Row>
    </Field>
  )
}

/** Saves a global line in cswap. */
function setLimit(key: LimitKey): (pct: number) => Promise<Outcome> {
  return (pct) => plugin.request('cswap.setLimit', { key, pct }, CHANGE_TIMEOUT)
}

function GlobalLimits({ current }: { current: AccountsAnswer & { ok: true } }) {
  const { config } = current
  if (config === null) return <Callout tone="warning" title="cswap's settings could not be read" />
  return (
    <Card title="Global limits" description="cswap switches away from the active account once a window reaches its limit.">
      <Stack gap="sm">
        <LimitField id={limitId('threshold')} label="5-hour limit (%)" description="Every account without its own limit. cswap takes 40 to 99.9." current={config.threshold} save={setLimit('threshold')} />
        <LimitField
          id={limitId('weeklyThreshold')}
          label="Weekly limit (%)"
          description="The weekly and model windows of every account; unset, they follow the 5-hour limit. cswap takes 50 to 99.9."
          current={config.weeklyThreshold}
          save={setLimit('weeklyThreshold')}
        />
      </Stack>
    </Card>
  )
}

/** `3/80%`: a window's usage beside its line. */
function usageOf(pct: number | null, line: number): string {
  return `${pct === null ? '-' : Math.round(pct)}/${line}%`
}

function AccountLimits({ current }: { current: AccountsAnswer & { ok: true } }) {
  const chosen = read(limitAccount)
  const account = current.accounts.find((candidate) => keyOf(candidate) === chosen) ?? current.accounts.find((candidate) => candidate.active) ?? current.accounts[0]
  const rows = current.accounts.map((each) => {
    const lines = linesOf(each.threshold, current.config)
    const cells = { account: `#${each.number} ${each.name}`, fiveHour: usageOf(each.fiveHour.pct, lines.fiveHour), week: usageOf(each.sevenDay.pct, lines.weekly), limit: each.threshold === null ? 'Global' : 'Own' }
    return { key: keyOf(each), cells }
  })
  return (
    <Card title="Account limits" description="Usage and limit per window. An account's own limit replaces the global 5-hour limit for it alone. Select an account to change it.">
      <Stack gap="sm">
        <Table
          label="Account limits"
          columns={[
            { key: 'account', label: 'Account', minWidth: 'xs' },
            { key: 'fiveHour', label: '5h', width: 'xs' },
            { key: 'week', label: 'Week', width: 'xs' },
            { key: 'limit', label: 'Limit', width: 'xs' }
          ]}
          rows={rows}
          selectionMode="single"
          selected={account === undefined ? [] : [keyOf(account)]}
          emptyText="cswap manages no Claude accounts yet."
          onSelectionChange={({ keys }) => set(limitAccount, keys[0] ?? null)}
        />
        {account === undefined ? null : <AccountLimit account={account} config={current.config} />}
      </Stack>
    </Card>
  )
}

/** The selected account's own limit and its reset to the global one. */
/** What an account's own limit covers besides 5 hours: cswap's per-account threshold covers the weekly windows only while no global weekly line is set. */
function coverage(config: AutoSwitchConfig | null): string {
  if (config === null) return "cswap's settings could not be read, so whether its weekly windows follow it is unknown."
  return config.weeklyThreshold === null ? 'Its weekly windows follow it too.' : 'Its weekly limit stays the global one.'
}

function AccountLimit({ account, config }: { account: Account; config: AutoSwitchConfig | null }) {
  const id = limitId(keyOf(account))
  const save = (pct: number | null) => plugin.request('cswap.setAccountLimit', { ...refOf(account), pct }, CHANGE_TIMEOUT)
  const draft = read(typedLimits)[id]
  return (
    <Stack gap="xs">
      <LimitField id={id} label={`Own 5-hour limit of #${account.number} (%)`} description={`${coverage(config)} Use global limit removes it. cswap takes 40 to 99.9.`} current={account.threshold} save={save} />
      <Row>
        <Button size="sm" variant="ghost" icon="refresh" disabled={read(changing) || account.threshold === null} onPress={() => void saveLimit(id, draft, () => save(null))}>
          Use global limit
        </Button>
      </Row>
    </Stack>
  )
}

function Limits({ current }: { current: AccountsAnswer | null }) {
  if (current === null || !current.ok) return <Body current={current} />
  return (
    <Stack gap="md">
      <GlobalLimits current={current} />
      <AccountLimits current={current} />
    </Stack>
  )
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
        <IconButton icon="refresh" label="Refresh usage" variant="ghost" disabled={read(changing)} onPress={refresh} />
      </Row>
      <Tabs label="cswap views" value={read(view)} onChange={(tab) => set(view, tab)}>
        <Tab value="accounts" label="Accounts" icon="gauge">
          <Body current={current} />
        </Tab>
        <Tab value="limits" label="Limits" icon="flag">
          <Limits current={current} />
        </Tab>
      </Tabs>
    </Stack>
  )
}
