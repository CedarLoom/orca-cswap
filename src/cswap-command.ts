// The only commands the plugin runs, without a shell: the queries `cswap status --json`, `cswap list --json`
// and `cswap config list --json`, for the panel's on/off toggle `cswap switch --json` (a rotation, which
// skips accounts that are off), `cswap enable N` and `cswap disable N`, for its Use account button
// `cswap switch N --json`, for its limits `cswap config set autoswitch.threshold|weeklyThreshold PCT`,
// `cswap config set autoswitch.model NAMES`, `cswap config unset autoswitch.weeklyThreshold|model` and
// `cswap threshold N PCT|--unset`, for its sign-in buttons `cswap login N` and `cswap login`, which run until the sign-in
// ends, for its Add tab `cswap add` and `cswap add-token -`, which reads the key from stdin, never from its arguments,
// and for its remove button `cswap remove N --yes`.
import type { ExecFileException } from 'node:child_process'
import type { LimitKey } from './cswap-json'
import type { ModelChoice } from './protocol'

/** The one call shape of `execFile` from node:child_process the runner makes; tests pass a fake. */
export type ExecFile = (
  file: string,
  args: readonly string[],
  options: { shell: false; timeout: number; maxBuffer: number; encoding: 'utf8'; windowsHide: boolean },
  callback: (error: ExecFileException | null, stdout: string, stderr: string) => void
) => unknown

export type CswapQuery =
  | 'status'
  | 'list'
  | 'config'
  | 'switch'
  | 'add'
  | `${'enable' | 'disable' | 'switch'} ${number}`
  | `config set autoswitch.${LimitKey} ${number}`
  | `config set autoswitch.model ${ModelChoice}`
  | `config unset autoswitch.${'weeklyThreshold' | 'model'}`
  | `threshold ${number} ${number | '--unset'}`
  | `remove ${number} --yes`

/** Runs one cswap command and resolves with its stdout. */
export type RunCswap = (query: CswapQuery) => Promise<string>

const EXECUTABLE = 'cswap'
const TIMEOUT_MS = 30_000
const MAX_OUTPUT_BYTES = 1024 * 1024
/** `enable N` or `disable N`, N a slot number: nothing else reaches those commands. */
const TOGGLE = /^(enable|disable) ([1-9]\d{0,5})$/
/** `switch N`, N a slot number: never an e-mail, an alias or an option such as `--force`. */
const SWITCH_TO = /^switch ([1-9]\d{0,5})$/
/** A percent from 0 to 100 with at most one decimal; cswap checks its own narrower range. */
const PCT = String.raw`(?:100|\d{1,2}(?:\.\d)?)`
/** `config set autoswitch.threshold PCT` or `config set autoswitch.weeklyThreshold PCT`: no other setting. */
const SET_LIMIT = new RegExp(`^config set autoswitch\\.(?:threshold|weeklyThreshold) ${PCT}$`)
/** `config set autoswitch.model` to one of the panel's choices, or `config unset` of the weekly line or the model list: no other setting. */
const SET_MODELS = /^config (?:set autoswitch\.model (?:Fable|Opus|Fable,Opus|all)|unset autoswitch\.(?:weeklyThreshold|model))$/
/** `remove N --yes`, N a slot number: never an e-mail or an alias, and never without --yes, which would wait on its prompt. */
const REMOVE = /^remove [1-9]\d{0,5} --yes$/
/** `threshold N PCT` or `threshold N --unset`, N a slot number. */
const ACCOUNT_LIMIT = new RegExp(`^threshold [1-9]\\d{0,5} (?:${PCT}|--unset)$`)

/** The commands that take no value, by query. */
const FIXED: Readonly<Record<string, readonly string[]>> = {
  status: ['status', '--json'],
  list: ['list', '--json'],
  config: ['config', 'list', '--json'],
  switch: ['switch', '--json'],
  add: ['add']
}

/** The argument list for `query`; any other value is refused, so nothing can reach another command. */
function argumentsFor(query: string): readonly string[] {
  if (TOGGLE.test(query) || SET_LIMIT.test(query) || SET_MODELS.test(query) || ACCOUNT_LIMIT.test(query) || REMOVE.test(query)) return query.split(' ')
  if (SWITCH_TO.test(query)) return [...query.split(' '), '--json']
  const fixed = Object.hasOwn(FIXED, query) ? FIXED[query] : undefined
  if (fixed === undefined) throw new Error(`cswap ${query} is not an allowed command`)
  return fixed
}

/** Why `execFile` killed the command, or null when it ended on its own. */
function killedCause(query: string, error: ExecFileException): string | null {
  if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return `cswap ${query} exceeded the output limit`
  if (error.killed) return `cswap ${query} timed out after ${TIMEOUT_MS / 1000} seconds`
  if (error.signal) return `cswap ${query} was killed by ${error.signal}`
  return null
}

/** cswap's last error line (its own `Error: ...`, or argparse's `cswap: error: ...` after the usage line), else the first line. */
function commandError(query: string, error: ExecFileException | null, stderr: string): Error {
  if (error?.code === 'ENOENT') return new Error('cswap was not found on PATH')
  const errorLine = stderr.match(/^.*error:.*$/gim)?.at(-1)?.trim()
  return new Error(errorLine || stderr.trim().split('\n')[0] || error?.message || `cswap ${query} printed nothing`)
}

/** Takes any string: a query other than the allowed ones is refused before anything runs. */
export function createCswapRunner(execFile: ExecFile): (query: string) => Promise<string> {
  return (query) =>
    new Promise((resolve, reject) => {
      const args = argumentsFor(query)
      execFile(
        EXECUTABLE,
        args,
        { shell: false, timeout: TIMEOUT_MS, maxBuffer: MAX_OUTPUT_BYTES, encoding: 'utf8', windowsHide: true },
        (error, stdout, stderr) => {
          const killed = error === null ? null : killedCause(query, error)
          if (killed !== null) reject(new Error(killed))
          // With --json, cswap prints its error envelope on stdout and exits non-zero: the parser reads it.
          // enable, disable, config set and unset, threshold and remove have no --json: a non-zero exit fails them even after output.
          else if (stdout.trim() !== '' && (error === null || (args.at(-1) === '--json' && typeof error.code === 'number'))) resolve(stdout)
          else reject(commandError(query, error, stderr))
        }
      )
    })
}

/** The part of a child process from `spawn` of node:child_process, stdio piped, that a sign-in uses; tests pass a fake. */
export type LoginChild = {
  readonly stdout: { setEncoding(encoding: 'utf8'): unknown; on(event: 'data', listener: (chunk: string) => void): unknown }
  readonly stderr: { setEncoding(encoding: 'utf8'): unknown; on(event: 'data', listener: (chunk: string) => void): unknown }
  readonly stdin: { write(data: string): unknown; end(): unknown; on(event: 'error', listener: () => void): unknown }
  on(event: 'error', listener: (error: Error & { code?: string }) => void): unknown
  on(event: 'close', listener: (code: number | null) => void): unknown
  kill(signal: 'SIGINT' | 'SIGKILL'): unknown
}

export type Spawn = (file: string, args: readonly string[], options: { shell: false; stdio: 'pipe'; windowsHide: boolean }) => LoginChild

/** Calls `task` after `ms` milliseconds unless the returned function cancels it. */
export type After = (ms: number, task: () => void) => () => void

const delay: After = (ms, task) => {
  const timer = setTimeout(task, ms)
  return () => clearTimeout(timer)
}

/** A running `cswap login N` or `cswap login`. */
export type CswapLogin = {
  /** The sign-in page it printed; rejects when it ends first. */
  link: Promise<string>
  /** Resolves when it exits 0 without being stopped, else rejects with its error. */
  ended: Promise<void>
  /** Types the code the sign-in page shows. Claude Code reads one code: a wrong one ends the sign-in. */
  send(code: string): void
  stop(): void
}

/** A sign-in page shows its code for about ten minutes. */
const LOGIN_TIMEOUT_MS = 15 * 60_000
/** Within the panel's 120 s request, after a `cswap list` of up to 30 s. */
const LINK_TIMEOUT_MS = 60_000
/** Time for cswap's SIGINT cleanup before a forced SIGKILL frees the sign-in slot. */
const STOP_GRACE_MS = 5_000
const MAX_SLOT = 999_999
// Claude Code may wrap the link in terminal escapes: control characters end it.
const URL_PATTERN = /https:\/\/[^\s\p{Cc}]+/gu
const SIGN_IN_HOSTS = new Set(['claude.com', 'claude.ai', 'platform.claude.com'])
// Orca's Link refuses a longer href, and with it the whole panel.
const MAX_LINK = 2048

/** The first https link of at most MAX_LINK characters to a Claude sign-in page on a complete line of `output`; null while there is none. */
function signInLink(output: string): string | null {
  const lines = output.slice(0, output.lastIndexOf('\n') + 1)
  for (const [match] of lines.matchAll(URL_PATTERN)) {
    const url = URL.canParse(match) ? new URL(match) : null
    if (url?.protocol === 'https:' && SIGN_IN_HOSTS.has(url.hostname) && url.pathname.endsWith('/oauth/authorize') && url.href.length <= MAX_LINK) return url.href
  }
  return null
}

/** cswap's own `Error: ...` line, which follows what Claude Code printed; else the last line. */
function lastError(stderr: string): string | null {
  const lines = stderr.split('\n').map((line) => line.trim()).filter((line) => line !== '')
  return [...stderr.matchAll(/^\s*(Error:.*\S)/gm)].at(-1)?.[1] ?? lines.at(-1) ?? null
}

/** Buffers stdout and stderr up to MAX_OUTPUT_BYTES each and resolves with the first Claude sign-in link on a complete line. */
function watchSignInLink(child: LoginChild, command: string, ended: Promise<void>, onFound: () => void) {
  const output = { stdout: '', stderr: '' }
  let linked = false
  let fail: ((error: Error) => void) | undefined
  const link = new Promise<string>((resolve, reject) => {
    fail = reject
    for (const stream of ['stdout', 'stderr'] as const) {
      child[stream].setEncoding('utf8')
      child[stream].on('data', (chunk) => {
        output[stream] = (output[stream] + chunk).slice(-MAX_OUTPUT_BYTES)
        // Found once: later output is only kept for the errors.
        if (linked) return
        const found = signInLink(output[stream])
        if (found === null) return
        linked = true
        onFound()
        resolve(found)
      })
    }
    ended.then(() => reject(new Error(`${command} ended without printing a sign-in link`)), reject)
  })
  // A sign-in stopped before anyone asked for its link leaves no one to hear that it failed.
  link.catch(() => {})
  return { link, fail: (error: Error) => fail?.(error), stderr: () => output.stderr }
}

function exitFailure(command: string, code: number | null, stderr: string): Error {
  return new Error(lastError(stderr) ?? `${command} exited with ${String(code)}`)
}

/**
 * Starts `cswap login N`, or `cswap login` for a new account when `number` is null, without `--browser`, so it prints
 * the sign-in link instead of opening the default browser, which signs in whichever account it holds. A slot outside
 * 1 to 999999 is refused before anything runs.
 */
export function startCswapLogin(spawn: Spawn, number: number | null, after: After = delay): CswapLogin {
  if (number !== null && (!Number.isInteger(number) || number < 1 || number > MAX_SLOT)) throw new Error(`cswap login ${number} is not an allowed command`)
  const args = number === null ? ['login'] : ['login', String(number)]
  const command = `cswap ${args.join(' ')}`
  const child = spawn(EXECUTABLE, args, { shell: false, stdio: 'pipe', windowsHide: true })
  let closed = false
  let stopped: Error | null = null
  let rejectEnded: ((error: Error) => void) | undefined
  let cancelKill: (() => void) | undefined
  const onExit = (): void => {
    closed = true
    cancelLogin()
    cancelLink()
    cancelKill?.()
  }
  const ended = new Promise<void>((resolve, reject) => {
    rejectEnded = reject
    child.on('error', (error) => {
      onExit()
      reject(error.code === 'ENOENT' ? new Error('cswap was not found on PATH') : error)
    })
    child.on('close', (code) => {
      onExit()
      // A stopped sign-in exits 0 too, having stored nothing.
      if (stopped !== null) reject(stopped)
      else if (code === 0) resolve()
      else reject(exitFailure(command, code, watched.stderr()))
    })
  })
  const watched = watchSignInLink(child, command, ended, () => cancelLink())
  // SIGINT, not the default SIGTERM: cswap then stops Claude Code's sign-in and removes what it stored.
  // Once only: a second SIGINT would interrupt that cleanup. After the grace period, SIGKILL forces it down
  // and rejects `ended` so a stuck process or an orphaned subprocess holding stdio open cannot hold the slot.
  const stop = (reason = 'The sign-in was stopped before it finished'): void => {
    if (closed || stopped !== null) return
    const failure = new Error(reason)
    stopped = failure
    cancelLogin()
    cancelLink()
    watched.fail(failure)
    child.kill('SIGINT')
    if (!closed) {
      cancelKill = after(STOP_GRACE_MS, () => {
        closed = true
        child.kill('SIGKILL')
        rejectEnded?.(failure)
      })
    }
  }
  const cancelLogin = after(LOGIN_TIMEOUT_MS, () => stop())
  const cancelLink = after(LINK_TIMEOUT_MS, () => stop(`${command} printed no sign-in link within ${LINK_TIMEOUT_MS / 1000} seconds`))
  // A code typed as the process exits fails to write; the end reports why.
  child.stdin.on('error', () => {})
  return { link: watched.link, ended, send: (code) => void child.stdin.write(`${code}\n`), stop: () => stop() }
}

/** A Console API key or setup-token as cswap reads it: one line of at most 4096 characters, without spaces or control characters. */
const SECRET = /^[^\s\p{Cc}]{1,4096}$/u

/**
 * Runs `cswap add-token -` and types `secret` on its stdin, so the key never reaches an argument list, where any
 * process could read it. Every error has the key replaced, should cswap or Claude Code print it back.
 */
export function addCswapToken(spawn: Spawn, secret: string, after: After = delay): Promise<void> {
  if (!SECRET.test(secret)) return Promise.reject(new Error('Not an API key or setup-token: one line without spaces'))
  const hidden = (text: string): string => text.replaceAll(secret, '<key>')
  return new Promise((resolve, reject) => {
    const child = spawn(EXECUTABLE, ['add-token', '-'], { shell: false, stdio: 'pipe', windowsHide: true })
    let stderr = ''
    child.stdout.setEncoding('utf8')
    // Read and dropped, so a full pipe never blocks cswap.
    child.stdout.on('data', () => {})
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk) => {
      stderr = (stderr + chunk).slice(-MAX_OUTPUT_BYTES)
    })
    // SIGINT lets cswap clean up; the answer does not wait for it.
    const cancel = after(TIMEOUT_MS, () => {
      child.kill('SIGINT')
      reject(new Error(`cswap add-token timed out after ${TIMEOUT_MS / 1000} seconds`))
    })
    child.on('error', (error) => {
      cancel()
      reject(error.code === 'ENOENT' ? new Error('cswap was not found on PATH') : new Error(hidden(error.message)))
    })
    child.on('close', (code) => {
      cancel()
      if (code === 0) resolve()
      else reject(new Error(hidden(lastError(stderr) ?? `cswap add-token exited with ${String(code)}`)))
    })
    // A write after an early exit fails; the exit reports why.
    child.stdin.on('error', () => {})
    child.stdin.write(`${secret}\n`)
    child.stdin.end()
  })
}
