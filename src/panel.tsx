// Shows the accounts `cswap list --json` reports, one card each with a gauge per usage window, a
// switch that turns the account on or off, a Use account button that makes it the active one, a
// sign-in button where cswap needs a new sign-in, and a remove button with its confirm;
// its Limits tab sets cswap's global switch lines, the model groups it also switches on, and each account's
// own line; its Add tab adds an account by a new sign-in, as the signed-in account, or by an API key or setup-token. The worker's polls keep it current while it is open.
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
  Select,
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
import {
  accountKey,
  isLimit,
  MODEL_CHOICES,
  signInTargetKey,
  type AccountRef,
  type AccountsAnswer,
  type ChangeAnswer,
  type ModelChoice,
  type RefreshedEvent,
  type SignInTarget
} from './protocol'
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

// The worker runs cswap list and cswap config for it, each up to cswap's 30 s.
const LIST_TIMEOUT = { timeoutMs: 90_000 }

async function load(): Promise<void> {
  const id = ++loads
  const postedBefore = posted
  let next: AccountsAnswer
  try {
    next = await plugin.request('cswap.accounts', undefined, LIST_TIMEOUT)
  } catch (error) {
    next = { ok: false, error: errorText(error) }
  }
  if (id === loads && (next.ok || posted === postedBefore)) show(next)
}

function showPosted(next: AccountsAnswer): void {
  posted++
  show(next)
}

type RefreshWaiter = { target: number; resolve: (active: boolean) => void }
/** Counts panel runs, so async work from a closed panel never updates a later one. */
let mountId = 0
/** Highest refresh number the worker posted, and highest that also posted `cswap.accounts`. */
let refreshed = 0
let listedRefresh = 0
let refreshWaiters: RefreshWaiter[] = []

function resetRefreshes(): void {
  const pending = refreshWaiters
  refreshWaiters = []
  refreshed = 0
  listedRefresh = 0
  for (const waiter of pending) waiter.resolve(false)
}

function noteRefreshed(event: RefreshedEvent): void {
  if (event.refresh > refreshed) refreshed = event.refresh
  if (event.listed && event.refresh > listedRefresh) listedRefresh = event.refresh
  const ready: RefreshWaiter[] = []
  const remaining: RefreshWaiter[] = []
  for (const waiter of refreshWaiters) {
    if (refreshed >= waiter.target) ready.push(waiter)
    else remaining.push(waiter)
  }
  refreshWaiters = remaining
  for (const waiter of ready) waiter.resolve(true)
}

function waitForRefresh(target: number): Promise<boolean> {
  if (refreshed >= target) return Promise.resolve(true)
  return new Promise((resolve) => {
    refreshWaiters.push({ target, resolve })
  })
}

/** Waits for the worker's refresh `target`; loads once if that refresh read no list. False when the panel closed first. */
async function followRefresh(target: number, run: number): Promise<boolean> {
  if (target <= 0) return run === mountId
  if (!(await waitForRefresh(target)) || run !== mountId) return false
  if (listedRefresh < target) await load()
  return run === mountId
}

/** Follows the worker's refresh after a change, or loads directly when the request failed before answering. */
async function syncAfterChange(target: number | null, run: number): Promise<boolean> {
  if (target === null) {
    await load()
    return run === mountId
  }
  return followRefresh(target, run)
}

/** True while a toggle or a switch to another account runs: every switch and Use account button waits for it. */
const changing = atom(false)
/** The last change's refusal or error, by the account (accountKey) or limit (limitId) it is about, so the reload after it keeps it. */
const changeError = atom<{ key: string; text: string } | null>(null)

/**
 * Runs one change in cswap, whose error shows under `key`, then waits for the worker's refresh after it; true
 * when cswap took it. The controls wait for the refresh, so none acts on the list from before the change.
 */
async function change(key: string, request: () => Promise<ChangeAnswer>): Promise<boolean> {
  const run = mountId
  set(changing, true)
  set(changeError, null)
  let error: string | null = null
  let target: number | null = null
  try {
    const result = await request()
    if (!result.ok) error = result.error
    target = result.refresh
  } catch (failure) {
    error = errorText(failure)
  }
  if (run !== mountId) return false
  if (error !== null) set(changeError, { key, text: error })
  if (!(await syncAfterChange(target, run))) return false
  set(changing, false)
  return error === null
}

function refOf({ number, email, organizationUuid }: Account): AccountRef {
  return { number, email, organizationUuid }
}

// A switch away and a cswap list may each take cswap's 30 s.
const CHANGE_TIMEOUT = { timeoutMs: 120_000 }

async function setOn(account: Account, on: boolean): Promise<void> {
  await change(accountKey(account), () => plugin.request('cswap.setOn', { ...refOf(account), on }, CHANGE_TIMEOUT))
}

async function use(account: Account): Promise<void> {
  await change(accountKey(account), () => plugin.request('cswap.use', refOf(account), CHANGE_TIMEOUT))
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

/** Starts the sign-in of `target`: an account that needs a new sign-in, or null for a new account. */
async function startSignIn(target: SignInTarget): Promise<void> {
  const key = signInTargetKey(target)
  const sent: SignIn = { key, running: true, link: null, error: null }
  set(signIn, sent)
  set(typedCode, '')
  try {
    // A cswap list and Claude Code's start come before the link.
    const result = await plugin.request('cswap.login', target, { timeoutMs: 120_000 })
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

/** Cancel: the sign-in goes from view at once; the worker stops `cswap login`, whose end it then posts. */
async function cancelSignIn(target: SignInTarget): Promise<void> {
  const key = signInTargetKey(target)
  update(signIn, (current) => (current?.key === key ? null : current))
  let error: string | null = null
  try {
    const result = await plugin.request('cswap.loginCancel', target)
    if (!result.ok) error = result.error
  } catch (failure) {
    error = errorText(failure)
  }
  // Only onto a card that shows no newer sign-in.
  if (error !== null) update(signIn, (current) => current ?? { key, running: false, link: null, error })
}

export function setup(ctx: PanelContext): void {
  const run = ++mountId
  resetRefreshes()
  // The worker keeps `cswap login` running until the sign-in ends, then tells the panel.
  ctx.subscriptions.push(
    // Each status poll's list, so an open panel follows cswap without a refresh.
    plugin.on('cswap.accounts', showPosted),
    plugin.on('cswap.refreshed', noteRefreshed),
    plugin.on('cswap.loginEnded', (ended) => {
      // Only the sign-in that ended: another card may show its own refusal.
      update(signIn, (current) => {
        if (current?.key !== ended.key) return current
        return ended.ok ? null : { ...current, running: false, link: null, error: ended.error }
      })
      if (ended.ok && ended.key === signInTargetKey(null)) set(added, ended.key)
      void followRefresh(ended.refresh, run)
    }),
    {
      dispose: () => {
        // The key stays no longer than its panel.
        set(typedToken, '')
        if (run === mountId) {
          mountId++
          resetRefreshes()
        }
      }
    }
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

function CancelSignIn({ target }: { target: SignInTarget }) {
  return (
    <Button size="sm" variant="ghost" icon="close" onPress={() => void cancelSignIn(target)}>
      Cancel sign-in
    </Button>
  )
}

/** The link `cswap login` printed and the field for the code its page shows, sent by Enter or Submit code; `who` signs in. */
function SignInSteps({ target, who, link }: { target: SignInTarget; who: string; link: string }) {
  const typed = read(typedCode)
  return (
    <Stack gap="xs">
      <Text size="sm">
        {`Open this link in a browser window where ${who} can sign in, a private window if another account is signed in there, then enter the code the page shows.`}
      </Text>
      <Link href={link}>{link}</Link>
      <Input label="Code from the sign-in page" value={typed} onChange={(value) => set(typedCode, value)} onSubmit={(value) => void sendCode(link, value)} />
      <Row gap="sm">
        <Button size="sm" variant="solid" icon="check" disabled={typed.trim() === ''} onPress={() => void sendCode(link, typed)}>
          Submit code
        </Button>
        <CancelSignIn target={target} />
      </Row>
    </Stack>
  )
}

/** A sign-in button and the sign-in it started; `target` null signs in a new account. */
function SignInButton({ target, who, label }: { target: SignInTarget; who: string; label: string }) {
  const current = read(signIn)
  const mine = current?.key === signInTargetKey(target) ? current : null
  return (
    <>
      <Row>
        <Button size="sm" icon="link" disabled={current?.running === true} onPress={() => void startSignIn(target)}>
          {label}
        </Button>
      </Row>
      {mine === null ? null : <SignInProgress target={target} who={who} mine={mine} />}
    </>
  )
}

function SignInProgress({ target, who, mine }: { target: SignInTarget; who: string; mine: SignIn }) {
  return (
    <>
      {mine.running && mine.link === null ? (
        <Row gap="sm" align="center">
          <Spinner label="Starting cswap login" />
          <CancelSignIn target={target} />
        </Row>
      ) : null}
      {mine.link === null ? null : <SignInSteps target={target} who={who} link={mine.link} />}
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
        <SignInButton target={refOf(account)} who={account.name} label="Sign in again" />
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
        <Row gap="xs" align="center">
          {usable ? (
            <Button size="sm" icon="play" disabled={busy} onPress={() => void use(account)}>
              Use account
            </Button>
          ) : null}
          {account.active ? null : <IconButton icon="delete" label={`Remove #${account.number}`} variant="ghost" size="sm" disabled={busy} onPress={() => set(removing, accountKey(account))} />}
        </Row>
      </Row>
      {error?.key === accountKey(account) ? (
        <Text tone="danger" size="sm">
          {error.text}
        </Text>
      ) : null}
      <RemoveConfirm account={account} />
    </>
  )
}

/** The account whose remove button was pressed, by accountKey, until its confirm closes. */
const removing = atom<string | null>(null)

/** Removes the account once its confirm was pressed; the confirm closes when cswap answered. */
async function removeAccount(account: Account): Promise<void> {
  await change(accountKey(account), () => plugin.request('cswap.remove', refOf(account), CHANGE_TIMEOUT))
  update(removing, (current) => (current === accountKey(account) ? null : current))
}

/** Remove's confirm, which stands in for cswap's own y/N: `cswap remove N --yes` runs only after it. */
function RemoveConfirm({ account }: { account: Account }) {
  const busy = read(changing)
  if (read(removing) !== accountKey(account)) return null
  return (
    <Callout tone="danger" icon="warning" title={`Remove #${account.number} ${account.name}?`}>
      <Text size="sm">{"cswap deletes the account's stored login and its settings. This cannot be undone."}</Text>
      <Row gap="sm">
        <Button size="sm" variant="solid" tone="danger" icon="delete" disabled={busy} onPress={() => void removeAccount(account)}>
          Remove
        </Button>
        <Button size="sm" variant="ghost" icon="close" disabled={busy} onPress={() => set(removing, null)}>
          Cancel
        </Button>
      </Row>
    </Callout>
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
  return current.accounts.map((account) => <AccountCard key={accountKey(account)} account={account} lines={linesOf(account.threshold, current.config)} />)
}

/** The change ids of the Add tab's buttons, under which their errors show. */
const ADD_SIGNED_IN = 'add:signed-in'
const ADD_TOKEN = 'add:token'

/** What was typed into the key field: memory only, emptied once cswap took it and when the panel closes. */
const typedToken = atom('')
/** The Add tab's last add that cswap took, by its change id. */
const added = atom<string | null>(null)

async function add(id: string, request: () => Promise<ChangeAnswer>): Promise<boolean> {
  set(added, null)
  const ok = await change(id, request)
  if (ok) set(added, id)
  return ok
}

async function addToken(token: string): Promise<void> {
  // Emptied as soon as cswap took the key, before the refresh that follows.
  const taken = (reply: ChangeAnswer): ChangeAnswer => {
    if (reply.ok) update(typedToken, (now) => (now === token ? '' : now))
    return reply
  }
  await add(ADD_TOKEN, async () => taken(await plugin.request('cswap.addToken', { token: token.trim() }, CHANGE_TIMEOUT)))
}

/** The result of the Add tab's last add, last on the tab so nothing moves when it shows. */
function AddResult() {
  const error = read(changeError)
  const done = read(added)
  if (error?.key === ADD_SIGNED_IN || error?.key === ADD_TOKEN) {
    return (
      <Text tone="danger" size="sm">
        {error.text}
      </Text>
    )
  }
  return (
    <Text muted size="sm">
      {done === null ? 'An added account shows on the Accounts tab.' : 'cswap added the account: it shows on the Accounts tab.'}
    </Text>
  )
}

/** The three ways cswap adds an account; the sign-in, whose steps grow as they come, comes last. */
function AddAccount() {
  const running = read(signIn)
  // While a new sign-in runs, an add would look like the account it stored.
  const busy = read(changing) || (running?.key === signInTargetKey(null) && running.running)
  const token = read(typedToken)
  const submit = (): void => {
    if (!busy && token.trim() !== '') void addToken(token)
  }
  return (
    <Stack gap="md">
      <Card title="Signed-in account" description="Adds the account Claude Code is signed in as now (cswap add).">
        <Row>
          <Button size="sm" icon="add" disabled={busy} onPress={() => void add(ADD_SIGNED_IN, () => plugin.request('cswap.add', undefined, CHANGE_TIMEOUT))}>
            Add signed-in account
          </Button>
        </Row>
      </Card>
      <Card title="API key or setup-token" description="A Console API key (sk-ant-api...) or a token from claude setup-token. The plugin hands it to cswap add-token on its input and keeps no copy.">
        <Row gap="sm" align="center">
          <Box grow minWidth={0}>
            <Input label="API key or setup-token" labelHidden type="password" value={token} placeholder="sk-ant-..." onChange={(value) => set(typedToken, value)} onSubmit={submit} />
          </Box>
          <Button size="sm" variant="solid" icon="add" disabled={busy || token.trim() === ''} onPress={submit}>
            Add key
          </Button>
        </Row>
      </Card>
      <Card title="New sign-in" description="Signs in to another account in a browser and adds it (cswap login); the active account stays.">
        <Stack gap="sm">
          <SignInButton target={null} who="the account to add" label="Sign in to a new account" />
        </Stack>
      </Card>
      <AddResult />
    </Stack>
  )
}

/** The tab on show, `accounts`, `limits` or `add`; the panel reopens on it. */
const view = atom('view', 'accounts', { persist: 'plugin' })

/** What was typed into each limit field, by limitId, until cswap takes it. */
const typedLimits = atom<Record<string, string>>({})
/** The account whose own limit the Limits tab edits, by accountKey; null for the active one. */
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
async function saveLimit(id: string, draft: string | undefined, request: () => Promise<ChangeAnswer>): Promise<void> {
  if (await change(id, request)) update(typedLimits, ({ [id]: now, ...rest }) => (now === undefined || now === draft ? rest : { ...rest, [id]: now }))
}

type LimitFieldProps = { id: string; label: string; description: string; current: number | null; placeholder: string; save: (pct: number) => Promise<ChangeAnswer> }

/** A limit field with its Save button; `current`: cswap's value, null when unset, which shows `placeholder`. */
function LimitField({ id, label, description, current, placeholder, save }: LimitFieldProps) {
  const typed = read(typedLimits)[id]
  const error = read(changeError)
  const text = typed ?? (current === null ? '' : String(current))
  const pct = limitOf(text)
  const invalid = typed !== undefined && pct === null
  let message = error?.key === id ? error.text : null
  if (invalid) message = 'Enter a percent from 0 to 100, with at most one decimal'
  const busy = read(changing)
  const submit = (): void => {
    if (!busy && pct !== null && pct !== current) void saveLimit(id, typed, () => save(pct))
  }
  return (
    <Field label={label} description={description} {...(message === null ? {} : { error: message })}>
      <Row gap="sm" align="center">
        <Box grow minWidth={0}>
          <Input label={label} labelHidden value={text} invalid={invalid} placeholder={placeholder} onChange={(value) => update(typedLimits, (all) => ({ ...all, [id]: value }))} onSubmit={submit} />
        </Box>
        <Button size="sm" variant="solid" icon="check" disabled={busy || pct === null || pct === current} onPress={submit}>
          Save
        </Button>
      </Row>
    </Field>
  )
}

/** Saves a global line in cswap; null unsets the weekly one. */
function setLimit(key: LimitKey): (pct: number | null) => Promise<ChangeAnswer> {
  return (pct) => plugin.request('cswap.setLimit', { key, pct }, CHANGE_TIMEOUT)
}

/** The global weekly line, with Same as 5-hour to unset it and a warning while it is set. */
function WeeklyLimit({ config }: { config: AutoSwitchConfig }) {
  const id = limitId('weeklyThreshold')
  const draft = read(typedLimits)[id]
  const weeklySet = config.weeklyThreshold !== null
  const description = weeklySet
    ? 'The weekly and model windows of every account. cswap takes 50 to 99.9.'
    : "Same as 5-hour: each account's weekly and model windows use its 5-hour limit, its own included. Setting one stops account limits from covering them. cswap takes 50 to 99.9."
  return (
    <Stack gap="xs">
      <LimitField id={id} label="Weekly limit (%)" description={description} current={config.weeklyThreshold} placeholder={`Same as 5-hour (${linesOf(null, config).fiveHour}%)`} save={setLimit('weeklyThreshold')} />
      {weeklySet ? (
        <>
          <Callout tone="warning" icon="warning" title="Account limits cover 5 hours only">
            While a global weekly limit is set, an account's own limit no longer covers its weekly and model windows: they use this limit.
          </Callout>
          <Row>
            <Button size="sm" variant="ghost" icon="refresh" disabled={read(changing)} onPress={() => void saveLimit(id, draft, () => setLimit('weeklyThreshold')(null))}>
              Same as 5-hour
            </Button>
          </Row>
        </>
      ) : null}
    </Stack>
  )
}

const MODEL_LABELS: Record<ModelChoice | 'none', string> = { none: 'None', Fable: 'Fable', Opus: 'Opus', 'Fable,Opus': 'Fable and Opus', all: 'All models' }

/** The choice that matches `autoswitch.model` as cswap reads it (lowercased, any order); null when none does. */
function modelChoiceOf(models: readonly string[]): ModelChoice | 'none' | null {
  if (models.length === 0) return 'none'
  const same = (names: readonly string[]): boolean => names.length === models.length && names.every((name) => models.includes(name))
  return MODEL_CHOICES.find((choice) => same(choice.toLowerCase().split(','))) ?? null
}

/** `autoswitch.model`: the model groups whose weekly window also moves cswap, at the weekly line. */
function ModelLimit({ config }: { config: AutoSwitchConfig }) {
  const id = limitId('model')
  const error = read(changeError)
  const chosen = modelChoiceOf(config.models)
  const save = (value: string): void => {
    const models = MODEL_CHOICES.find((choice) => choice === value) ?? null
    void change(id, () => plugin.request('cswap.setModels', { models }, CHANGE_TIMEOUT))
  }
  return (
    <Field label="Also switch on model limits" description="Model groups whose weekly window also makes cswap switch away, at the weekly limit." {...(error?.key === id ? { error: error.text } : {})}>
      <Select
        label="Also switch on model limits"
        labelHidden
        options={(['none', ...MODEL_CHOICES] as const).map((value) => ({ value, label: MODEL_LABELS[value] }))}
        value={chosen ?? ''}
        placeholder={`Other: ${config.models.join(', ')}`}
        disabled={read(changing)}
        onChange={save}
      />
    </Field>
  )
}

function GlobalLimits({ current }: { current: AccountsAnswer & { ok: true } }) {
  const { config } = current
  if (config === null) return <Callout tone="warning" title="cswap's settings could not be read" />
  return (
    <Card title="Global limits" description="cswap switches away from the active account once a window reaches its limit.">
      <Stack gap="sm">
        <LimitField id={limitId('threshold')} label="5-hour limit (%)" description="Every account without its own limit. cswap takes 40 to 99.9." current={config.threshold} placeholder="Not set" save={setLimit('threshold')} />
        <WeeklyLimit config={config} />
        <ModelLimit config={config} />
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
  const account = current.accounts.find((candidate) => accountKey(candidate) === chosen) ?? current.accounts.find((candidate) => candidate.active) ?? current.accounts[0]
  const rows = current.accounts.map((each) => {
    const lines = linesOf(each.threshold, current.config)
    const cells = { account: `#${each.number} ${each.name}`, fiveHour: usageOf(each.fiveHour.pct, lines.fiveHour), week: usageOf(each.sevenDay.pct, lines.weekly), limit: each.threshold === null ? 'Global' : 'Own' }
    return { key: accountKey(each), cells }
  })
  return (
    <Card title="Account limits" description="Usage and limit per window. Select an account to give it its own limit.">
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
          selected={account === undefined ? [] : [accountKey(account)]}
          emptyText="cswap manages no Claude accounts yet."
          onSelectionChange={({ keys }) => set(limitAccount, keys[0] ?? null)}
        />
        {account === undefined ? null : <AccountLimit account={account} config={current.config} />}
      </Stack>
    </Card>
  )
}

/** The windows an account's own limit covers: cswap's per-account threshold covers the weekly and model windows only while no global weekly line is set. */
function coverage(config: AutoSwitchConfig | null): string {
  if (config === null) return "cswap's settings could not be read, so which windows it covers is unknown."
  if (config.weeklyThreshold !== null) return 'Covers its 5-hour window only: its weekly and model windows use the global weekly limit.'
  return config.models.length === 0 ? 'Covers its 5-hour and weekly windows.' : 'Covers its 5-hour, weekly and model windows.'
}

/** The selected account's own limit and its reset to the global one. */
function AccountLimit({ account, config }: { account: Account; config: AutoSwitchConfig | null }) {
  const id = limitId(accountKey(account))
  const save = (pct: number | null) => plugin.request('cswap.setAccountLimit', { ...refOf(account), pct }, CHANGE_TIMEOUT)
  const draft = read(typedLimits)[id]
  return (
    <Stack gap="xs">
      <LimitField id={id} label={`Own 5-hour limit of #${account.number} (%)`} description={`${coverage(config)} Use global limit removes it. cswap takes 40 to 99.9.`} current={account.threshold} placeholder={`Global (${linesOf(null, config).fiveHour}%)`} save={save} />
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
        <Tab value="add" label="Add" icon="add">
          <AddAccount />
        </Tab>
      </Tabs>
    </Stack>
  )
}
