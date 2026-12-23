<p align="center">
  <img src="docs/icon.svg" width="88" height="88" alt="Office Mod icon: a white desk between two cubicle walls on a teal-to-blue rounded square">
</p>

<h1 align="center">Office Mod</h1>

<p align="center">
  Every Claude Code subagent gets its own cubicle.
</p>

<p align="center">
  <a href="https://hertn.github.io/office-mod/"><img src="https://img.shields.io/badge/website-open-2ea44f?style=flat&amp;labelColor=15181e" alt="Website"></a>
  <img src="https://img.shields.io/badge/Claude%20Code-mod-2b6cb0?style=flat&amp;labelColor=15181e" alt="Claude Code mod">
  <a href="https://github.com/hertn/office-mod/releases"><img src="https://img.shields.io/github/v/release/hertn/office-mod?style=flat&amp;labelColor=15181e&amp;label=version" alt="Version"></a>
  <a href="https://github.com/hertn/office-mod/blob/main/LICENSE"><img src="https://img.shields.io/github/license/hertn/office-mod?style=flat&amp;labelColor=15181e&amp;color=blue" alt="License"></a>
  <a href="https://ko-fi.com/hertn"><img src="https://img.shields.io/badge/support-%E2%9D%A4%20Ko--fi-ff5e5b?style=flat&amp;labelColor=15181e&amp;logo=kofi&amp;logoColor=white" alt="Support on Ko-fi"></a>
</p>

Open the Office pane and watch your agents at work: each one sits in a numbered cubicle with its
task, what it is doing right now, its cost and how long it's been on the clock. Workers that go
quiet for five minutes are marked slacking, and finished ones clock out with a toast and a chime, then
move to a list that says in one line what each of them did. In the Claude desktop app, click a cubicle
to see the agent's task, live activity, report and the pictures it made, and more.

<p align="center">
  <img src="docs/screenshots/1-office.png" width="860" alt="Claude Code with the Office pane docked on the right: two agents working in numbered cubicles, two more in the Clocked out list with a line on what they did">
</p>

<p align="center">
  <img src="docs/screenshots/2-slacking.png" width="420" alt="One agent marked slacking, one waiting, a failed one in the Clocked out list, and a clocked-out toast">
  <img src="docs/screenshots/3-cubicles.png" width="420" alt="Close-up of the Office pane: a working, a slacking and a waiting agent in cubicles, and three clocked out below">
</p>

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/4-desktop.png" alt="Illustration with demo agents, not a real screenshot: the Office pane beside a session in the desktop app's Code tab, five agents in cubicles, one of them waiting on a job, and the Clocked out list below with a 3 earlier button"></td>
    <td width="50%"><img src="docs/screenshots/5-desktop-detail.png" alt="Illustration with demo agents, not a real screenshot: the detail view of an agent building a 3D model, with its status, task, latest message, three renders of a striped ball and its tool calls"></td>
  </tr>
  <tr>
    <td>Desktop app, illustration with demo agents: cubicles and the Clocked out list</td>
    <td>Desktop app, illustration with demo agents: one agent's detail view</td>
  </tr>
</table>

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install office --marketplace hertn/office-mod
```

The mod is active right away, and in every session after that. Older Claude Code versions first ask you
to confirm the marketplace and to pick a scope: choose the user scope.

From a shell:

```bash
claude plugin install office --marketplace hertn/office-mod
```

**Claude desktop app:** run the shell command above once, then start a new local session in the app's
**Code** tab. The app and the terminal on one computer share their plugins.

Regular Claude chat, outside the Code tab, is not supported.

## Updating

What changed in each version is in the [changelog](CHANGELOG.md).

Turn on auto-update once, in `/plugin` > **Marketplaces** > **office-mod**. Or update by hand with both
commands, in this order, then restart Claude Code (and the desktop app, if you use it):

```bash
claude plugin marketplace update office-mod
claude plugin update office@office-mod
```

`claude plugin list` shows the version you have.

## Use it

The Office opens by itself when an agent starts (in the terminal as a sidebar, if the window is wide
enough for one; `/office` opens it at any width).

**Cubicles.** Each agent at work has one, and it shows:

- `#n` and the agent's task; the number never changes
- its mood: **working**, **waiting**, **waiting on a job** (its own background job) or
  **SLACKING · quiet 6m**
- `in 10:14`, when it clocked in, and how long it has been on the clock
- its cost (`≈` when Claude Code gives no price and the mod estimates it from tokens)
- the line it is working on right now

**Clocked out.** Finished agents move to a list below the cubicles, with the time, the cost and one line
on what they did, taken from their own report. The newest five show and older ones fold into
"N earlier". A failed agent stays in sight until you open it. **Clear read** removes only the ones you
have opened. An agent that is resumed gets its cubicle back.

**A closer look** depends on where you run Claude Code:

- **Desktop app, Code tab:** click a cubicle or a clocked-out agent for its detail view: the full task,
  live activity, its report, and the newest pictures it made, such as renders and previews. Click a
  picture to see it large. This uses no extra tokens and the pictures stay on your computer. Pictures
  need a Mac.
- **Terminal:** there is no detail view. **▾ Expand** on a cubicle shows the task, progress and last 20
  tool calls, and **More** on a clocked-out agent shows the start of its report.

The header counts who is at work, done and failed, and adds up the total cost.

A worker is slacking after five minutes with no sign of life: no tokens moving, no tool call in
flight and no model request. A long test run counts as work. Waiting for your answer never counts
as slacking. Every change to slacking, done or failed shows a toast, and clocking out plays a chime.

| Command | What it does |
| --- | --- |
| `/office` | Open the Office pane |
| `/office-demo` | Fill the office with mock agents to try it (run again to remove them) |
| `/office-clear` | Clear every finished agent, opened or not |
| `/agentlist` | Terminal only: fold or unfold Claude Code's own agent list under the prompt (folded to one line by default) |

## Requirements

A Claude Code version with mods (plugins with a hooks module). Tested in the terminal on
Claude Code 2.1.357, and used in the desktop app's Code tab on a Mac.

## Develop

```bash
claude --plugin-dir .            # run it from this folder
claude plugin test .             # run the tests in hooks/office.test.tsx
claude plugin validate .
```

Claude Code writes the API types to `.claude-plugin/types/` when it loads the mod (git ignores the
folder). The screenshots are mock-ups with demo agents, built from the pane's real layout: `docs/source/render.sh`
redraws them.

## Support

Office Mod is free and open source. If it kept your agents in line, you can
[buy me a coffee on Ko-fi](https://ko-fi.com/hertn).

## License

MIT. Not affiliated with or endorsed by Anthropic.
