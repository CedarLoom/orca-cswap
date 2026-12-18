# orca-cswap

[![Sponsor](https://img.shields.io/badge/Sponsor-eikelandin-db61a2?logo=githubsponsors&logoColor=white)](https://github.com/sponsors/eikelandin)

This plugin for [Orca](https://github.com/stablyai/orca), an app for running coding agents, shows which Claude account you are using and how close it is to its usage limits. It is for people who switch between several Claude accounts with [claude-swap](https://github.com/realiti4/claude-swap), the `cswap` command.

It reads, except for one switch per account that turns the account on or off in cswap, a **Use account** button that switches Claude Code to that account, a button that runs `cswap login N` for an account whose sign-in has expired, an **Add** tab that adds accounts to cswap, and a **Limits** tab that sets cswap's switch lines and the model groups it switches on; turning off the active account first switches Claude Code to the next account that is on. It changes no other cswap setting. Its readings use none of your Claude usage, unless you turned on cswap's usage probe (see [What the plugin runs](#what-the-plugin-runs)).

![The orca-cswap panel in Orca: three Claude accounts with their plans (Max 5x, Team) and a usage gauge for the 5-hour, weekly and Fable windows, one account highlighted amber near its weekly limit and the active one marked](docs/images/cswap-panel-wide.png)

## Install

You need:

- Orca 1.4.248 or later (1.4.252 or later for `orca plugin install` and `orca plugin update`).
- claude-swap, installed so that Orca finds the `cswap` command. Its [install guide](https://github.com/realiti4/claude-swap#installation) uses `uv tool install claude-swap` or `pipx install claude-swap`.

Then install the plugin. On Linux outside an Orca terminal, use `orca-ide` instead of `orca` for the commands below. Bare `orca` there may start the GNOME screen reader.

```sh
orca plugin install CedarLoom/orca-cswap
```

The plugin runs its own code, so Orca does not install it yet. It prints what the plugin may do and a command to approve it, ending in `--approve` and a code. Read the list, then run that command.

To update it later, run `orca plugin update cedarloom.cswap`. An update that asks for no new access keeps your approval. One that asks for more prints a new `--approve` command and keeps the running version until you run it.

## What you see next

Claude limits how much each account may use in a window of time: one window of 5 hours, one of a week for all models, and weekly ones for some groups of models. The plugin shows how full each window is.

| Place | What it shows |
| --- | --- |
| Status bar, at the bottom of Orca | The active account and the percent used per window, such as `work: 5h 40%, Week 12%`. The account shows by its cswap alias, else its e-mail address. It updates once a minute. Hover for each window's reset time. For a weekly window, it also tells whether the usage lasts until then at the current rate. Click it to show or hide Orca's right sidebar, where the panel is. |
| Panel | One card per account in cswap: its plan, a bar per window with the time to reset, the active account marked, a switch that turns the account on or off, a **Use account** button on an account Claude Code can switch to, a **Sign in again** button on an account that needs a new sign-in, and a remove button on an account that is not the active one. An open panel updates once a minute, with the status bar; press Refresh to read again at once. Its **Limits** tab sets the switch lines (see [Setting limits](#setting-limits)), and its **Add** tab adds an account (see [Adding and removing accounts](#adding-and-removing-accounts)). |
| Notifications | A desktop notification when auto-switch did not switch: the active account is still in use 5 points past cswap's switch line for a window. With the plugin setting **5-hour usage alert (%)** set, the 5-hour window alerts at that level instead, as a plain usage alert. Also one when an account needs a new sign-in. |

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
- shows a **Sign in again** button in that account's card, and the command to run in a terminal instead.

**Sign in again** runs `cswap login N`, which opens no browser: the card shows the sign-in link it prints. Open the link in a browser window where that account can sign in. A window already signed in to claude.ai signs in that account without asking, so use a private window for another one. If the page shows a code, enter it in the card's field and press Enter or **Submit code**; a wrong code ends the sign-in, and **Sign in again** starts a new one. **Cancel sign-in** stops it; cswap then removes what it stored. cswap refuses a sign-in as another account and changes nothing. Once cswap reports the account as fine, the card shows it as fine. A sign-in stops when cswap prints no link within a minute, or when it is not finished within 15 minutes.

`cswap login N` in a terminal does the same. An account that is off still shows the button in its card. The status bar and the notification skip it while it is not the active one.

## Switching to an account

**Use account** runs `cswap switch N`, which makes that account the one Claude Code uses. The button shows on each account that is on, needs no new sign-in and is not the active one already.

## Turning an account off

Each card has a switch, `#N on`. An account you turn off keeps its sign-in and settings. It stays in the panel, greyed out and marked `Off`, without usage bars unless it is still the active one. cswap's auto-switch and `cswap switch` without an account skip it, and the plugin neither alerts nor warns for it while it is not the active one. Turn it on again to put it back in the rotation; it needs no new sign-in unless its sign-in has expired.

The switch is cswap's own flag: turning an account off runs `cswap disable N`, turning it on runs `cswap enable N`. `cswap switch N` still reaches an account that is off. When you turn off the active account, the plugin first runs `cswap switch`, which moves to the next account that is on, and turns it off only after that switch. The plugin refuses to turn off the last account that is on.

## Setting limits

The panel's **Limits** tab sets the lines at which cswap's auto-switch moves away from an account:

- **Global limits**: the 5-hour limit (`autoswitch.threshold`) and the weekly limit (`autoswitch.weeklyThreshold`). **Same as 5-hour** unsets the weekly limit, so each account's weekly and model windows use its 5-hour limit. **Also switch on model limits** (`autoswitch.model`) picks the model groups whose weekly window also makes cswap switch away: none, Fable, Opus, Fable and Opus, or all models.
- **Account limits**: a table of every account with its 5-hour and weekly usage beside its line, and whether it has its own limit or uses the global one. Select an account to give it its own limit, for example a lower one for an account you share, or press **Use global limit** to remove it.

cswap has no weekly limit per account. An account's own limit replaces the global 5-hour limit for it. While no global weekly limit is set, it covers the account's weekly and model windows too; once one is set, it covers 5 hours only, and the tab warns about that. The panel takes a percent from 0 to 100 with at most one decimal; cswap then checks its own range (40 to 99.9, and 50 to 99.9 for the weekly limit) and the panel shows its error.

## Adding and removing accounts

The panel's **Add** tab adds an account to cswap in one of three ways:

- **Add signed-in account** runs `cswap add`: it adds the account Claude Code is signed in as now, or refreshes its login when cswap has it already.
- **API key or setup-token**: paste a Console API key (`sk-ant-api...`) or a token from `claude setup-token` into the masked field and press **Add key**. The plugin runs `cswap add-token -` and types the key on its input, so it never shows in a command line. cswap stores it as a new account named `api-key-N@token.local` or `setup-token-N@token.local`. The plugin keeps no copy: the field empties once cswap took the key, and when the panel closes. An error cswap prints shows `<key>` in place of the key.
- **Sign in to a new account** runs `cswap login`, which prints a sign-in link as **Sign in again** does. Open it in a browser window where the new account can sign in, then enter the code the page shows. The active account stays. A browser that signs in the account Claude Code already uses adds nothing, and the plugin says so.

The remove button on an account's card asks you to confirm, then runs `cswap remove N --yes`, which deletes the account's stored login and settings without cswap's own question. The active account has no remove button: switch to another account first. A cswap without `remove --yes` refuses it and removes nothing; the card then names the command to run in a terminal, such as `cswap remove 3`, where cswap asks once more.

## What the plugin runs

Only `cswap status --json`, `cswap list --json` and `cswap config list --json`, without a shell. When you use an account's switch, also `cswap enable N` or `cswap disable N`, and before turning off the active account `cswap switch --json`. When you press **Use account**, also `cswap switch N --json`. When you press **Sign in again**, also `cswap login N`, and for **Sign in to a new account** `cswap login`, each running until the sign-in ends. When you add an account, also `cswap add`, or `cswap add-token -` with the key on its input, and when you confirm a removal, `cswap remove N --yes`. When you save a limit, also `cswap config set autoswitch.threshold PCT` or `cswap config set autoswitch.weeklyThreshold PCT`, `cswap config unset autoswitch.weeklyThreshold` for **Same as 5-hour**, `cswap config set autoswitch.model NAMES` or `cswap config unset autoswitch.model` for the model groups, and `cswap threshold N PCT` or `cswap threshold N --unset` for an account. If `cswap status` or `cswap list` changes its output format (anything other than its `schemaVersion` 1), the plugin shows an error instead of old numbers. If only `cswap config list` does, the plugin still shows usage, with the switch lines it read last or, before any, the defaults above.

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
