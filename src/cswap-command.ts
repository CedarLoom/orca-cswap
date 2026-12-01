// The only commands the plugin runs: `cswap status --json` and `cswap list --json`, without a shell.
import type { ExecFile } from 'node:child_process'

export type CswapQuery = 'status' | 'list'

/** Runs one read-only cswap query and resolves with its stdout. */
export type RunCswap = (query: CswapQuery) => Promise<string>

const EXECUTABLE = 'cswap'
const TIMEOUT_MS = 30_000
const MAX_OUTPUT_BYTES = 1024 * 1024

/** The argument list for `query`; any other value is refused, so nothing can reach `cswap switch`. */
function argumentsFor(query: string): readonly string[] {
  switch (query) {
    case 'status':
      return ['status', '--json']
    case 'list':
      return ['list', '--json']
    default:
      throw new Error(`cswap ${query} is not an allowed command`)
  }
}

export function createCswapRunner(execFile: ExecFile): RunCswap {
  return (query) =>
    new Promise((resolve, reject) => {
      const args = argumentsFor(query)
      execFile(
        EXECUTABLE,
        args,
        { shell: false, timeout: TIMEOUT_MS, maxBuffer: MAX_OUTPUT_BYTES, encoding: 'utf8', windowsHide: true },
        (error, stdout, stderr) => {
          // With --json, cswap prints its error envelope on stdout and exits non-zero: the parser reads it.
          if (stdout.trim() !== '') resolve(stdout)
          else if (error?.code === 'ENOENT') reject(new Error('cswap was not found on PATH'))
          else reject(new Error(stderr.trim().split('\n')[0] || error?.message || `cswap ${query} printed nothing`))
        }
      )
    })
}
