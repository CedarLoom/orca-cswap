// The only commands the plugin runs, without a shell: the queries `cswap status --json`, `cswap list --json`
// and `cswap config list --json`, for the panel's on/off toggle `cswap switch --json` (a rotation, which
// skips accounts that are off), `cswap enable N` and `cswap disable N`, for its Use account button
// `cswap switch N --json`, and for its sign-in button `cswap login N`, which runs until the sign-in ends.
import type { ExecFileException } from 'node:child_process'

/** The one call shape of `execFile` from node:child_process the runner makes; tests pass a fake. */
export type ExecFile = (
  file: string,
  args: readonly string[],
  options: { shell: false; timeout: number; maxBuffer: number; encoding: 'utf8'; windowsHide: boolean },
  callback: (error: ExecFileException | null, stdout: string, stderr: string) => void
) => unknown

export type CswapQuery = 'status' | 'list' | 'config' | 'switch' | `${'enable' | 'disable' | 'switch'} ${number}`

/** Runs one cswap command and resolves with its stdout. */
export type RunCswap = (query: CswapQuery) => Promise<string>

const EXECUTABLE = 'cswap'
const TIMEOUT_MS = 30_000
const MAX_OUTPUT_BYTES = 1024 * 1024
/** `enable N` or `disable N`, N a slot number: nothing else reaches those commands. */
const TOGGLE = /^(enable|disable) ([1-9]\d{0,5})$/
/** `switch N`, N a slot number: never an e-mail, an alias or an option such as `--force`. */
const SWITCH_TO = /^switch ([1-9]\d{0,5})$/

/** The argument list for `query`; any other value is refused, so nothing can reach another command. */
function argumentsFor(query: string): readonly string[] {
  if (TOGGLE.test(query)) return query.split(' ')
  if (SWITCH_TO.test(query)) return [...query.split(' '), '--json']
  switch (query) {
    case 'status':
      return ['status', '--json']
    case 'list':
      return ['list', '--json']
    case 'config':
      return ['config', 'list', '--json']
    case 'switch':
      return ['switch', '--json']
    default:
      throw new Error(`cswap ${query} is not an allowed command`)
  }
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
          // With --json, cswap prints its error envelope on stdout and exits non-zero: the parser reads it.
          // enable and disable have no --json: a non-zero exit fails them even after output.
          if (stdout.trim() !== '' && (error === null || args.at(-1) === '--json')) resolve(stdout)
          else if (error?.code === 'ENOENT') reject(new Error('cswap was not found on PATH'))
          else reject(new Error(stderr.trim().split('\n')[0] || error?.message || `cswap ${query} printed nothing`))
        }
      )
    })
}

/** The part of a child process from `spawn` of node:child_process, stdio piped, that a sign-in uses; tests pass a fake. */
export type LoginChild = {
  readonly stdout: { setEncoding(encoding: 'utf8'): unknown; on(event: 'data', listener: (chunk: string) => void): unknown }
  readonly stderr: { setEncoding(encoding: 'utf8'): unknown; on(event: 'data', listener: (chunk: string) => void): unknown }
  readonly stdin: { write(data: string): unknown; on(event: 'error', listener: () => void): unknown }
  on(event: 'error', listener: (error: Error & { code?: string }) => void): unknown
  on(event: 'close', listener: (code: number | null) => void): unknown
  kill(signal: 'SIGINT'): unknown
}

export type Spawn = (file: string, args: readonly string[], options: { shell: false; stdio: 'pipe'; windowsHide: boolean }) => LoginChild

/** A running `cswap login N`. */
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

/**
 * Starts `cswap login N` without `--browser`, so it prints the sign-in link instead of opening the default
 * browser, which signs in whichever account it holds. A slot outside 1 to 999999 is refused before anything runs.
 */
export function startCswapLogin(spawn: Spawn, number: number): CswapLogin {
  if (!Number.isInteger(number) || number < 1 || number > MAX_SLOT) throw new Error(`cswap login ${number} is not an allowed command`)
  const child = spawn(EXECUTABLE, ['login', String(number)], { shell: false, stdio: 'pipe', windowsHide: true })
  let stopped: Error | null = null
  let rejectLink: ((error: Error) => void) | undefined
  // SIGINT, not the default SIGTERM: cswap then stops Claude Code's sign-in and removes what it stored. Once only: a second SIGINT would interrupt that cleanup.
  const stop = (reason = 'The sign-in was stopped before it finished'): void => {
    if (stopped !== null) return
    stopped = new Error(reason)
    rejectLink?.(stopped)
    child.kill('SIGINT')
  }
  const timer = setTimeout(stop, LOGIN_TIMEOUT_MS)
  const linkTimer = setTimeout(() => stop(`cswap login ${number} printed no sign-in link within ${LINK_TIMEOUT_MS / 1000} seconds`), LINK_TIMEOUT_MS)
  const clearTimers = (): void => {
    clearTimeout(timer)
    clearTimeout(linkTimer)
  }
  const output = { stdout: '', stderr: '' }
  const ended = new Promise<void>((resolve, reject) => {
    child.on('error', (error) => {
      clearTimers()
      reject(error.code === 'ENOENT' ? new Error('cswap was not found on PATH') : error)
    })
    child.on('close', (code) => {
      clearTimers()
      // A stopped sign-in exits 0 too, having stored nothing.
      if (stopped !== null) reject(stopped)
      else if (code === 0) resolve()
      else reject(new Error(lastError(output.stderr) ?? `cswap login ${number} exited with ${String(code)}`))
    })
  })
  const link = new Promise<string>((resolve, reject) => {
    rejectLink = reject
    for (const stream of ['stdout', 'stderr'] as const) {
      child[stream].setEncoding('utf8')
      child[stream].on('data', (chunk) => {
        output[stream] = (output[stream] + chunk).slice(-MAX_OUTPUT_BYTES)
        const found = signInLink(output[stream])
        if (found === null) return
        clearTimeout(linkTimer)
        resolve(found)
      })
    }
    ended.then(() => reject(new Error(`cswap login ${number} ended without printing a sign-in link`)), reject)
  })
  // A sign-in stopped before anyone asked for its link leaves no one to hear that it failed.
  link.catch(() => {})
  // A code typed as the process exits fails to write; the end reports why.
  child.stdin.on('error', () => {})
  return { link, ended, send: (code) => void child.stdin.write(`${code}\n`), stop: () => stop() }
}
