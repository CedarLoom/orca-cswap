# orca-cswap

An Orca plugin for claude-swap: it shows which Claude account is active and how much of its usage is spent, in Orca's status bar and a panel.

## Install

```sh
orca plugin install CedarLoom/orca-cswap
```

Orca installs the newest `vX.Y.Z` release tag. The plugin runs its own worker, so Orca asks you to approve it on the first load.

It needs [claude-swap](https://github.com/realiti4/claude-swap) on the `PATH` Orca sees, as `cswap`.

## What it shows

- **Status bar**: the active account (its alias, else its e-mail address) and the share spent of each usage window (5 hours, the week of all models, and the week of each model group cswap reports, such as Fable), from `cswap status --json` once a minute. Its tone follows the highest window; its tooltip lists every window with its reset and pace. When any account, active or not, needs a new sign-in (from `cswap list --json`, read right after the status; an account held out with `cswap disable` counts only while it is active), the item turns amber (or stays red) with a warning icon, starts with `Sign in #N`, and its tooltip names `cswap login N`.
- **Sign-in notification**: one desktop notification when an account's login starts needing `cswap login N`, and another only after it was renewed and expires again.
- **Panel**: one card per account `cswap list --json` reports, with its plan, a gauge per usage window (percent, bar, time to reset, and a tooltip with the reset time and pace), the active account highlighted, and the `cswap login N` command when a login has expired. Refresh reads it again.
- **Alert**: the setting "Usage alert (%)" (default 80) sends one desktop notification when a window of the active account reaches it, and another for that window only after its usage has dropped below it and crosses it again. Gauges turn amber at the setting and red at 95%.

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
