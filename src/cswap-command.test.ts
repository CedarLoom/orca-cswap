// The security boundary: the runner starts only the three queries, `cswap switch [N] --json`,
// `cswap enable|disable N` and `cswap add`, the sign-in only `cswap login [N]`, and an added key only
// `cswap add-token -` with the key on stdin, all without a shell.
import { assert, test } from 'orca/testing'
import type { ExecFileException } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { addCswapToken, createCswapRunner, startCswapLogin, type After, type ExecFile, type Spawn } from './cswap-command'

/** `error`: what the fake cswap exits with beside its output. */
function recordingExecFile(error: ExecFileException | null = null, stdout = '{"schemaVersion": 1}\n', stderr = 'Error: Account-1 does not exist') {
  const calls: { file: string; args: string[]; shell: boolean }[] = []
  const execFile: ExecFile = (file, args, options, callback) => {
    calls.push({ file, args: [...args], shell: options.shell })
    callback(error, stdout, stderr)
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

void test('runs cswap switch --json, cswap switch N --json, cswap enable N, cswap disable N, cswap add and cswap remove N --yes, and fails enable on a non-zero exit', async () => {
  const { calls, run } = recordingExecFile()
  await run('add')
  await run('remove 4 --yes')
  await run('switch')
  await run('switch 3')
  await run('enable 1')
  await run('disable 123456')
  assert.deepEqual(calls, [
    { file: 'cswap', args: ['add'], shell: false },
    { file: 'cswap', args: ['remove', '4', '--yes'], shell: false },
    { file: 'cswap', args: ['switch', '--json'], shell: false },
    { file: 'cswap', args: ['switch', '3', '--json'], shell: false },
    { file: 'cswap', args: ['enable', '1'], shell: false },
    { file: 'cswap', args: ['disable', '123456'], shell: false }
  ])
  const failing = recordingExecFile(Object.assign(new Error('Command failed'), { code: 1 }))
  await assert.rejects(failing.run('enable 1'), /Account-1 does not exist/)
  assert.equal(await failing.run('switch'), '{"schemaVersion": 1}\n')
})

void test('runs cswap config set and unset for the global lines and the model groups, and cswap threshold N PCT or --unset, and fails them on a non-zero exit', async () => {
  const { calls, run } = recordingExecFile(null, 'autoswitch.threshold = 85\n')
  await run('config set autoswitch.threshold 85')
  await run('config set autoswitch.weeklyThreshold 99.9')
  await run('threshold 2 70')
  await run('threshold 2 --unset')
  await run('config set autoswitch.model Fable,Opus')
  await run('config unset autoswitch.model')
  await run('config unset autoswitch.weeklyThreshold')
  assert.deepEqual(
    calls.map((call) => call.args),
    [
      ['config', 'set', 'autoswitch.threshold', '85'],
      ['config', 'set', 'autoswitch.weeklyThreshold', '99.9'],
      ['threshold', '2', '70'],
      ['threshold', '2', '--unset'],
      ['config', 'set', 'autoswitch.model', 'Fable,Opus'],
      ['config', 'unset', 'autoswitch.model'],
      ['config', 'unset', 'autoswitch.weeklyThreshold']
    ]
  )
  const failing = recordingExecFile(Object.assign(new Error('Command failed'), { code: 1 }), '', 'Error: threshold must be between 40 and 99.9, got 30')
  await assert.rejects(failing.run('threshold 2 30'), /threshold must be between 40 and 99.9, got 30/)
})

void test('refuses every other command before anything runs', async () => {
  const { calls, run } = recordingExecFile()
  const refused = ['switch 1 --force', 'switch personal@example.com', 'switch 0', 'switch 1234567', 'switch --to 1', 'status --json; cswap switch', 'add --slot 1', 'add-token', 'add-token -', 'add-token sk-ant-api03-x', 'login', 'constructor', '', 'enable', 'disable 0', 'enable 01', 'disable 1234567', 'enable 1 --x', 'enable 1\n', 'remove 1', 'remove 1 --yes --debug', 'remove lab@example.com --yes', 'remove 0 --yes', 'remove --yes 1', 'config set autoswitch.threshold 101', 'config set autoswitch.threshold 85 --debug', 'config unset autoswitch.threshold', 'config unset autoswitch.strategy', 'config unset autoswitch.model --debug', 'config set autoswitch.model Sonnet', 'config set autoswitch.model Fable,Sonnet', 'config set autoswitch.model fable', 'config set autoswitch.model Fable Opus', 'threshold 2 85 --debug', 'threshold 0 85', 'threshold 2 1e3', 'threshold 2 85.25', 'threshold work 85', 'threshold 2']
  await Promise.all(refused.map((query) => assert.rejects(run(query), /is not an allowed command/)))
  assert.deepEqual(calls, [])
})

void test('names the cause when a --json command is killed after partial output, and when cswap is not on PATH', async () => {
  const timedOut = recordingExecFile(Object.assign(new Error('Command failed'), { killed: true, code: null, signal: 'SIGTERM' as const }), '{"schemaVersion":')
  await assert.rejects(timedOut.run('status'), /cswap status timed out after 30 seconds/)

  const tooBig = recordingExecFile(Object.assign(new Error('stdout maxBuffer length exceeded'), { code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' }), '{"schemaVersion":')
  await assert.rejects(tooBig.run('list'), /cswap list exceeded the output limit/)

  const signaled = recordingExecFile(Object.assign(new Error('Command failed'), { killed: false, code: null, signal: 'SIGKILL' as const }), '{"schemaVersion":')
  await assert.rejects(signaled.run('switch'), /cswap switch was killed by SIGKILL/)

  const missing = recordingExecFile(Object.assign(new Error('spawn cswap ENOENT'), { code: 'ENOENT' }), '', '')
  await assert.rejects(missing.run('status'), /cswap was not found on PATH/)
})

const fakeStream = () => Object.assign(new EventEmitter(), { setEncoding: () => undefined })

/** A fake `cswap login` process: `print` writes to its output, `exit` ends it, `fail` emits a spawn error. */
function fakeLogin() {
  const calls: { file: string; args: string[]; shell: boolean }[] = []
  const typed: string[] = []
  const signals: string[] = []
  const child = Object.assign(new EventEmitter(), {
    stdout: fakeStream(),
    stderr: fakeStream(),
    stdin: Object.assign(new EventEmitter(), { write: (data: string) => typed.push(data), end: () => typed.push('<end>') }),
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
    exit: (code: number | null) => child.emit('close', code),
    fail: (error: Error & { code?: string }) => child.emit('error', error)
  }
}

/** Fake `After` scheduler: `advance` fires every timer whose delay has elapsed. */
function fakeClock() {
  let now = 0
  const timers = new Set<{ at: number; task: () => void }>()
  const after: After = (ms, task) => {
    const entry = { at: now + ms, task }
    timers.add(entry)
    return () => void timers.delete(entry)
  }
  const advance = (ms: number): void => {
    now += ms
    for (const entry of timers) {
      if (entry.at > now) continue
      timers.delete(entry)
      entry.task()
    }
  }
  return { after, advance }
}

void test('runs exactly cswap login N, or cswap login for a new account, without --browser or a shell, up to slot 999999, and refuses any other slot before anything runs', async () => {
  const fake = fakeLogin()
  const login = startCswapLogin(fake.spawn, 7)
  fake.exit(1)
  await assert.rejects(login.link)
  const lastSlot = startCswapLogin(fake.spawn, 999_999)
  fake.exit(0)
  await lastSlot.ended
  const newAccount = startCswapLogin(fake.spawn, null)
  fake.exit(0)
  await newAccount.ended
  await assert.rejects(newAccount.link, /cswap login ended without printing a sign-in link/)
  for (const number of [0, -1, 1.5, 1_000_000, Number.NaN]) assert.throws(() => startCswapLogin(fake.spawn, number), /is not an allowed command/)
  assert.deepEqual(fake.calls, [
    { file: 'cswap', args: ['login', '7'], shell: false },
    { file: 'cswap', args: ['login', '999999'], shell: false },
    { file: 'cswap', args: ['login'], shell: false }
  ])
})

void test('answers the first Claude sign-in link of a complete line and at most 2048 characters, without the terminal escapes around it, and resolves on clean exit', async () => {
  const fake = fakeLogin()
  const login = startCswapLogin(fake.spawn, 1)
  fake.print('stderr', `A new version is out: https://example.com/claude?x=1 and https://claude.ai/download\nhttps://claude.ai/oauth/authorize?state=${'s'.repeat(2048)}\n`)
  fake.print('stdout', 'Open the link below.\n\u001b]8;;https://claude.com/cai/oauth/authorize?code=true&state=s1\u0007https://claude.com/cai/oauth/auth')
  fake.print('stdout', 'orize?code=true&state=s1\u001b]8;;\u0007\nPaste code here if prompted > ')
  assert.equal(await login.link, 'https://claude.com/cai/oauth/authorize?code=true&state=s1')
  fake.exit(0)
  assert.equal(await login.ended, undefined)
})

void test('waits for the newline of a link split across chunks, fails link on a clean exit without one, and reports cswap not on PATH', async () => {
  const split = fakeLogin()
  const splitLogin = startCswapLogin(split.spawn, 1)
  split.print('stdout', 'Open: https://claude.com/cai/oauth/authorize?code=true&state=part')
  split.print('stdout', '2\n')
  assert.equal(await splitLogin.link, 'https://claude.com/cai/oauth/authorize?code=true&state=part2')
  split.exit(0)
  await splitLogin.ended

  const empty = fakeLogin()
  const emptyLogin = startCswapLogin(empty.spawn, 2)
  empty.exit(0)
  await emptyLogin.ended
  await assert.rejects(emptyLogin.link, /cswap login 2 ended without printing a sign-in link/)

  const missing = fakeLogin()
  const missingLogin = startCswapLogin(missing.spawn, 3)
  missing.fail(Object.assign(new Error('spawn cswap ENOENT'), { code: 'ENOENT' }))
  await assert.rejects(missingLogin.ended, /cswap was not found on PATH/)
  await assert.rejects(missingLogin.link, /cswap was not found on PATH/)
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

void test('stops with one interrupt, escalates to SIGKILL after a grace period when it hangs, and cancels the forced kill once cswap exits', async () => {
  const cleanClock = fakeClock()
  const clean = fakeLogin()
  const cleanLogin = startCswapLogin(clean.spawn, 1, cleanClock.after)
  cleanLogin.stop()
  cleanLogin.stop()
  assert.deepEqual(clean.signals, ['SIGINT'])
  clean.exit(0)
  await assert.rejects(cleanLogin.ended, /stopped before it finished/)
  cleanClock.advance(60_000)
  assert.deepEqual(clean.signals, ['SIGINT'])

  const stuckClock = fakeClock()
  const stuck = fakeLogin()
  const stuckLogin = startCswapLogin(stuck.spawn, 2, stuckClock.after)
  let ended = false
  const outcome = stuckLogin.ended.catch((error: unknown) => {
    ended = true
    return error
  })
  stuckLogin.stop()
  stuckLogin.stop()
  await Promise.resolve()
  assert.deepEqual(stuck.signals, ['SIGINT'])
  assert.equal(ended, false)
  stuckClock.advance(10_000)
  assert.deepEqual(stuck.signals, ['SIGINT', 'SIGKILL'])
  const error = await outcome
  assert.match(error instanceof Error ? error.message : String(error), /stopped before it finished/)
})

const KEY = 'sk-ant-api03-abcDEF_123-xyz'

void test('adds a key with exactly cswap add-token -, the key only on stdin and never in the arguments, and resolves on a clean exit', async () => {
  const fake = fakeLogin()
  const adding = addCswapToken(fake.spawn, KEY)
  assert.deepEqual(fake.calls, [{ file: 'cswap', args: ['add-token', '-'], shell: false }])
  assert.deepEqual(fake.typed, [`${KEY}\n`, '<end>'])
  fake.print('stdout', 'Added API key as Account 4 (api-key-4@token.local [personal]).\n')
  fake.exit(0)
  assert.equal(await adding, undefined)
})

void test('fails an added key with cswap error line and the key replaced, and refuses a key that is not one line without spaces before anything runs', async () => {
  const fake = fakeLogin()
  const adding = addCswapToken(fake.spawn, KEY)
  fake.print('stderr', `Error: Cannot store ${KEY}: Account-api-key-4@token.local exists as another kind\n`)
  fake.exit(1)
  const error = await adding.then(() => null, (failure: unknown) => (failure instanceof Error ? failure.message : String(failure)))
  assert.equal(error, 'Error: Cannot store <key>: Account-api-key-4@token.local exists as another kind')

  const refused = fakeLogin()
  const tokens = ['', ' ', `${KEY}\nsecond line`, `${KEY} --email x@example.com`, 'a\u0000b', 'k'.repeat(4097)]
  await Promise.all(tokens.map((token) => assert.rejects(addCswapToken(refused.spawn, token), /Not an API key or setup-token/)))
  assert.deepEqual(refused.calls, [])
})

void test('fails an added key when cswap is not on PATH, and interrupts cswap add-token after 30 seconds', async () => {
  const missing = fakeLogin()
  const adding = addCswapToken(missing.spawn, KEY)
  missing.fail(Object.assign(new Error('spawn cswap ENOENT'), { code: 'ENOENT' }))
  await assert.rejects(adding, /cswap was not found on PATH/)

  const clock = fakeClock()
  const stuck = fakeLogin()
  const waiting = addCswapToken(stuck.spawn, KEY, clock.after)
  clock.advance(30_000)
  await assert.rejects(waiting, /cswap add-token timed out after 30 seconds/)
  assert.deepEqual(stuck.signals, ['SIGINT'])
})

void test('fails a command with cswap last error line, past the usage line argparse prints before it', async () => {
  const old = recordingExecFile(Object.assign(new Error('Command failed'), { code: 2 }), '', 'usage: cswap <command> [args] [options]\ncswap: error: unrecognized arguments: --yes\n')
  await assert.rejects(old.run('remove 3 --yes'), /^Error: cswap: error: unrecognized arguments: --yes$/)
})
