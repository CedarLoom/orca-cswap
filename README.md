# orca-cswap

An Orca plugin for claude-swap: it shows which Claude account is active and how much of its usage is spent, in Orca's status bar and a panel.

![The orca-cswap panel in Orca: three Claude accounts with their plans (Max 5x, Team) and a usage gauge for the 5-hour, weekly and Fable windows, one account highlighted amber near its weekly limit and the active one marked](docs/images/cswap-panel-wide.png)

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
- **Alert when auto-switch did not switch**: one desktop notification when the active account is still active 5 points past cswap's own switch line for a window (at most 100). The 5-hour line is the account's own (`cswap threshold`, from `cswap list --json`), else `autoswitch.threshold`; the weekly line is `autoswitch.weeklyThreshold`, else that 5-hour line. A model group's weekly window (such as Fable) counts only when `autoswitch.model` names it or is `all`, as cswap moves on it only then. The settings come from `cswap config list --json`; when they cannot be read, cswap's default line of 90 applies. The optional setting "5-hour usage alert (%)" replaces the 5-hour point when set. Each window alerts once per account until its usage drops below the point, which happens at its reset.
- **Colors**: a gauge, an account card and the status bar item turn amber when a window reaches cswap's move-away line for it (the alert's lines, without the 5 points), and red at 95%. Other model groups go from neutral to red.

The plugin only reads: its worker runs `cswap status --json`, `cswap list --json` and `cswap config list --json`, without a shell, and nothing else. It never switches accounts or changes cswap's settings. The first two may ask Anthropic's usage API for a fresh reading when cswap's stored one is out of date. Output in any shape other than cswap's `schemaVersion` 1 shows as an error, not as old data.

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
