// The one Node API the worker uses; the Orca typings carry no Node typings.
declare module 'node:child_process' {
  export type ExecFileOptions = {
    shell: false
    timeout: number
    maxBuffer: number
    encoding: 'utf8'
    windowsHide: boolean
  }
  export type ExecFileError = Error & { code?: string | number | null }
  export type ExecFile = (
    file: string,
    args: readonly string[],
    options: ExecFileOptions,
    callback: (error: ExecFileError | null, stdout: string, stderr: string) => void
  ) => unknown
  export const execFile: ExecFile
}
