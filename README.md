# orca-cswap

An Orca plugin for claude-swap: it shows which Claude account is active and how much of its usage is spent, in Orca's status bar and a panel.

## Install

```sh
orca plugin install CedarLoom/orca-cswap
```

Orca installs the newest `vX.Y.Z` release tag. The plugin runs its own worker, so Orca asks you to approve it on the first load.

It needs [claude-swap](https://github.com/realiti4/claude-swap) on the `PATH` Orca sees, as `cswap`.

## More from CedarLoom

- [CedarLoom](https://cedarloom.github.io/cedarloom/)
- [App](https://cedarloom.github.io/app/)
- [Directory](https://cedarloom.github.io/directory/)
- Orca plugins: [orca-cedarloom](https://cedarloom.github.io/orca-cedarloom/), **orca-cswap** (this plugin), [orca-ponytail](https://cedarloom.github.io/orca-ponytail/)

## What it shows

- **Status bar**: the active account (its alias, else its e-mail address) and the share of its 5-hour usage spent, from `cswap status --json` once a minute.
- **Panel**: every account `cswap list --json` reports, with its 5-hour usage and which one is active. Refresh reads it again.
- **Alert**: the setting "5-hour usage alert (%)" (default 80) sends one desktop notification when the active account's usage reaches it, and another only after usage has dropped below it and crosses it again.

The plugin only reads: its worker runs `cswap status --json` and `cswap list --json`, without a shell, and nothing else. It never switches accounts. Both commands may ask Anthropic's usage API for a fresh reading when cswap's stored one is out of date. Output in any shape other than cswap's `schemaVersion` 1 shows as an error, not as old data.

## Development

```sh
npm ci --ignore-scripts
orca plugin dev load .
```

`orca plugin dev load .` loads this folder into Orca as a development plugin. [AGENTS.md](https://github.com/CedarLoom/orca-cswap/blob/main/AGENTS.md) lists the checks a change passes.

## Issues

Work is tracked in the [issues](https://github.com/CedarLoom/orca-cswap/issues) of this repository.

## License

MIT, see [LICENSE](https://github.com/CedarLoom/orca-cswap/blob/main/LICENSE).
