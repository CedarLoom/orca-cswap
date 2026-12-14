// The security boundary: the runner starts only the three queries, `cswap switch [N] --json` and
// `cswap enable|disable N`, and the sign-in only `cswap login N`, without a shell.
import { assert, test } from 'orca/testing'
import type { ExecFileException } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { createCswapRunner, startCswapLogin, type ExecFile, type Spawn } from './cswap-command'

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

void test('runs cswap switch --json, cswap switch N --json, cswap enable N and cswap disable N, and fails enable on a non-zero exit', async () => {
  const { calls, run } = recordingExecFile()
  await run('switch')
  await run('switch 3')
  await run('enable 1')
  await run('disable 123456')
  assert.deepEqual(calls, [
    { file: 'cswap', args: ['switch', '--json'], shell: false },
    { file: 'cswap', args: ['switch', '3', '--json'], shell: false },
    { file: 'cswap', args: ['enable', '1'], shell: false },
    { file: 'cswap', args: ['disable', '123456'], shell: false }
  ])
  const failing = recordingExecFile(Object.assign(new Error('Command failed'), { code: 1 }))
  await assert.rejects(failing.run('enable 1'), /Account-1 does not exist/)
  assert.equal(await failing.run('switch'), '{"schemaVersion": 1}\n')
})

void test('refuses every other command before anything runs', async () => {
  const { calls, run } = recordingExecFile()
  const refused = ['switch 1 --force', 'switch personal@example.com', 'switch 0', 'switch 1234567', 'switch --to 1', 'status --json; cswap switch', 'add', 'constructor', '', 'enable', 'disable 0', 'enable 01', 'disable 1234567', 'enable 1 --x', 'enable 1\n', 'remove 1']
  await Promise.all(refused.map((query) => assert.rejects(run(query), /is not an allowed command/)))
  assert.deepEqual(calls, [])
})

const fakeStream = () => Object.assign(new EventEmitter(), { setEncoding: () => undefined })

/** A fake `cswap login` process: `print` writes to its output, `exit` ends it. */
function fakeLogin() {
  const calls: { file: string; args: string[]; shell: boolean }[] = []
  const typed: string[] = []
  const signals: string[] = []
  const child = Object.assign(new EventEmitter(), {
    stdout: fakeStream(),
    stderr: fakeStream(),
    stdin: Object.assign(new EventEmitter(), { write: (data: string) => typed.push(data) }),
    kill: (signal: string) => signals.push(signal)
  })
  const spawn: Spawn = (file, args, options) => {
    calls.push({ file, args: [...args], shell: options.shell })
    return child
  }
  return {
    calls,
    typed,
    signals,
    spawn,
    print: (name: 'stdout' | 'stderr', text: string) => child[name].emit('data', text),
    exit: (code: number | null) => child.emit('close', code)
  }
}

void test('runs exactly cswap login N, without --browser or a shell, and refuses any other slot before anything runs', async () => {
  const fake = fakeLogin()
  const login = startCswapLogin(fake.spawn, 7)
  fake.exit(1)
  await assert.rejects(login.link)
  for (const number of [0, -1, 1.5, 1_000_000, Number.NaN]) assert.throws(() => startCswapLogin(fake.spawn, number), /is not an allowed command/)
  assert.deepEqual(fake.calls, [{ file: 'cswap', args: ['login', '7'], shell: false }])
})

void test('answers the first Claude sign-in link of a complete line and at most 2048 characters, without the terminal escapes around it', async () => {
  const fake = fakeLogin()
  const login = startCswapLogin(fake.spawn, 1)
  fake.print('stderr', `A new version is out: https://example.com/claude?x=1 and https://claude.ai/download\nhttps://claude.ai/oauth/authorize?state=${'s'.repeat(2048)}\n`)
  fake.print('stdout', 'Open the link below.\n\u001b]8;;https://claude.com/cai/oauth/authorize?code=true&state=s1\u0007https://claude.com/cai/oauth/auth')
  fake.print('stdout', 'orize?code=true&state=s1\u001b]8;;\u0007\nPaste code here if prompted > ')
  assert.equal(await login.link, 'https://claude.com/cai/oauth/authorize?code=true&state=s1')
  fake.exit(0)
})

void test('types the code with a newline, and ends with cswap error line on a non-zero exit', async () => {
  const fake = fakeLogin()
  const login = startCswapLogin(fake.spawn, 1)
  login.send('abc#123')
  assert.deepEqual(fake.typed, ['abc#123\n'])
  fake.print('stderr', 'OAuth error: invalid code\nError: You signed in as other@example.com, but Account 1 is personal@example.com. Nothing was changed.\n')
  fake.exit(1)
  await assert.rejects(login.ended, /Error: You signed in as other@example\.com, but Account 1/)
  await assert.rejects(login.link, /Error: You signed in as other@example\.com, but Account 1/)
})

void test('stops with one interrupt, which lets cswap clean up, and reports the stopped sign-in as not finished though cswap exits 0', async () => {
  const fake = fakeLogin()
  const login = startCswapLogin(fake.spawn, 1)
  login.stop()
  login.stop()
  assert.deepEqual(fake.signals, ['SIGINT'])
  fake.exit(0)
  await assert.rejects(login.ended, /stopped before it finished/)
})
