// The security boundary: the runner starts only `cswap status --json`, `cswap list --json` and
// `cswap config list --json`, without a shell.
import { assert, test } from 'orca/testing'
import { createCswapRunner, type ExecFile } from './cswap-command'

function recordingExecFile() {
  const calls: { file: string; args: string[]; shell: boolean }[] = []
  const execFile: ExecFile = (file, args, options, callback) => {
    calls.push({ file, args: [...args], shell: options.shell })
    callback(null, '{"schemaVersion": 1}\n', '')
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

void test('refuses every other command before anything runs', async () => {
  const { calls, run } = recordingExecFile()
  const refused = ['switch', 'switch --to 1', 'status --json; cswap switch', 'add', 'constructor', '']
  await Promise.all(refused.map((query) => assert.rejects(run(query), /is not an allowed command/)))
  assert.deepEqual(calls, [])
})
