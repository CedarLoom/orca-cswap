# orca-cswap

This plugin for [Orca](https://github.com/stablyai/orca), an app for running coding agents, shows which Claude account you are using and how close it is to its usage limits. It is for people who switch between several Claude accounts with [claude-swap](https://github.com/realiti4/claude-swap), the `cswap` command.

It only reads. It never switches accounts.

![The orca-cswap panel in Orca: three Claude accounts with their plans (Max 5x, Team) and a usage gauge for the 5-hour, weekly and Fable windows, one account highlighted amber near its weekly limit and the active one marked](docs/images/cswap-panel-wide.png)

## Install

You need:

- Orca 1.4.248 or later.
- claude-swap, installed so that Orca finds the `cswap` command. Its [install guide](https://github.com/realiti4/claude-swap#installation) uses `uv tool install claude-swap` or `pipx install claude-swap`.

Then install the plugin:

```sh
orca plugin install CedarLoom/orca-cswap
```

The plugin runs its own code, so Orca does not install it yet. It prints what the plugin may do and a command to approve it, ending in `--approve` and a code. Read the list, then run that command.

## What you see next

Claude limits how much each account may use in a window of time: one window of 5 hours, one of a week for all models, and weekly ones for some groups of models. The plugin shows how full each window is.

| Place | What it shows |
| --- | --- |
| Status bar, at the bottom of Orca | The active account and the percent used per window, such as `work: 5h 40%, Week 12%`. The account shows by its cswap alias, else its e-mail address. It updates once a minute. Hover for each window's reset time and whether, at the current rate, the usage lasts until then. |
| Panel | One card per account in cswap: its plan, a bar per window with the time to reset, and the active account marked. Press Refresh to read again. |
| Notifications | A desktop notification when a window of the active account reaches your alert level. It fires again for that window only after usage drops below the level and climbs back to it. |

Your alert level is the plugin setting **Usage alert (%)**, 80 by default. A window turns amber at that level and red at 95%. The status bar takes the color of the fullest window.

If the status bar reads `cswap: error`, hover it for the reason. `cswap was not found on PATH` means Orca cannot find the `cswap` command.

## When an account needs a new sign-in

When the saved sign-in of an account in cswap has expired, the plugin:

- starts the status bar text with `Sign in #N`, where N is the account's number in cswap, and turns it amber (or keeps it red);
- sends one desktop notification;
- shows the command to run in that account's card.

Run `cswap login N` in a terminal to sign in again. An account you paused with `cswap disable` warns only while it is the active one.

## What the plugin runs

Only `cswap status --json` and `cswap list --json`. If cswap changes its output format (anything other than its `schemaVersion` 1), the plugin shows an error instead of old numbers.

## Development

```sh
npm ci --ignore-scripts
orca plugin dev load .
```

The second command loads this folder into Orca as a plugin under development. [AGENTS.md](https://github.com/CedarLoom/orca-cswap/blob/main/AGENTS.md) lists the checks a change must pass.

## Issues

Bugs and plans are tracked in the [issues](https://github.com/CedarLoom/orca-cswap/issues) of this repository.

## License

MIT, see [LICENSE](https://github.com/CedarLoom/orca-cswap/blob/main/LICENSE).
