# orca-cswap

This plugin for [Orca](https://github.com/stablyai/orca), an app for running coding agents, shows which Claude account you are using and how close it is to its usage limits. It starts each new Claude agent on the account with the most room left, so parallel agents spread across your accounts. It is for people who use several Claude accounts with [claude-swap](https://github.com/realiti4/claude-swap), the `cswap` command.

It never switches the active account or changes cswap's settings. Its readings use none of your Claude usage, unless you turned on cswap's usage probe (see [What the plugin runs](#what-the-plugin-runs)).

![The orca-cswap panel in Orca: three Claude accounts with their plans (Max 5x, Team) and a usage gauge for the 5-hour, weekly and Fable windows, one account highlighted amber near its weekly limit and the active one marked](docs/images/cswap-panel-wide.png)

## Install

You need:

- Orca 1.4.259 or later.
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
| Status bar, at the bottom of Orca | The active account and the percent used per window, such as `work: 5h 40%, Week 12%`. The account shows by its cswap alias, else its e-mail address. It updates once a minute. Hover for each window's reset time. For a weekly window, it also tells whether the usage lasts until then at the current rate. |
| Panel | One card per account in cswap: its plan, a bar per window with the time to reset, the active account marked, and the agents the plugin started on it. Press Refresh to read again. |
| Notifications | A desktop notification when auto-switch did not switch: the active account is still in use 5 points past cswap's switch line for a window. With the plugin setting **5-hour usage alert (%)** set, the 5-hour window alerts at that level instead, as a plain usage alert. Also one when an account needs a new sign-in. |

## One account per agent

When Orca starts a Claude agent in a workspace on this computer, the plugin picks the account it runs on and starts it with `cswap run <N> -- <the agent's arguments>`. This holds for every way Orca starts an agent: a new tab, a new workspace, the CLI, an automation or orchestration.

The plugin picks the account with the most room left in its fullest window, the 5-hour or the weekly one. It skips:

- an account you paused with `cswap disable`;
- an account that needs a new sign-in, or has no current usage reading;
- an account with 10 points or less left in a window. A pinned agent stays on its account when it reaches a limit, so the plugin leaves this margin.

When the agent's `--model` belongs to a model group with its own weekly window, such as Fable, that window needs room too. Each running agent the plugin already started on an account counts as 10 points used there, so parallel agents spread across the accounts.

The agent starts unchanged, on the active account, when:

- no account has room;
- cswap is missing or its last reading failed;
- the agent runs outside a workspace, or in a workspace on another computer (SSH, WSL);
- the agent is not Claude Code;
- Orca restores a saved session.

`cswap run` is an experimental command of cswap, and the `cswap` command must be on the PATH of Orca's terminals. Know what it changes for the agent:

- It runs Claude Code with a configuration folder of that account's own. The folder shares your settings, keybindings, `CLAUDE.md`, skills, commands, agents, rules and history with `~/.claude`, but keeps its own plugins and its own `.claude.json`. Claude Code plugins you installed and trusted folders may therefore differ in a pinned agent. A folder Orca trusts for its agents may ask for trust again.
- On the active account it runs plain `claude`. Such an agent follows a later switch of the active account.

The panel lists each agent under its account by its terminal title. An agent counts, and stays listed, while Orca lists its terminal, also after the agent exits in a terminal still open. An agent whose terminal Orca cannot list counts for 5 hours.

## Colors and alerts

cswap's auto-switch moves away from an account when a window reaches its switch line. The plugin reads these lines from cswap:

- The 5-hour line is the account's own (set with `cswap threshold`), else cswap's setting `autoswitch.threshold`, else 90%.
- The weekly line is cswap's setting `autoswitch.weeklyThreshold`, else the 5-hour line.
- A model group's window, such as Fable, has a line only when cswap's setting `autoswitch.model` names that group or is `all`.

A window turns amber at its line and red at 95%. A window without a line stays neutral until it turns red at 95%. The status bar takes the strongest color of the active account's windows.

The alert fires 5 points past the line, at most at 100%. Each window alerts once, and again only after its usage resets. To get the 5-hour alert at a level of your own, set the plugin setting **5-hour usage alert (%)**. It is empty by default.

If the status bar reads `cswap: error`, hover it for the reason. `cswap was not found on PATH` means Orca cannot find the `cswap` command.

## When an account needs a new sign-in

When the saved sign-in of an account in cswap has expired, the plugin:

- starts the status bar text with `Sign in #N`, where N is the account's number in cswap, and turns it amber (or keeps it red);
- sends one desktop notification, and another only if the sign-in expires again later;
- shows the command to run in that account's card.

Run `cswap login N` in a terminal to sign in again. An account you paused with `cswap disable` still shows the command in its card. The status bar and the notification skip it while it is not the active one.

## What the plugin runs

Only `cswap status --json`, `cswap list --json` and `cswap config list --json`, without a shell. It also changes the command of each new Claude agent to `cswap run`, which then runs in that agent's terminal (see [One account per agent](#one-account-per-agent)). If `cswap status` or `cswap list` changes its output format (anything other than its `schemaVersion` 1), the plugin shows an error instead of old numbers. If only `cswap config list` does, the plugin still shows usage, with the switch lines it read last or, before any, the defaults above.

When cswap's stored usage reading is out of date, `cswap status` and `cswap list` may ask Anthropic's usage API for a fresh one. They can also keep the stored one, for example while cswap waits to retry a failed request. The request to the usage API runs no model. There is one exception: if you turned on cswap's setting `usage.headerProbe`, cswap reads a setup-token account's usage from a 1-token model request instead. With `usage.fableProbe` also on, it sends a second one to Fable. These requests count against that account's usage.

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
