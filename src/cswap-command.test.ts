// The security boundary: the runner starts only the three queries, `cswap switch --json` and
// `cswap enable|disable N`, without a shell.
import { assert, test } from 'orca/testing'
import type { ExecFileException } from 'node:child_process'
import { createCswapRunner, type ExecFile } from './cswap-command'

/** `error`: what the fake cswap exits with beside its output. */
function recordingExecFile(error: ExecFileException | null = null) {
  const calls: { file: string; args: string[]; shell: boolean }[] = []
  const execFile: ExecFile = (file, args, options, callback) => {
    calls.push({ file, args: [...args], shell: options.shell })
    callback(error, '{"schemaVersion": 1}\n', 'Error: Account-1 does not exist')
    return undefined
  }
  return { calls, run: createCswapRunner(execFile) }
}

void test('runs exactly cswap status --json, cswap list --json and cswap config list --json, without a shell', async () => {
  const { calls, run } = recordingExecFile()
  assert.equal(await run('status'), '{"schemaVersion": 1}\n')
  assert.equal(await run('list'), '{"schemaVersion": 1}\n')
  assert.equal(await run('config'), '{"schemaVersion": 1}\n')
  assert.deepEqual(calls, [
    { file: 'cswap', args: ['status', '--json'], shell: false },
    { file: 'cswap', args: ['list', '--json'], shell: false },
    { file: 'cswap', args: ['config', 'list', '--json'], shell: false }
  ])
})

void test('runs cswap switch --json, cswap enable N and cswap disable N, and fails enable on a non-zero exit', async () => {
  const { calls, run } = recordingExecFile()
  await run('switch')
  await run('enable 1')
  await run('disable 123456')
  assert.deepEqual(calls, [
    { file: 'cswap', args: ['switch', '--json'], shell: false },
    { file: 'cswap', args: ['enable', '1'], shell: false },
    { file: 'cswap', args: ['disable', '123456'], shell: false }
  ])
  const failing = recordingExecFile(Object.assign(new Error('Command failed'), { code: 1 }))
  await assert.rejects(failing.run('enable 1'), /Account-1 does not exist/)
  assert.equal(await failing.run('switch'), '{"schemaVersion": 1}\n')
})

void test('refuses every other command before anything runs', async () => {
  const { calls, run } = recordingExecFile()
  const refused = ['switch 1', 'switch --to 1', 'status --json; cswap switch', 'add', 'constructor', '', 'enable', 'disable 0', 'enable 01', 'disable 1234567', 'enable 1 --x', 'enable 1\n', 'remove 1']
  await Promise.all(refused.map((query) => assert.rejects(run(query), /is not an allowed command/)))
  assert.deepEqual(calls, [])
})
