// The only commands the plugin runs, without a shell: the queries `cswap status --json`, `cswap list --json`
// and `cswap config list --json`, and for the panel's on/off toggle `cswap switch --json` (a rotation, which
// skips accounts that are off), `cswap enable N` and `cswap disable N`.
import type { ExecFileException } from 'node:child_process'

/** The one call shape of `execFile` from node:child_process the runner makes; tests pass a fake. */
export type ExecFile = (
  file: string,
  args: readonly string[],
  options: { shell: false; timeout: number; maxBuffer: number; encoding: 'utf8'; windowsHide: boolean },
  callback: (error: ExecFileException | null, stdout: string, stderr: string) => void
) => unknown

export type CswapQuery = 'status' | 'list' | 'config' | 'switch' | `${'enable' | 'disable'} ${number}`

/** Runs one cswap command and resolves with its stdout. */
export type RunCswap = (query: CswapQuery) => Promise<string>

const EXECUTABLE = 'cswap'
const TIMEOUT_MS = 30_000
const MAX_OUTPUT_BYTES = 1024 * 1024
/** `enable N` or `disable N`, N a slot number: nothing else reaches those commands. */
const TOGGLE = /^(enable|disable) ([1-9]\d{0,5})$/

/** The argument list for `query`; any other value is refused, so nothing can reach `cswap switch N` or another command. */
function argumentsFor(query: string): readonly string[] {
  if (TOGGLE.test(query)) return query.split(' ')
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
