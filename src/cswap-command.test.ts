// The security boundary: the runner starts only `cswap status --json` and `cswap list --json`, without a shell.
import type { ExecFile } from 'node:child_process'
import { assert, test } from 'orca/testing'
import { createCswapRunner, type CswapQuery } from './cswap-command'

function recordingExecFile() {
  const calls: { file: string; args: string[]; shell: boolean }[] = []
  const execFile: ExecFile = (file, args, options, callback) => {
    calls.push({ file, args: [...args], shell: options.shell })
    callback(null, '{"schemaVersion": 1}\n', '')
    return undefined
  }
  return { calls, run: createCswapRunner(execFile) }
}

test('runs exactly cswap status --json and cswap list --json, without a shell', async () => {
  const { calls, run } = recordingExecFile()
  assert.equal(await run('status'), '{"schemaVersion": 1}\n')
  assert.equal(await run('list'), '{"schemaVersion": 1}\n')
  assert.deepEqual(calls, [
    { file: 'cswap', args: ['status', '--json'], shell: false },
    { file: 'cswap', args: ['list', '--json'], shell: false }
  ])
})

test('refuses every other command before anything runs', async () => {
  const { calls, run } = recordingExecFile()
  for (const query of ['switch', 'switch --to 1', 'status --json; cswap switch', 'add', 'constructor', '']) {
    await assert.rejects(run(query as CswapQuery), /is not an allowed command/)
  }
  assert.deepEqual(calls, [])
})
